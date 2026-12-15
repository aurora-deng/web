/* First contact uses BOSS's configured greeting and online resume card, never an attachment. */
const NEBULA_GREETING_POLICY='boss_account_default_greeting_and_online_resume';
function createConfirmedGreeting(io) {
  const operations=new Map();
  const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))).map(n=>n.toString(16).padStart(2,'0')).join('');
  async function prepare(args) {
    if(args?.kind!=='greeting'||args.message!==NEBULA_GREETING_POLICY||args.resumeName||args.recipient!=='该岗位招聘方'||!/^[A-Za-z0-9_-]{1,128}$/.test(args.jobId||'')||!args.title||!args.company)
      return {ready:false,state:'invalid_content',note:'首联必须核对具体岗位及账号默认招呼和在线简历名片。'};
    const current=io.context(args);if(!current.ready)return current;
    if(io.evidence(args))return {ready:false,state:'existing_contact',note:'该岗位已可继续沟通，跳过重复打招呼。'};
    const contextDigest=await hash(current.contextKey),latest=io.context(args);
    if(!latest.ready||latest.contextKey!==current.contextKey||args.contextDigest&&args.contextDigest!==contextDigest)return {ready:false,state:'context_changed',note:'岗位或匹配条件已变化，请重新核对。'};
    return {ready:true,contextDigest,contextKey:current.contextKey};
  }
  function execute(id,args) {
    if(!/^[a-f0-9]{64}$/.test(id||''))return Promise.resolve({state:'blocked',clicked:false,note:'执行标识无效。'});
    if(operations.has(id))return operations.get(id).promise;
    if(operations.size>=20)return Promise.resolve({state:'blocked',clicked:false,note:'本页首联记录已达上限。'});
    const op={cancelled:false,clicked:false,promise:null};operations.set(id,op);
    op.promise=(async()=>{
      let reserved=false,result;
      try{
        const check=await prepare(args);if(!check.ready)return {state:'blocked',clicked:false,note:check.note};
        const same=()=>{const current=io.context(args,id);return current.ready&&current.contextKey===check.contextKey;};
        io.before?.();
        if(op.cancelled||!same())return {state:'blocked',clicked:false,note:'已取消或岗位已变化，未打招呼。'};
        // A crash after this durable reservation must never lead to a second click.
        reserved=await io.reserve(args,id);
        if(!reserved||op.cancelled||!same()||!io.canClick(args)||io.evidence(args))result={state:'blocked',clicked:false,note:'发送前复核或防重复检查未通过，未点击；请核对记录。'};
        else{
          op.clicked=true;io.click(args);
          for(let n=0;n<20;n++){
            await io.pause(500);
            if(op.cancelled||!same())break;
            io.stay?.();
            if(io.evidence(args)){result={state:'observed',clicked:true,note:'同一岗位按钮变为继续沟通；首联已触发，默认招呼内容及送达待网站核实，未发附件。'};break;}
          }
          result=result||{state:'uncertain',clicked:true,note:'已尝试首联，未取得同一岗位证据；停止本批，不自动重试。'};
        }
      }catch{result={state:op.clicked?'uncertain':'blocked',clicked:op.clicked,note:'首联执行中断，已停止后续动作，请核对网站记录。'};}
      finally{io.after?.();}
      if(reserved)try{await io.finish(args,id,result);}catch{return {state:'uncertain',clicked:op.clicked,note:'首联记录保存失败，停止本批；请核对网站，不自动重试。'};}
      return result;
    })();return op.promise;
  }
  return Object.freeze({prepare,execute,cancel:id=>{const op=operations.get(id);if(op)op.cancelled=true;return {cancelled:!!op};},cancelAll:()=>{for(const op of operations.values())op.cancelled=true;}});
}
function installNativeGreetingActions() {
  const normal=value=>String(value||'').normalize('NFKC').replace(/\s+/g,' ').trim();
  const visible=el=>!!el&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'&&getComputedStyle(el).display!=='none';
  const buttons=label=>exact('a.op-btn-chat,a.btn-startchat',label).filter(visible);
  const capacity=data=>Math.max(0,Math.floor(Number(data.profile.target)||0)-stateStats(data).contacted);
  const qualifies=(job,data)=>!!job&&job.complete===true&&job.assessment?.eligible===true&&canQueue(job,data);
  const idle=data=>!data.runner&&!data.pauseState?.active;
  const settings=()=>{
    try{gate();}catch{return {enabled:false,note:'请在网站完成登录或验证，再重新确认本批。'};}
    if(location.pathname!=='/web/geek/notify-set'||new URL(location.href).searchParams.get('type')!=='greetSet')return {enabled:false,note:'请在账号打招呼语设置页检查。'};
    let candidates=all('h4 .ui-switch').filter(visible);if(!candidates.length)candidates=all('.ui-switch,[role="switch"]').filter(visible);
    const enabled=candidates.length===1&&!disabled(candidates[0])&&(candidates[0].getAttribute('aria-checked')==='true'||candidates[0].classList.contains('ui-switch-checked'));
    return {enabled,note:enabled?'已确认账号默认招呼开启；不修改账号设置。':'未能确认默认招呼已开启。请在当前网页自行检查并开启，然后重新确认清单；程序不会替你更改设置。'};
  };
  const plan=packet=>{
    const ids=packet?.jobIds;if(!Array.isArray(ids)||!ids.length||ids.length>20||new Set(ids).size!==ids.length||ids.some(id=>!/^[A-Za-z0-9_-]{1,128}$/.test(id)))throw Error('本批只支持1至20个明确岗位');
    const data=read();if(!idle(data))return {ready:false,note:'请先结束采集或解除暂停，再确认本批打招呼。'};
    rescore(data);if(capacity(data)<ids.length)return {ready:false,note:'本批超过插件设定的今日沟通剩余额度，请减少勾选或自行调整设置。'};
    const targets=[];for(const id of ids){const job=data.jobs.find(row=>E.jobId(row.url)===id);if(!qualifies(job,data)||!job.title||!job.company)return {ready:false,note:'所选岗位已变化、不合格或已有沟通记录，请同步后重新选择。'};
      targets.push({jobId:id,title:String(job.title).slice(0,160),company:String(job.company).slice(0,160),recipient:'该岗位招聘方',kind:'greeting',message:NEBULA_GREETING_POLICY,resumeName:''});}
    return {ready:true,targets};
  };
  let hidden='',ownPanel;
  const controller=createConfirmedGreeting({
    context(args,execution){
      try{gate();}catch{return {ready:false,state:'manual_verification',note:'需要完成登录或网站验证，停止本批。'};}
      const data=read(),stored=data.jobs.find(row=>E.jobId(row.url)===args.jobId);
      if(!idle(data))return {ready:false,state:'task_active',note:'另有采集任务或暂停状态，未打招呼。'};
      if(E.jobId(location.href)!==args.jobId||!stored)return {ready:false,state:'wrong_job',note:'当前网页与所选岗位不一致。'};
      const detail=detailData(stored);if(!detail?.complete)return {ready:false,state:'loading',note:'岗位正文尚未完整加载，请稍后重新核对。'};
      if(normal(detail.title)!==normal(args.title)||normal(detail.company)!==normal(args.company))return {ready:false,state:'changed_job',note:'网站岗位或公司与确认清单不一致。'};
      const ledger=communicationMatch(stored,data),owned=!!execution&&ledger?.nebulaExecution===execution;
      if(ledger&&!owned)return {ready:false,state:ledger.state==='confirmed'?'existing_contact':'previous_attempt',note:'已有永久沟通记录，跳过重复首联；未确认结果须人工核对。'};
      const latest={...stored,...detail};data.jobs=data.jobs.map(row=>row===stored?latest:row);rescore(data);
      if(!latest.assessment?.eligible||!latest.complete||(!owned&&!canQueue(latest,data)))return {ready:false,state:'ineligible',note:'最新 JD 未通过完整匹配，未打招呼。'};
      if(!owned&&capacity(data)<1)return {ready:false,state:'quota',note:'已达到设定的今日沟通数量，停止本批。'};
      const immediate=buttons('立即沟通'),continued=buttons('继续沟通');
      if(immediate.length+continued.length!==1||immediate.length===1&&disabled(immediate[0]))return {ready:false,state:'manual_required',note:'沟通按钮尚未就绪或无法唯一确认。'};
      return {ready:true,contextKey:JSON.stringify([args.jobId,normal(detail.title),normal(detail.company),detail.description,latest.assessment.score])};
    },
    before(){ownPanel=panel?.host;if(ownPanel){hidden=ownPanel.style.visibility;ownPanel.style.visibility='hidden';}},after(){if(ownPanel)ownPanel.style.visibility=hidden;},
    evidence:()=>buttons('继续沟通').length===1,
    canClick(){const elements=buttons('立即沟通');if(elements.length!==1||disabled(elements[0]))return false;elements[0].scrollIntoView({block:'center',behavior:'instant'});const r=elements[0].getBoundingClientRect(),top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return top===elements[0]||elements[0].contains(top);},
    async reserve(args,id){let reserved=false;await mutate(data=>{const job=data.jobs.find(row=>E.jobId(row.url)===args.jobId);if(!idle(data)||!qualifies(job,data)||communicationMatch(job,data)||capacity(data)<1)return;Object.assign(job,{status:'pending',attemptedAt:new Date().toISOString(),attemptedBy:tabId});const ledger=recordCommunication(data,job,'attempted','NEBULA 已确认本批首联，点击前永久防重');ledger.nebulaExecution=id;reserved=true;});await globalThis.NebulaManagedRecruitment.flush();return reserved;},
    click(){const current=buttons('立即沟通');if(current.length!==1||disabled(current[0]))throw Error('按钮已变化');current[0].click();},
    stay(){const stay=exact('.default-btn.cancel-btn,.dialog-footer button,.boss-popup button','留在此页').filter(visible);if(stay.length>1)throw Error('弹窗不唯一');if(stay.length===1)stay[0].click();},
    async finish(args,id,result){await mutate(data=>{const job=data.jobs.find(row=>E.jobId(row.url)===args.jobId),ledger=job&&communicationMatch(job,data);if(!job||ledger?.nebulaExecution!==id)throw Error('防重记录已变化');const observed=result.state==='observed'&&result.clicked,now=new Date().toISOString();Object.assign(job,{status:observed?'contacted':'uncertain',updatedAt:now,evidence:result.note,...(observed?{contactedAt:now,greetingStatus:'triggered',progressTracking:true}:{})});recordCommunication(data,job,observed?'confirmed':'attempted',result.note);queueRemove(data,'greeting',job.key);if(observed)queueAdd(data,'progress',job.key);});await globalThis.NebulaManagedRecruitment.flush();globalThis.NebulaManagedRecruitment.hooks.publishPreview();},
    pause:ms=>sleep(ms)
  });
  window.addEventListener('pagehide',()=>controller.cancelAll());
  return {plan,settings,...controller,prepare:async args=>{
    const result=await controller.prepare(args);
    if(result.state==='ineligible'&&E.jobId(location.href)===args.jobId){
      const detail=detailData();if(detail?.complete&&normal(detail.title)===normal(args.title)&&normal(detail.company)===normal(args.company)){
        await mutate(data=>{const job=data.jobs.find(row=>E.jobId(row.url)===args.jobId);if(!job||communicationMatch(job,data))return;Object.assign(job,detail);job.assessment=E.evaluate(job,data.profile);job.status=job.assessment.status;job.updatedAt=new Date().toISOString();queueRemove(data,'greeting',job.key);});
        await globalThis.NebulaManagedRecruitment.flush();globalThis.NebulaManagedRecruitment.hooks.publishPreview();
      }
    }
    if(result.state==='existing_contact'&&buttons('继续沟通').length===1){
      await mutate(data=>{const job=data.jobs.find(row=>E.jobId(row.url)===args.jobId);if(!job||communicationMatch(job,data))return;
        Object.assign(job,{status:'existing',updatedAt:new Date().toISOString(),evidence:'详情已为继续沟通，跳过首联，不计本批新增沟通。'});recordCommunication(data,job,'confirmed',job.evidence);queueRemove(data,'greeting',job.key);
      });await globalThis.NebulaManagedRecruitment.flush();globalThis.NebulaManagedRecruitment.hooks.publishPreview();
    }
    return result;
  }};
}
if(typeof module!=='undefined'&&module.exports)module.exports={createConfirmedGreeting,NEBULA_GREETING_POLICY};
