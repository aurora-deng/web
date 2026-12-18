import {checkedWorkflow,createNativeWorkflowReads,createVisualWorkflow,visualWorkflowTemplate} from './VisualWorkflow.js?v=1de3743b18d828ed';

const element=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const button=(text,action)=>{const node=element('button',text);node.type='button';node.onclick=()=>Promise.resolve().then(action).catch(()=>{});return node;};
function save(name,value){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json'})),link=element('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}

export function mountVisualWorkflowPanel(root,{owner,browser=false,definition,skills,invokeSkill,onState=()=>{},setDefinition}={}){
  if(typeof owner!=='string'||!/^[1-9][0-9]{0,19}$/.test(owner))throw Error('缺少工作流账号');
  const section=element('section'),title=element('h3','工作流执行与调用追踪'),note=element('p',browser?'先打开招聘浏览器。本面板只读取当前网页，运行不会刷新或跳转；发送在招聘工作台单独确认。':'连接现有只读技能；招聘节点请在求职页运行。具身协作为明确标注的模拟，不能控制真实设备。');section.className='visual-workflow-runtime';
  const status=element('p','选择模板或加载草稿后运行。');status.setAttribute('role','status');const controls=element('div'),select=element('select');select.setAttribute('aria-label','工作流执行模板');
  for(const [key,label]of [['browser','招聘只读'],['fleet','Fleet只读查询'],['embody','具身协作模拟']]){const option=element('option',label);option.value=key;select.append(option);}
  let current=visualWorkflowTemplate(browser?'browser':'fleet'),last=null,controller=null,disposed=false;
  select.value=browser?'browser':'fleet';
  const native=browser?createNativeWorkflowReads(globalThis.chrome?.webview):undefined;
  const results=element('ol'),traceView=element('div');traceView.className='workflow-call-tree';traceView.setAttribute('aria-label','实际函数调用树');
  const run=button('运行只读流程',async()=>{
    if(controller||disposed)return;controller=new AbortController();run.disabled=true;select.disabled=true;load.disabled=true;template.disabled=true;stop.disabled=false;last=null;exportTrace.disabled=true;results.replaceChildren();traceView.replaceChildren();
    const labels=new Map();const states=new Map();
    try{
      const graph=checkedWorkflow(definition?definition():current);for(const node of graph.nodes){const item=element('li',(node.label||node.type)+' · 等待');results.append(item);labels.set(node.id,node.label||node.type);states.set(node.id,item);}
      native?.reset();const engine=createVisualWorkflow({native,skills,invokeSkill,onEvent:event=>{if(event.eventType==='dag.node'&&['skipped','cancelled','timeout'].includes(event.fields.state)){const item=states.get(event.fields.nodeId);if(item)item.textContent=labels.get(event.fields.nodeId)+' · '+({skipped:'前置步骤未完成，已跳过',cancelled:'已停止',timeout:'超时'}[event.fields.state]);onState({nodeId:event.fields.nodeId,state:event.fields.state});}},onState:event=>{const item=states.get(event.nodeId);if(item)item.textContent=labels.get(event.nodeId)+' · '+({running:'执行中',success:'完成',failed:'失败',cancelled:'已停止',awaiting_confirmation:'等待人工处理'}[event.state]||event.state);onState(event);}});
      status.textContent='执行中；每个浏览器读取均关联当前原生会话。';last=await engine.run(graph,controller.signal);status.textContent='只读流程完成，未发送招聘消息或控制设备。';
    }catch(error){last=error.workflow||null;status.textContent=(last?.state==='awaiting_confirmation'?'流程已停在确认边界：':'流程已停止：')+error.message;}
    finally{
      if(disposed)last=null;
      if(last&&!disposed){renderTrace(last.trace);for(const [id,value]of last.outputs){const item=states.get(id);if(item){const details=element('details'),summary=element('summary','查看本节点结果（仅当前页面）'),pre=element('pre'),raw=JSON.stringify(value,null,2);pre.textContent=raw.length>32768?raw.slice(0,32768)+'\n…结果已截断':raw;details.append(summary,pre);item.append(details);}}exportTrace.disabled=false;context.textContent=['流程 '+last.context.workflowId,'运行 '+last.context.runId,...(last.context.browserSessionId?['浏览器 '+last.context.browserSessionId]:[])].join(' · ');}
      controller=null;run.disabled=disposed;select.disabled=disposed;load.disabled=disposed;template.disabled=disposed;stop.disabled=true;
    }
  });
  function renderTrace(trace){traceView.replaceChildren();const table=element('table'),head=element('tr');for(const text of ['函数 / 调用关系','状态','实际耗时'])head.append(element('th',text));const thead=element('thead');thead.append(head);table.append(thead);const body=element('tbody'),depths=new Map();
    for(const row of trace.spans){const depth=row.parent?(depths.get(row.parent)||0)+1:0;depths.set(row.id,depth);const item=element('tr'),name=element('td',row.name);name.style.paddingInlineStart=(10+Math.min(8,depth)*18)+'px';item.append(name,element('td',row.state),element('td',row.duration.toFixed(2)+' ms'));body.append(item);}table.append(body);traceView.append(table);
  }
  const stop=button('停止流程',()=>controller?.abort(new DOMException('用户停止流程','AbortError')));stop.disabled=true;
  const template=button('使用所选模板',()=>{if(controller)return;const next=visualWorkflowTemplate(select.value);if(setDefinition?.(next)===false){status.textContent='画布无法切换，原草稿仍保留，请先处理草稿错误。';return;}current=next;status.textContent='模板已载入，尚未运行。';});
  const load=button('加载我的画布草稿',()=>{try{const raw=localStorage.getItem('nebula.agent-control.workflow.v1:'+owner);if(!raw)throw Error('本账号还没有控制台画布草稿');const next=checkedWorkflow(JSON.parse(raw));if(setDefinition?.(next)===false)throw Error('画布无法切换');current=next;status.textContent='已载入 '+current.nodes.length+' 个节点；确认边界保持有效。';}catch(error){status.textContent=error.message+'；原草稿保留。';}});
  const exportTrace=button('导出 Chrome Trace',()=>{if(last)save('nebula-workflow-trace.json',last.trace.export());});exportTrace.disabled=true;
  const context=element('p');context.className='workflow-run-context';controls.className='interest-actions';controls.append(select,template,load,run,stop,exportTrace);
  if(!browser){const link=element('a','到求职页运行招聘流程');link.href='/career?tab=browser&workflow=1';controls.append(link);}
  section.append(title,note,controls,status,context,results,traceView);root.append(section);
  const scopeChanged=()=>{controller?.abort(new DOMException('账号已变化','AbortError'));disposed=true;run.disabled=true;select.disabled=true;template.disabled=true;load.disabled=true;last=null;exportTrace.disabled=true;results.replaceChildren();traceView.replaceChildren();context.textContent='';status.textContent='账号已变化，请重新打开执行面板。';native?.dispose();};
  addEventListener('nebula:user',event=>{if(String(event.detail?.id||'')!==owner)scopeChanged();});
  addEventListener('pagehide',event=>{controller?.abort(new DOMException('页面已离开','AbortError'));if(!event.persisted)native?.dispose();});
  return {run:()=>run.click(),dispose(){scopeChanged();section.remove();},element:section};
}
