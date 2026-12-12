/* Injected inside the existing helper closure. Only bounded previews leave it. */
function recruitmentSnapshot(data, event, revision, matcher, queueable, operationNote='') {
  const clean=(value,n=160)=>Array.from(String(value??'').trim()).slice(0,n).join('')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g,'[手机号已移除]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,'[邮箱已移除]');
  const idOf=job=>{try{const u=new URL(job.url),id=/^\/job_detail\/([A-Za-z0-9_-]{1,128})\.html$/.exec(u.pathname)?.[1];return u.origin==='https://www.zhipin.com'&&!u.username&&!u.password?id:null;}catch{return null;}};
  const source=(data.jobs||[]).filter(job=>!job.archived&&idOf(job)),seen=new Set();
  const jobs=source.filter(job=>{const id=idOf(job);if(seen.has(id))return false;seen.add(id);return true;})
    .sort((a,b)=>Number(queueable(b,data))-Number(queueable(a,data))||(Number(b.assessment?.score)||0)-(Number(a.assessment?.score)||0)).slice(0,10).map(job=>({
      jobId:idOf(job),url:'https://www.zhipin.com/job_detail/'+idOf(job)+'.html',title:clean(job.title),company:clean(job.company),recipient:clean(job.recruiterName,80),
      score:Math.max(0,Math.min(100,Number(job.assessment?.score)||0)),eligible:!!queueable(job,data),complete:!!job.complete,
      reasons:[...(job.assessment?.reject||[]),...(job.assessment?.review||[]),...(job.assessment?.reasons||[])].slice(0,3).map(value=>clean(value,120))
    }));
  const byKey=new Map(source.map(job=>[job.key,job]));
  const messages=(data.replies||[]).slice(-10).flatMap(message=>{
    const job=byKey.get(message.jobKey);if(!job)return [];const info=matcher.classifyReply(String(message.content||''));
    return [{jobId:idOf(job),kind:info.kind==='automatic'?'automatic':info.kind==='rejected'?'rejected':info.interview?'interview':info.resumeRequested?'resume':'review',preview:clean(message.content,160)}];
  });
  const runner=data.runner,phase=runner&&['search','review'].includes(runner.mode)?runner.mode:data.pauseState?.active?'paused':'idle';
  const result={version:1,revision,event,phase,total:Math.min(20000,source.length),done:Math.max(0,Math.min(20000,Number(runner?.index)||0)),
    resumeName:clean(data.profile?.resumeFile,160),jobs,messages,note:clean(operationNote||(data.pauseState?.active?data.pauseState.reason:'页面及插件提供的线索须在发送前核对；当前没有发送动作。'),160)};
  while(new TextEncoder().encode(JSON.stringify(result)).byteLength>40000&&(result.messages.length||result.jobs.length)){
    if(result.messages.length)result.messages.pop();else result.jobs.pop();
  }
  return result;
}
function installRecruitmentWorkbench() {
  installNativeRecruitmentActions();
  let marker=document.getElementById('nebula-recruitment-snapshot');
  if(marker)return;
  marker=document.createElement('script');marker.id='nebula-recruitment-snapshot';marker.type='application/json';document.body.append(marker);
  for(const id of ['cpp-daily-sync-enabled','cpp-auto-continue','cpp-auto-courtesy','cpp-ai-enabled','cpp-ai-auto-send']){
    const input=document.getElementById(id);if(input){input.disabled=true;input.title='原设置已保留；当前预览阶段不启动后台沟通或AI外发';}
  }
  let event='sync',sequence=0,previous='',running=false,failureNote='';
  const publish=next=>{
    if(next)event=next;
    const data=read(),kind=data.runner?'progress':data.pauseState?.active?'paused':event;
    const value=recruitmentSnapshot(data,kind,'pending',E,canQueue,failureNote),signature=JSON.stringify(value);
    if(signature===previous)return;previous=signature;value.revision=pageId+'_'+(++sequence);marker.textContent=JSON.stringify(value);
  };
  globalThis.NebulaManagedRecruitment.hooks.publishPreview=()=>publish('preview_ready');
  const run=async mode=>{
    if(running)return;running=true;failureNote='';
    try{
      if(mode==='pause'){await hold('已在 NEBULA 暂停，读取进度已保留。','manual');publish('paused');return;}
      if(mode==='messages'){await captureReplies();publish('messages');return;}
      await saveProfileForm();
      if(mode==='search'){await begin('search',E.queries(read().profile),true,{origin:'nebula_preview'});publish('progress');}
      else {await collect();await globalThis.NebulaManagedRecruitment.flush();publish('preview_ready');notice('待确认清单已同步到 NEBULA；尚未发送。');}
    }catch(error){failureNote=String(error.message||'读取失败');notice(failureNote);publish('error');}
    finally{running=false;}
  };
  globalThis.NebulaManagedRecruitment.hooks.runPreview=run;
  for(const [name,mode]of [['preview','preview'],['search','search'],['messages','messages'],['pause','pause']])document.addEventListener('nebula-recruitment-'+name,()=>void run(mode));
  const timer=setInterval(()=>publish(),1000);window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});publish();
}
if(typeof module!=='undefined'&&module.exports)module.exports={recruitmentSnapshot};
