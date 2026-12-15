/* Native-only entry points are called in the extension's isolated context. */
function createConfirmedRecruitment(io) {
  const operations=new Map();
  const digest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))).map(value=>value.toString(16).padStart(2,'0')).join('');
  async function prepare(args) {
    if(!args||!['message','resume'].includes(args.kind)||!/^[A-Za-z0-9_-]{1,128}$/.test(args.jobId||'')||
      !args.company||!args.title||!args.recipient)return {ready:false,state:'manual_required',note:'请先核对岗位和招聘方。'};
    if(args.kind==='message'&&(!args.message||args.message.length>600||args.resumeName))return {ready:false,state:'invalid_content',note:'本次仅发送已核对的完整消息。'};
    if(args.kind==='resume'&&(!args.resumeName||args.message||/[\\/:]/.test(args.resumeName)))return {ready:false,state:'invalid_content',note:'请填写账号附件的完整文件名，不使用本机路径。'};
    const context=io.context(args);if(!context.ready)return context;
    if(io.evidence(args)>0)return {ready:false,state:'existing_evidence',note:'当前会话已有相同消息或附件，停止重复发送，请核对记录。'};
    if(args.kind==='message'){
      const current=io.draft();if(current&&current!==args.message)return {ready:false,state:'draft_conflict',note:'网站输入框已有其他草稿，已保留，请先自行处理。'};
      if(io.evidence(args)>0)return {ready:false,state:'existing_evidence',note:'当前会话已有相同消息，停止重复发送，请核对记录。'};
      if(!(io.canPrepareMessage?io.canPrepareMessage():io.canSendMessage()))return {ready:false,state:'manual_required',note:'发送按钮无法唯一确认，请先在 BOSS 核对。'};
    }else if(!io.canSendResume(args))return {ready:false,state:'manual_file_selection',note:'请先在 BOSS 打开附件面板并选中这份完整文件名；程序不会猜选附件。'};
    const contextDigest=await digest(context.contextKey);if(!io.context(args).ready||io.context(args).contextKey!==context.contextKey||args.contextDigest&&args.contextDigest!==contextDigest)return {ready:false,state:'context_changed',note:'当前会话和核对时不同，请重新准备。'};
    return {ready:true,state:'ready',contextDigest,contextKey:context.contextKey,note:'仅对当前已有会话执行本次明确确认的动作。'};
  }
  async function execute(id,args) {
    if(!/^[a-f0-9]{64}$/.test(id||''))return {state:'blocked',clicked:false,note:'执行标识无效。'};
    if(operations.has(id))return operations.get(id).promise;
    if(operations.size>=256)return {state:'blocked',clicked:false,note:'本页执行记录已达上限，请先核对记录。'};
    const operation={cancelled:false,clicked:false,promise:null};operations.set(id,operation);
    operation.promise=(async()=>{
      const initial=await prepare(args);if(!initial.ready)return {state:'blocked',clicked:false,note:initial.note};
      const same=()=>{const current=io.context(args);return current.ready&&current.contextKey===initial.contextKey;};
      try{
        io.before?.();
        if(operation.cancelled||!same())return {state:'blocked',clicked:false,note:'已取消或会话已变化，未点击发送。'};
        if(args.kind==='message'){const existing=io.draft();if(existing&&existing!==args.message)return {state:'blocked',clicked:false,note:'网站草稿已变化，已保留，未发送。'};io.fill(args.message);await io.pause(350);}
        if(operation.cancelled||!same())return {state:'blocked',clicked:false,note:'已取消或会话已变化，未点击发送。'};
        if(args.kind==='message'&&(io.draft()!==args.message||!io.canSendMessage())||args.kind==='resume'&&!io.canSendResume(args))return {state:'blocked',clicked:false,note:'发送前内容或所选附件发生变化，未点击发送。'};
        if(io.evidence(args)>0)return {state:'blocked',clicked:false,note:'相同消息或附件已出现，未重复点击发送。'};
        if(io.canClick&&!io.canClick(args))return {state:'blocked',clicked:false,note:'发送按钮被遮挡或不可见，未点击发送。'};
        const before=io.evidence(args);operation.clicked=true;
        if(args.kind==='message')io.sendMessage();else io.sendResume(args);
        for(let n=0;n<10;n++){
          await io.pause(500);
          if(operation.cancelled||!same())return {state:'uncertain',clicked:true,note:'发送后取消或会话变化，请人工核对；不会自动重试。'};
          if(io.evidence(args)>before)return {state:'observed',clicked:true,note:'同一会话出现匹配的我方消息；这是网页记录，未核实送达。'};
        }
        return {state:'uncertain',clicked:true,note:'未观察到匹配的新增消息，请人工核对；不会自动重试。'};
      }catch{return {state:operation.clicked?'uncertain':'blocked',clicked:operation.clicked,note:'执行中断，已停止后续动作，请核对网站记录。'};}finally{io.after?.();}
    })();
    return operation.promise;
  }
  return Object.freeze({prepare,execute,cancel:id=>{const operation=operations.get(id);if(operation)operation.cancelled=true;return {cancelled:!!operation};},cancelAll:()=>{for(const operation of operations.values())operation.cancelled=true;}});
}
function installNativeRecruitmentActions() {
  const norm=value=>String(value||'').normalize('NFKC').replace(/\s+/g,' ').trim();
  const visible=element=>!!element&&element.getClientRects().length>0&&getComputedStyle(element).visibility!=='hidden'&&getComputedStyle(element).display!=='none';
  const selectedResume=()=>{
    const panels=all('.panel-resume,.resume-popover,.resume-dialog,[class*="panel-resume"]').filter(visible);if(panels.length!==1)return null;const scope=panels[0];
    const rows=all('ul.resume-list li.list-item,.resume-list .list-item,.resume-list li',scope).filter(visible);
    const chosen=rows.filter(row=>row.matches('.selected,.active,[aria-selected="true"]')||row.querySelector('input[type="radio"]:checked'));
    if(chosen.length!==1)return null;const name=resumeName(chosen[0]);
    const buttons=all('.btn-sure-v2,.btn-confirm',scope).filter(button=>visible(button)&&!disabled(button)&&/^(发送|确定|确认发送)$/.test(button.textContent.trim()));
    return name&&buttons.length===1?{name,button:buttons[0]}:null;
  };
  const sends=()=>chatSendControls().filter(visible);
  const messageControls=()=>all('button.btn-send,.btn-send,button').filter(element=>visible(element)&&/^(发送|send)$/i.test(element.textContent.trim()));
  const hit=element=>{if(!visible(element))return false;const r=element.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(x<0||y<0||x>=innerWidth||y>=innerHeight)return false;const top=document.elementFromPoint(x,y);return top===element||element.contains(top);};
  const ownPanel=panel?.host;let previousVisibility='';
  const controller=createConfirmedRecruitment({
    before(){if(ownPanel){previousVisibility=ownPanel.style.visibility;ownPanel.style.visibility='hidden';}},after(){if(ownPanel)ownPanel.style.visibility=previousVisibility;},
    canClick:args=>args.kind==='message'?sends().length===1&&hit(sends()[0]):!!selectedResume()&&hit(selectedResume().button),
    context(args){
      try{gate();}catch{return {ready:false,state:'manual_verification',note:'请先在 BOSS 完成登录或网站验证。'};}
      const state=read();if(state.runner||state.pauseState?.active)return {ready:false,state:'task_active',note:'请先结束采集或解除暂停，再核对当前会话。'};
      const ctx=chatContext();
      if(!ctx||ctx.linkId!==args.jobId||norm(ctx.company)!==norm(args.company)||norm(ctx.title)!==norm(args.title)||norm(ctx.name)!==norm(args.recipient))return {ready:false,state:'manual_contact_required',note:'请先自行打开该岗位的已有会话；无法核对默认招呼原文时，不自动点击“立即沟通”。'};
      const active=first('.user-list-content li.active,.chat-list li.active,.friend-list li.active,[role="listitem"][aria-selected="true"]');
      const stable=active?.getAttribute('data-boss-id')||active?.getAttribute('data-user-id')||active?.getAttribute('data-id');
      if(!stable||stable.length>128)return {ready:false,state:'manual_required',note:'无法核对当前会话的稳定标识，请在网站手动处理。'};
      return {ready:true,contextKey:[ctx.linkId,norm(ctx.company),norm(ctx.title),norm(ctx.name),stable].join('\n')};
    },
    draft(){const input=chatInputControl();return input?String('value'in input?input.value:input.innerText||input.textContent||'').trim():'';},
    fill:message=>fillChatInput(chatInputControl(),message),
    canPrepareMessage:()=>!!chatInputControl()&&messageControls().length===1,
    canSendMessage:()=>!!chatInputControl()&&sends().length===1,
    sendMessage:()=>sends()[0].click(),
    canSendResume:args=>{const selected=selectedResume();return !!selected&&String(selected.name).trim()===args.resumeName;},
    sendResume:args=>{const selected=selectedResume();if(!selected||String(selected.name).trim()!==args.resumeName)throw Error('所选附件已变化');selected.button.click();},
    evidence:args=>{
      const scope=chatMessageContainer();if(!scope)return 0;
      const rows=all('li.message-item.item-my,li.message-item.item-myself,li.item-my,li.item-myself',scope).filter(row=>visible(row)&&!row.matches('.sending,.send-fail,.message-error')&&!row.querySelector('.sending,.send-fail,.message-error'));
      return rows.filter(row=>args.kind==='resume'?String(resumeName(row)).trim()===args.resumeName:!row.querySelector('.resume-card,.file-card')&&String(selectText(row,['.text','.message-text','.message-content'])||row.innerText||'').replace(/\r\n/g,'\n').trim()===args.message).length;
    },
    pause:milliseconds=>sleep(milliseconds)
  });
  const hooks=globalThis.NebulaManagedRecruitment.hooks;
  const greeting=installNativeGreetingActions();
  hooks.greetingPlan=greeting.plan;hooks.greetingSettings=greeting.settings;
  const recorded=new Set();
  hooks.nativePrepare=async args=>{const result=await (args?.kind==='greeting'?greeting:controller).prepare(args);delete result.contextKey;return result;};
  hooks.nativeExecute=async packet=>{
    if(packet.arguments?.kind==='greeting')return greeting.execute(packet.id,packet.arguments);
    const result=await controller.execute(packet.id,packet.arguments);
    if(result.state==='observed'&&result.clicked&&!recorded.has(packet.id))try{
      recorded.add(packet.id);
      await mutate(data=>{const job=data.jobs.find(row=>E.jobId(row.url)===packet.arguments.jobId);if(!job)return;const now=new Date().toISOString();
        if(packet.arguments.kind==='resume'){Object.assign(job,{status:'submitted',submittedAt:now,attachmentQueueState:'sent',attachmentObservedAt:now,evidence:'NEBULA 在同一会话观察到匹配的我方附件消息；送达未核实'});queueRemove(data,'attachment',job.key);queueRemove(data,'progress',job.key);}
        else{if(job.status!=='submitted')job.status='contacted';job.contactedAt=job.contactedAt||now;job.evidence='NEBULA 在同一会话观察到匹配的我方文字消息；送达未核实';}
        job.updatedAt=now;recordCommunication(data,job,'confirmed',job.evidence);
      });
      globalThis.NebulaManagedRecruitment.hooks.publishPreview();
    }catch{result.note+='；插件的本机状态未能更新，请核对原生回执。';}
    return result;
  };
  hooks.nativeCancel=packet=>{const a=controller.cancel(packet.id),b=greeting.cancel(packet.id);return {cancelled:a.cancelled||b.cancelled};};
  window.addEventListener('pagehide',()=>controller.cancelAll());
}
if(typeof module!=='undefined'&&module.exports)module.exports={createConfirmedRecruitment};
