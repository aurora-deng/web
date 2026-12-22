import {defineDag} from './DagExecutor.js?v=a57629ead48a5ad2';
import {createAgentCoordination} from './AgentCoordination.js?v=a57629ead48a5ad2';

const id=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const browserActions=Object.freeze({'browser.open':'browser_info','browser.login_status':'login_status','boss.collect_jobs':'collect_jobs','boss.parse_jd':'read_job','boss.verify_receipt':'plugin_catalog'});
const barriers=new Set(['human.confirm','boss.submit_application','boss.draft_message','resume.match']);
const types=new Set([...Object.keys(browserActions),...barriers,'agent.skill','embody.coordinate','observe.record']);
const clone=value=>JSON.parse(JSON.stringify(value));
const failure=(code,message)=>Object.assign(new Error(message),{code});

export function checkedWorkflow(source){
  if(!source||source.schemaVersion!==1||!Array.isArray(source.nodes)||!Array.isArray(source.edges)||!source.nodes.length||source.nodes.length>63||source.edges.length>128)throw Error('流程须含1至63个节点，最多128条连线');
  const definition=clone(source),ids=new Set();
  for(const node of definition.nodes){
    if(typeof node.id!=='string'||!id.test(node.id)||ids.has(node.id)||!types.has(node.type))throw Error('流程含重复标识或不支持的节点');ids.add(node.id);
    if(!node.parameters||typeof node.parameters!=='object'||Array.isArray(node.parameters)||new TextEncoder().encode(JSON.stringify(node.parameters)).length>16384)throw Error('节点参数无效或超过16 KiB');
  }
  const pairs=new Set(),paths=new Map(definition.nodes.map(node=>[node.id,[]]));
  for(const edge of definition.edges){const key=edge.from+':'+edge.to;if(!ids.has(edge.from)||!ids.has(edge.to)||edge.from===edge.to||pairs.has(key))throw Error('流程连线无效或重复');pairs.add(key);paths.get(edge.from).push(edge.to);}
  const visiting=new Set(),done=new Set();function visit(key){if(visiting.has(key))throw Error('流程不能包含循环');if(done.has(key))return;visiting.add(key);paths.get(key).forEach(visit);visiting.delete(key);done.add(key);}ids.forEach(visit);
  definition.name=id.test(definition.name)?definition.name:'visual.workflow.v1';return definition;
}

// Only known metadata enters exported traces; content, URLs and errors stay out.
export function createWorkflowTrace(){
  const spans=[],origin=performance.now();let next=0;
  const metadata=value=>Object.fromEntries(['workflowId','runId','nodeId','browserSessionId','jobId'].filter(key=>typeof value[key]==='string'&&id.test(value[key])).map(key=>[key,value[key]]));
  return {spans,async call(name,context,parent,fn){
    if(spans.length>=512)throw Error('调用追踪达到上限');const row={id:'call'+(++next),parent:parent||'',name,start:performance.now()-origin,duration:0,state:'running',...metadata(context)};spans.push(row);
    try{const result=await fn(row.id);row.state='success';return result;}catch(error){row.state=error.name==='AbortError'?'cancelled':error.name==='TimeoutError'?'timeout':error.code==='approval_required'?'awaiting_confirmation':'failed';throw error;}
    finally{row.duration=performance.now()-origin-row.start;Object.assign(row,metadata(context));}
  },export(){return {displayTimeUnit:'ms',traceEvents:spans.filter(row=>row.state!=='running').map(row=>({name:row.name,cat:'nebula.workflow',ph:'X',ts:Math.round(row.start*1000),dur:Math.max(1,Math.round(row.duration*1000)),pid:1,tid:1,args:{callId:row.id,parentCallId:row.parent,state:row.state,...metadata(row)}}))};}};
}

export function createNativeWorkflowReads(bridge){
  let session='',disposed=false,pending=null;
  function finish(error,value){if(!pending)return;const item=pending;pending=null;clearTimeout(item.timer);item.signal?.removeEventListener('abort',item.abort);error?item.reject(error):item.resolve(value);}
  const receive=event=>{const row=event.data;if(row?.type!=='nebula-browser-result'||!pending)return;
    if(row.requestId!==pending.requestId)return;
    if(session&&row.browserSessionId!==session){finish(failure('scope_changed','浏览器环境已变化，请重新核对后运行'));return;}
    if(!row.ok){finish(failure('native_read_failed',row.state==='not_ready'?'请先在求职页打开浏览器并等候加载完成':row.state==='busy'?'浏览器正在处理另一项操作，请结束后再运行':'浏览器未完成读取，流程已停止'));return;}
    if(typeof row.browserSessionId!=='string'||!id.test(row.browserSessionId)){finish(failure('invalid_scope','浏览器返回的执行归属无效'));return;}session=row.browserSessionId;finish(null,{value:row.value,browserSessionId:session});
  };
  bridge?.addEventListener('message',receive);
  return {async read(action,signal){
    if(!Object.values(browserActions).includes(action))throw failure('denied','工作流仅允许已登记的只读浏览器操作');
    if(!bridge||disposed)throw failure('unavailable','请在桌面求职页使用招聘工作流');if(pending)throw failure('busy','另一个浏览器读取尚未结束');signal?.throwIfAborted();
    return new Promise((resolve,reject)=>{const requestId='flow_'+crypto.randomUUID().replaceAll('-',''),abort=()=>finish(signal.reason||new DOMException('已停止','AbortError'));pending={requestId,resolve,reject,signal,abort,timer:setTimeout(()=>finish(new DOMException('浏览器读取超时','TimeoutError')),12000)};signal?.addEventListener('abort',abort,{once:true});try{bridge.postMessage({type:'nebula-browser-command',action,requestId,...(action==='plugin_catalog'?{cursor:0}:{})});}catch{finish(failure('unavailable','桌面连接不可用'));}});
  },reset(){if(pending)throw failure('busy','浏览器读取尚未结束');session='';},dispose(){disposed=true;finish(new DOMException('执行面板已关闭','AbortError'));bridge?.removeEventListener('message',receive);}};
}

export function createVisualWorkflow({native,skills=()=>[],invokeSkill,onState=()=>{},onEvent=()=>{}}={}){
  let running=false;
  return {async run(source,signal){
    if(running)throw failure('busy','当前流程尚未结束');const definition=checkedWorkflow(source);signal?.throwIfAborted();running=true;
    const trace=createWorkflowTrace(),context={workflowId:definition.name,runId:''},outputs=new Map(),events=[];let rootCall='';
    const tell=event=>{events.push(event);context.runId=event.fields.runId;onEvent(event);};
    const nodes=Object.create(null),dependents=new Set(definition.edges.map(edge=>edge.from));
    let sink='visual_result';while(definition.nodes.some(row=>row.id===sink))sink+='x';
    try{
      for(const row of definition.nodes)nodes[row.id]={needs:definition.edges.filter(edge=>edge.to===row.id).map(edge=>edge.from),effect:'read',timeoutMs:15000,attempts:1,
        execute:async(input,previous,nodeSignal,execution)=>{
          const scope={...context,runId:execution.runId,nodeId:row.id};onState({nodeId:row.id,state:'running'});
          try{const result=await trace.call('workflow.node',scope,rootCall,async parent=>{
            if(barriers.has(row.type))throw failure('approval_required',row.type==='resume.match'?'需要先选择真实简历并核对匹配；流程在此停止':row.type==='boss.draft_message'?'请在招聘工作台审阅具体沟通草稿；流程在此停止':'请在招聘工作台审核具体岗位批次或消息；本流程不会自动发送');
            if(Object.hasOwn(browserActions,row.type)){
              if(!native)throw failure('browser_workspace_required','招聘节点请在求职页的工作流面板运行');
              const read=await trace.call('native.read',scope,parent,()=>native.read(browserActions[row.type],nodeSignal));scope.browserSessionId=read.browserSessionId;context.browserSessionId=read.browserSessionId;
              const value=read.value;
              if(row.type==='browser.open'&&value?.nativeBrowserInfo!==true)throw failure('not_ready','浏览器尚未就绪');
              if(row.type==='browser.open'&&row.parameters.url){let expected;try{expected=new URL(row.parameters.url);}catch{throw Error('节点网址无效');}if(!['http:','https:'].includes(expected.protocol)||expected.username||expected.password||new URL(value.url).origin!==expected.origin)throw failure('site_changed','当前网站与节点要求不同，请先手动打开对应网站；流程不会自动跳转');}
              if(row.type==='browser.login_status'&&value?.login!=='logged_in_hint')throw failure('login_required','网页未显示已登录提示，请先手动登录');
              if(row.type==='boss.parse_jd'&&value?.available!==true)throw failure('jd_unavailable','请先打开一个岗位并等候完整JD加载');
              const expected=row.parameters.jobId;if(expected&&String(value?.jobId||value?.id||'')!==expected)throw failure('job_changed','当前岗位与节点指定岗位不同，请先核对网页');
              if(value?.jobId&&id.test(value.jobId))scope.jobId=String(value.jobId);
              if(row.type==='boss.collect_jobs'){const limit=row.parameters.limit??20,keywords=row.parameters.keywords??[];if(!Number.isInteger(limit)||limit<1||limit>20||!Array.isArray(keywords)||keywords.length>12||keywords.some(word=>typeof word!=='string'||!word.trim()||word.length>60))throw Error('岗位上限须为1至20，关键词最多12个');return {jobs:Array.isArray(value?.jobs)?value.jobs.filter(job=>keywords.every(word=>[job.title,job.company,job.description].filter(Boolean).join(' ').toLowerCase().includes(word.toLowerCase()))).slice(0,limit):[],browserSessionId:read.browserSessionId};}
              return value;
            }
            if(row.type==='agent.skill'){
              const spec=skills().find(item=>item.name===row.parameters.skillId);
              if(!spec||spec.effect!=='read'||spec.availability==='unavailable'||!invokeSkill)throw failure('denied','只能运行当前账号已登记且可用的只读技能');
              return trace.call('agent.invoke',scope,parent,()=>invokeSkill(spec,row.parameters.parameters||{},nodeSignal));
            }
            if(row.type==='embody.coordinate'){
              const options=row.parameters,state=options.frameState||'unknown';if(!['clear','occupied','unknown'].includes(state))throw Error('模拟观测状态无效');
              const run=createAgentCoordination({observe:async scope=>({...scope,frameId:'simulation-frame',state,observedAt:Date.now()}),mission:async scope=>({...scope,intent:'record_observation'}),plan:async(scope,value)=>({...scope,frameId:value.frame.frameId,action:value.mission.intent}),review:async(scope,value)=>({...scope,...value.plan,approved:options.approved===true})});
              return trace.call('agent.coordination.simulation',scope,parent,async()=>({simulation:true,...await run({workspaceId:'visual-simulation',missionId:'record-observation'},nodeSignal)}));
            }
            return {recorded:true,predecessors:Object.keys(previous).length};
          });nodeSignal.throwIfAborted();outputs.set(row.id,result);onState({nodeId:row.id,state:'success'});return result;}
          catch(error){onState({nodeId:row.id,state:error.code==='approval_required'?'awaiting_confirmation':error.name==='AbortError'?'cancelled':'failed',message:error.message});throw error;}
        }};
      nodes[sink]={needs:definition.nodes.filter(row=>!dependents.has(row.id)).map(row=>row.id),execute:()=>true};
      const execute=defineDag(nodes,sink,{workflow:definition.name,concurrency:1,maxRuns:1,deadlineMs:180000});
      await trace.call('workflow.run',context,'',async parent=>{rootCall=parent;await execute({},signal,{onEvent:tell});});
      return {state:'completed',context:{...context},outputs,events,trace};
    }catch(error){error.workflow={state:error.code==='approval_required'?'awaiting_confirmation':error.name==='AbortError'?'cancelled':error.name==='TimeoutError'?'timeout':'failed',context:{...context},outputs,events,trace};throw error;}
    finally{running=false;}
  }};
}

export function visualWorkflowTemplate(kind='browser'){
  const specs=kind==='fleet'?[['agent.skill',{skillId:'fleet.fleet.overview',parameters:{entity:'tasks',limit:16}}],['observe.record',{}]]:kind==='embody'?[['embody.coordinate',{frameState:'unknown',approved:false}],['observe.record',{}]]:[['browser.open',{}],['browser.login_status',{}],['boss.collect_jobs',{limit:20}],['observe.record',{}]];
  const nodes=specs.map(([type,parameters],index)=>({id:'step'+(index+1),type,label:type,x:40+(index%3)*220,y:32+Math.floor(index/3)*130,parameters}));return {schemaVersion:1,name:kind+'.readonly.v1',revision:'draft-1',nodes,edges:nodes.slice(1).map((row,index)=>({from:nodes[index].id,to:row.id}))};
}
