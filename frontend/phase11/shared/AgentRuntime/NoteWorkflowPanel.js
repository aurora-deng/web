const labels={ready:'待准备',running:'运行中',awaiting_confirmation:'草稿待确认',succeeded:'已保存',failed:'未完成',cancelled:'已取消',needs_reconciliation:'结果待核对'};
const phases={prepare:'准备草稿',commit:'保存笔记',reconcile:'核对回执'};
const nodeStates={pending:'等待',queued:'已排队',started:'开始',success:'成功',failed:'失败',timeout:'超时',retry:'重试',skipped:'跳过',cancelled:'已取消'};
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(value)?value:'';

// Observer instants, not function durations. Only explicit identifiers/status
// enter the export: draft bodies, source text, titles and credentials stay out.
export function noteWorkflowTrace(row){
  const tracks=new Map(),events=[];
  for(const item of (Array.isArray(row?.events)?row.events:[]).slice(-64)){
    if(!item||typeof item!=='object')continue;
    const ts=typeof item.observedAt==='string'?Date.parse(item.observedAt)*1000:NaN;
    if(!Number.isSafeInteger(ts)||!identifier(item.executionId))continue;
    if(!tracks.has(item.executionId))tracks.set(item.executionId,tracks.size+1);
    events.push({name:identifier(item.node)||phases[item.phase]||'执行过程',cat:'nebula.workflow.state',ph:'i',s:'t',
      ts,pid:1,tid:tracks.get(item.executionId),args:{workflowId:identifier(row.workflowId),runId:identifier(row.runId),
        revision:identifier(row.revision),traceId:identifier(row.traceId),executionId:identifier(item.executionId),
        phase:identifier(item.phase),phaseRunId:identifier(item.phaseRunId),nativeAttemptId:item.type==='event'?identifier(item.run):'',
        state:identifier(item.state),errorCode:identifier(item.errorCode),nodeAttempt:Number.isSafeInteger(Number(item.attempt))?Number(item.attempt):0,
        sequence:Number.isSafeInteger(item.sequence)?item.sequence:0}});
  }
  return {traceEvents:events,displayTimeUnit:'ms',otherData:{kind:'workflow-observation-instants',
    processIdsAreLogical:true,eventsTruncated:row?.eventsTruncated===true,containsSourceText:false}};
}

export function mountNoteWorkflowPanel(root,{api,execute,isCurrent=()=>true,onRefresh=()=>{}}){
  const section=document.createElement('section');section.className='panel';section.dataset.noteWorkflow='';
  const make=(tag,text)=>{const node=document.createElement(tag);if(text)node.textContent=text;return node;};
  section.append(make('h2','资料摘录与持久化笔记'));
  section.append(make('p','仅处理你选择的资料页，形成带来源的摘录草稿。提交保存申请后，另一位审批者可查看草稿并审批；确认执行后才写入笔记。'));
  const availability=make('p','正在检查执行器…');availability.setAttribute('role','status');section.append(availability);
  const form=make('div');form.className='layout';
  const fields=make('div'),result=make('div');form.append(fields,result);section.append(form);
  const sourceLabel=make('label','选择当前账号的资料'),source=make('select');source.dataset.noteSource='';sourceLabel.append(source);
  const pageLabel=make('label','资料页码（笔记只支持第1页）'),page=make('input');page.type='number';page.min='1';page.max='100000';page.value='1';page.dataset.notePage='';pageLabel.append(page);
  const titleLabel=make('label','新笔记标题'),title=make('input');title.maxLength=120;title.value='资料摘录笔记';title.dataset.noteTitle='';titleLabel.append(title);
  fields.append(sourceLabel,pageLabel,titleLabel);
  const actions=make('div');actions.className='actions';fields.append(actions);
  const buttons={};
  for(const [key,text] of [['prepare','生成资料摘录草稿'],['resume','恢复草稿步骤'],['request','提交保存申请'],['execute','执行已批准保存'],['reconcile','核对保存回执'],['cancel','取消后续步骤'],['refresh','刷新笔记流程']]){
    const button=make('button',text);button.type='button';button.dataset.noteAction=key;if(key!=='prepare')button.className='secondary';actions.append(button);buttons[key]=button;
  }
  const status=make('p','还没有运行记录。');status.setAttribute('role','status');status.dataset.noteState='';
  const preview=make('pre');preview.setAttribute('aria-label','资料摘录草稿');preview.dataset.noteDraft='';
  const receipt=make('p');receipt.dataset.noteReceipt='';
  const history=make('div');history.setAttribute('aria-label','已保存的笔记流程');
  const trace=make('details');trace.className='note-workflow-trace';trace.dataset.noteTrace='';
  trace.append(make('summary','执行轨迹'));
  const traceInfo=make('p'),traceRows=make('ol'),traceExport=make('button','导出状态时间线');
  traceExport.type='button';traceExport.className='secondary';traceExport.dataset.noteTraceExport='';
  trace.append(traceInfo,make('p','时间线只含流程状态与观察时间，不含资料正文；它不代表函数调用耗时。'),traceRows,traceExport);
  result.append(status,preview,receipt,history,trace);root.append(section);
  const lifetime=new AbortController();let disposed=false,busy=false,configured=false,value=null,runId='',key=crypto.randomUUID(),timer,started=0;
  const alive=()=>!disposed&&isCurrent();
  const signal=()=>AbortSignal.any([lifetime.signal,AbortSignal.timeout(15000)]);
  const call=async(path,body)=>{const answer=await api(path,body,signal());if(!alive())throw new DOMException('账号或页面已变化','AbortError');return answer;};
  function controls(){
    const disabled=busy||!alive();
    for(const input of [source,page,title])input.disabled=disabled;
    buttons.prepare.disabled=disabled||!configured||!source.value;
    buttons.resume.disabled=disabled||!configured||!runId||!!value?.approvalId||value?.cancelled||!['ready','failed','needs_reconciliation'].includes(value?.state);
    buttons.request.disabled=disabled||!configured||!value?.draft||!!value?.approvalId||value?.state==='succeeded'||value?.cancelled;
    buttons.execute.disabled=disabled||!configured||value?.approval!=='approved'||!value?.draft||value?.cancelled;
    buttons.reconcile.disabled=disabled||!configured||!['uncertain','succeeded'].includes(value?.approval)||value?.state!=='needs_reconciliation';
    buttons.cancel.disabled=disabled||!runId||value?.state==='succeeded'||value?.cancelled;
    buttons.refresh.disabled=disabled;
    traceExport.disabled=disabled||!noteWorkflowTrace(value).traceEvents.length;
  }
  function render(row){
    if(!alive())return;value=row;runId=row.runId;
    status.textContent=(labels[row.state]||row.state)+(row.approval?' · 审批：'+({pending:'待审批',approved:'已批准',executing:'执行中',uncertain:'待核对',succeeded:'已完成',rejected:'已拒绝',revoked:'已撤销',expired:'已过期'}[row.approval]||row.approval):'');
    if(row.error)status.textContent+=' · '+row.error;
    preview.textContent=row.draft?row.draft.title+'\n\n'+row.draft.content:'当前没有可显示的草稿；资料变更、撤权或取消时不会继续显示原摘录。';
    receipt.replaceChildren();
    if(row.receipt){
      receipt.append(make('span','保存回执：'+row.receipt.receiptId+' '));
      const link=make('a','到学习资料查看笔记');link.href='/study?view=resources';receipt.append(link);
      if(row.state!=='succeeded')receipt.append(make('span',' · 已发现回执，仍需显式核对。'));
    }
    traceRows.replaceChildren();
    traceInfo.textContent='关联ID：'+(row.traceId||'旧记录未提供')+(row.eventsTruncated?' · 仅保留最近64条，前序已截断':'');
    for(const entry of (row.events||[]).slice(-64)){
      const step=entry.node==='stage_draft'?'生成摘录':entry.node?.startsWith('draft.')?'绑定草稿':entry.node?.startsWith('save.')?'保存笔记':'执行过程';
      const elapsed=Number.isSafeInteger(entry.elapsedMs)&&entry.elapsedMs>=0?' · 本次已用 '+entry.elapsedMs+' ms':'';
      const failure=entry.errorCode?' · '+({timeout:'超时',invalid:'协议校验失败',unavailable:'执行器不可用',denied:'权限拒绝'}[entry.errorCode]||'需查看错误代码'):'';
      const text=(phases[entry.phase]||'早期记录')+' · '+step+' · '+(labels[entry.state]||nodeStates[entry.state]||'未知状态')+elapsed+failure;
      const item=make('li',text);item.dataset.noteTracePhase=entry.phase||'legacy';traceRows.append(item);
    }
    controls();schedule();
  }
  function schedule(){
    clearTimeout(timer);
    if(!alive()||!runId||Date.now()-started>480000||(!['running','needs_reconciliation'].includes(value?.state)&&!['pending','approved','executing'].includes(value?.approval)))return;
    timer=setTimeout(async()=>{if(!busy&&alive()){try{render(await call('status',{runId}));}catch(error){fail(error);}}else schedule();},2000);
  }
  function fail(error){
    if(!alive())return;
    status.textContent=error.name==='AbortError'?'操作已停止，请刷新查看服务端状态。':error.message+'；请求结果不明时请先刷新，不要重新创建保存申请。';
  }
  async function list(){
    const data=await call('list');history.replaceChildren();
    for(const item of data.runs||[]){
      const button=make('button',item.title+' · '+(labels[item.state]||item.state));button.type='button';button.className='secondary';
      button.onclick=()=>work(async()=>{started=Date.now();render(await call('status',{runId:item.runId}));});history.append(button);
    }
    return data;
  }
  async function refresh(){
    const data=await list();
    const selected=runId||(data.runs||[])[0]?.runId;
    if(selected)render(await call('status',{runId:selected}));
  }
  async function work(operation){
    if(busy||!alive())return;busy=true;controls();
    try{await operation();}catch(error){fail(error);}finally{busy=false;if(alive()){controls();schedule();}}
  }
  for(const input of [source,page,title])input.addEventListener('input',()=>{key=crypto.randomUUID();controls();});
  buttons.prepare.onclick=()=>work(async()=>{
    started=Date.now();
    const prepared=await call('prepare',{title:title.value.trim(),sources:[{materialId:source.value,page:Number(page.value)}],idempotencyKey:key});
    render(prepared);await list();
  });
  buttons.request.onclick=()=>work(async()=>{render(await call('request',{runId}));await onRefresh();});
  buttons.resume.onclick=()=>work(async()=>{started=Date.now();render(await call('resume',{runId}));await list();});
  buttons.execute.onclick=()=>work(async()=>{await execute(value.approvalId,signal());if(alive()){render(await call('status',{runId}));await onRefresh();}});
  buttons.reconcile.onclick=()=>work(async()=>{render(await call('reconcile',{runId}));await onRefresh();});
  buttons.cancel.onclick=()=>work(async()=>{render(await call('cancel',{runId}));await onRefresh();});
  buttons.refresh.onclick=()=>work(refresh);
  traceExport.onclick=()=>{
    if(!alive()||busy||!value)return;
    const data=noteWorkflowTrace(value);if(!data.traceEvents.length)return;
    const address=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const link=make('a');link.href=address;link.download='note-workflow-'+identifier(value.runId)+'.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(address),1000);
  };
  const pagehide=()=>{disposed=true;lifetime.abort();clearTimeout(timer);preview.textContent='';receipt.replaceChildren();traceRows.replaceChildren();traceInfo.textContent='';value=null;};
  window.addEventListener('pagehide',pagehide,{once:true});
  const ready=work(async()=>{
    const config=await call('config');configured=config.configured===true;
    availability.textContent=configured?'原生执行器已配置 · 当前为资料摘录模式，不使用外部模型':'原生执行器未配置或校验失败；可以查看已有记录，暂不能生成或保存。';
    const materials=await call('materials');source.replaceChildren();
    for(const item of materials.items||[]){const option=make('option',item.title+' · '+(item.kind==='notes'?'笔记':'资料'));option.value=item.materialId;source.append(option);}
    started=Date.now();await refresh();
  });
  controls();
  return {ready,dispose(){pagehide();window.removeEventListener('pagehide',pagehide);section.remove();}};
}
