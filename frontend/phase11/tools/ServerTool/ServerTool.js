import {toolParameters} from '../../shared/ToolCatalog/ToolParameters.js?v=19378cc96c58ecd8';
import {showToolResult} from '../../shared/ToolCatalog/ToolResult.js?v=19378cc96c58ecd8';

const element=(tag,text)=>{const item=document.createElement(tag);if(text!==undefined)item.textContent=text;return item;};

export function mountServerTool(root,spec,{access,signal,request}={}){
  const life=new AbortController();
  signal?.addEventListener('abort',()=>life.abort(),{once:true,signal:life.signal});
  if(signal?.aborted)life.abort();
  window.addEventListener('pagehide',()=>life.abort(),{once:true,signal:life.signal});
  const status=element('p');status.setAttribute('role','status');
  const validation=element('p');validation.setAttribute('role','status');
  const output=element('section'),history=element('section');
  const initial={};
  if(spec.serverEffect==='external'&&spec.inputs.properties?.idempotencyKey)initial.idempotencyKey='tool-'+crypto.randomUUID();
  const fields=toolParameters(spec.inputs,initial);
  const submit=element('button',spec.effect==='read'?'运行查询':'预览操作');submit.type='submit';submit.className='ds-button';
  const refresh=element('button','刷新此工具回执');refresh.type='button';refresh.className='ds-button';
  const center=element('a','前往控制中心核对审批与执行');center.href='/phase11/agent-control/?skill='+encodeURIComponent(spec.id);
  fields.form.append(submit);root.replaceChildren(fields.form,validation,status,output,refresh,history);if(access)root.append(center);
  submit.disabled=!spec.available||!access;
  if(submit.disabled)status.textContent='服务端依赖或当前账号的工具权限未就绪。';
  let busy=false,uncertain=false;
  const update=()=>{
    const issue=fields.issue();submit.disabled=busy||uncertain||!spec.available||!access||Boolean(issue);
    validation.textContent=spec.available&&access?issue:'';
  };
  fields.form.addEventListener('input',update);fields.form.addEventListener('change',update);update();

  async function send(path,payload){
    if(request)return request(path,payload,{signal:life.signal});
    const body=payload===undefined?undefined:JSON.stringify(payload);
    let response;
    try{
      response=await fetch('/api/private/agent-control/'+path,{method:body?'POST':'GET',body,
        credentials:'same-origin',cache:'no-store',signal:AbortSignal.any([life.signal,AbortSignal.timeout(10000)]),
        headers:body?{'Content-Type':'application/json','X-CSRF-Token':access.csrfToken}:{}});
    }catch(error){error.uncertain=body!==undefined;throw error;}
    let data;
    try{data=await response.json();}catch{
      throw Object.assign(new Error('未能读取完整回执，请先核对操作记录。'),{uncertain:body!==undefined&&(response.ok||response.status>=500)});
    }
    if(!response.ok)throw Object.assign(new Error('服务端未接受操作，请核对权限、参数和审批状态。'),{
      status:response.status,uncertain:body!==undefined&&(response.status>=500||response.status===408)});
    return data;
  }
  async function refreshHistory(){
    const [requests,proposals]=await Promise.all([send('requests'),send('proposals')]);
    if(life.signal.aborted)return;
    const entries=[...(requests.requests||[]).filter(item=>item.operation===spec.id&&item.actor===String(access?.id)),
      ...(proposals.proposals||[]).filter(item=>item.skill===spec.id)];
    history.replaceChildren(element('h3','历史回执'));
    for(const entry of entries){const card=element('article');card.append(element('strong',entry.id+' · '+entry.state));
      const result=element('div');showToolResult(result,entry.result||entry.artifact||{状态:entry.state});card.append(result);history.append(card);}
    if(!entries.length)history.append(element('p','还没有此工具的可见服务端回执。'));
    if(uncertain)status.textContent='上次响应中断。请根据回执和原幂等键核实；本页不会自动重试写入。';
  }
  refresh.onclick=()=>refreshHistory().catch(()=>{status.textContent='暂时无法刷新回执，请稍后重新读取。';});
  async function execute(payload){
    try{
      const result=await send(spec.serverEffect==='external'?'requests':'invoke',payload);
      if(life.signal.aborted)return;
      showToolResult(output,result);status.textContent=spec.serverEffect==='external'?'申请已提交，仍须按原规则审批；尚未执行。':'操作已返回，请核对结果。';
      await refreshHistory().catch(()=>{});
    }catch(error){
      if(life.signal.aborted)return;
      uncertain=spec.effect==='write'&&Boolean(error.uncertain);
      status.textContent=uncertain?'提交响应中断，结果待核对。请先刷新历史或前往控制中心，不要重复提交。':error.message;
    }
  }
  fields.form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy||uncertain||submit.disabled||life.signal.aborted)return;
    try{
      const parameters=fields.read();if(!parameters)return;
      const payload=spec.serverEffect==='external'?{operation:spec.id,parameters,
        reason:'用户在工具详情核对后的申请',idempotencyKey:parameters.idempotencyKey,expiresSeconds:900}:
        {skillId:spec.id,version:spec.version,parameters};
      if(spec.effect==='read'){busy=true;submit.disabled=true;await execute(payload);return;}
      const frozen=JSON.stringify(payload);
      const dialog=element('dialog');dialog.className='ds-dialog';
      const confirm=element('button',spec.serverEffect==='external'?'确认提交申请':'确认生成提案');confirm.type='button';confirm.className='ds-button';
      const close=element('button','取消');close.type='button';close.onclick=()=>dialog.close();
      dialog.append(element('h2','核对工具操作'),element('p','确认内容已固定；真实写入继续使用控制中心的审批流程。'),element('pre',frozen),close,confirm);
      busy=true;submit.disabled=true;
      confirm.onclick=async()=>{if(confirm.disabled)return;confirm.disabled=true;await execute(JSON.parse(frozen));dialog.close();};
      dialog.addEventListener('close',()=>{busy=false;update();dialog.remove();},{once:true});
      life.signal.addEventListener('abort',()=>dialog.remove(),{once:true});
      document.body.append(dialog);dialog.showModal();
    }catch(error){status.textContent=error.message;}
    finally{if(spec.effect==='read'){busy=false;update();}}
  });
  if(access)refreshHistory().catch(()=>{if(!life.signal.aborted)status.textContent='工具可浏览，暂时无法读取历史回执。';});
}
