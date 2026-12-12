/* Local preview state. Neither page hints nor saving a draft authorize a send. */
(() => {
  'use strict';
  const key=owner=>{if(!/^[a-f0-9]{64}$/.test(owner||''))throw Error('账号范围尚未核验');return 'nebula.recruitment.preview.v1:'+owner;};
  function load(storage,owner){
    const raw=storage.getItem(key(owner));if(raw===null)return {version:1,drafts:[]};
    let data;try{data=JSON.parse(raw);}catch{throw Error('本机清单格式异常，原记录已保留');}
    if(data?.version!==1||!Array.isArray(data.drafts)||data.drafts.length>50)throw Error('本机清单格式异常，原记录已保留');
    return data;
  }
  function saveDraft(storage,owner,source,message,resumeName,ids,recipients={}){
    const selected=new Set(ids),jobs=source.jobs.filter(job=>selected.has(job.jobId));
    if(!jobs.length||jobs.length!==selected.size||jobs.some(job=>!job.eligible||!job.complete||!/^[A-Za-z0-9_-]{1,128}$/.test(job.jobId)||job.url!=='https://www.zhipin.com/job_detail/'+job.jobId+'.html'))throw Error('请先选择已完成 JD 复核且可投的岗位');
    message=String(message||'').trim();resumeName=String(resumeName||'').trim();
    if(!message||message.length>600||!resumeName||resumeName.length>160)throw Error('请填写不超过600字的消息与附件完整文件名');
    const targets=jobs.map(job=>({...job,recipient:String(recipients[job.jobId]??job.recipient??'').trim().slice(0,80)}));
    const fingerprint=JSON.stringify({targets:targets.map(({jobId,url,title,company,recipient})=>({jobId,url,title,company,recipient})),message,resumeName});
    const data=load(storage,owner),old=data.drafts.find(draft=>draft.fingerprint===fingerprint);if(old)return old;
    if(data.drafts.length>=50)throw Error('待确认清单已达50份，原记录已保留');
    const draft={id:crypto.randomUUID(),fingerprint,state:'awaiting_confirmation',createdAt:new Date().toISOString(),sourceRevision:source.revision,targets,message,resumeName,externalAttempts:0};
    data.drafts.push(draft);storage.setItem(key(owner),JSON.stringify(data));return draft;
  }
  function mount(root,request){
    const section=document.createElement('details');section.className='recruitment-workbench';
    const title=document.createElement('summary');title.textContent='招聘任务、消息与待确认清单';
    const task=document.createElement('p'),messages=document.createElement('div'),history=document.createElement('div'),feedback=document.createElement('p');feedback.setAttribute('role','status');
    const open=document.createElement('button');open.type='button';open.textContent='查看投递预览';open.disabled=true;
    const refresh=document.createElement('button');refresh.type='button';refresh.textContent='同步插件记录';refresh.onclick=()=>request('plugin_snapshot');
    const stop=document.createElement('button');stop.type='button';stop.textContent='停止后续动作';stop.hidden=true;
    section.append(title,task,open,refresh,stop,messages,history,feedback);root.append(section);
    const dialog=document.createElement('dialog');dialog.className='recruitment-preview';document.body.append(dialog);
    let owner='',source=null,seenReady='',disposed=false;
    const states={pending:'待逐条确认',not_sent:'本次未点击发送，可重新核对后准备',stale:'原确认已失效，请重新核对当前会话',attempted:'执行结果待核对，禁止自动重试',observed:'匹配到网页记录，未核实送达',uncertain:'结果待核对，不自动重试',cancelled:'已取消，未执行'};
    const node=(tag,text)=>{const item=document.createElement(tag);item.textContent=text;return item;};
    function renderHistory(){try{
      const data=load(localStorage,owner);history.replaceChildren(node('p','本机待确认清单 '+data.drafts.length+' 份；原生记录 '+(data.receipts?.length||0)+' 条。'));
      for(const row of (data.receipts||[]).slice(-20).reverse()){const button=node('button',(states[row.state]||'待核对')+' · '+row.id.slice(0,10));button.type='button';button.onclick=()=>request('application_inspect',{id:row.id});history.append(button);}
    }catch(error){history.textContent=error.message;}}
    function remember(row){try{const data=load(localStorage,owner);if(data.receipts!==undefined&&!Array.isArray(data.receipts))throw Error('原历史索引异常，已保留');data.receipts=data.receipts||[];const old=data.receipts.find(item=>item.id===row.id);if(old)old.state=row.state;else if(data.receipts.length<256)data.receipts.push({id:row.id,state:row.state});else throw Error('历史索引已满');localStorage.setItem(key(owner),JSON.stringify(data));}catch{feedback.textContent='原生记录已保存，浏览器索引未更新；请保留当前回执编号。';}}
    function showNative(row){
      remember(row);renderHistory();dialog.close();dialog.replaceChildren();const args=row.arguments;
      dialog.append(node('h2','原生确认卡'),node('p',args.company+' · '+args.title+' · 招聘方（网页提示）：'+args.recipient),node('p','会话核对码：'+args.contextDigest.slice(0,12)),node('p',args.kind==='message'?'本次只发送以下文字':'本次只确认网站已选附件：'+args.resumeName));
      if(args.kind==='message')dialog.append(node('pre',args.message));
      dialog.append(node('p',states[row.state]||'状态待核对'),node('p',row.result?.note||'准备确认不会发送，确认仅对本卡片的内容生效。'));
      if(row.state==='pending'){
        const confirm=node('button','确认本条发送');confirm.type='button';confirm.onclick=()=>{if(confirm.disabled)return;confirm.disabled=true;dialog.close();feedback.textContent='原生执行中，等待网站记录；请勿重复操作。';stop.hidden=false;stop.disabled=false;stop.onclick=()=>{stop.disabled=true;request('application_cancel',{id:row.id});};request('application_confirm',{id:row.id,digest:row.digest,nonce:row.nonce});};
        const cancel=node('button','取消本条');cancel.type='button';cancel.onclick=()=>{cancel.disabled=true;request('application_cancel',{id:row.id});};dialog.append(confirm,cancel);
      }
      if(row.state==='attempted'){const cancel=node('button','停止后续动作');cancel.type='button';cancel.onclick=()=>request('application_cancel',{id:row.id});dialog.append(cancel);}
      const close=node('button','返回浏览器');close.type='button';close.onclick=()=>dialog.close();dialog.append(close);dialog.showModal();
    }

    function preview(){
      if(!source?.jobs?.length){feedback.textContent='尚无岗位，请先在插件采集并复核 JD。';return;}
      if(dialog.open)return;
      dialog.replaceChildren();dialog.append(node('h2','投递预览'),node('p','以下来自网页和插件，须核对岗位、招聘方、附件及消息。保存清单不会发送。'));
      const selected=new Map(),recipients={};
      for(const job of source.jobs){
        const row=document.createElement('fieldset'),choice=document.createElement('input');choice.type='checkbox';choice.checked=!!job.eligible&&!!job.complete;choice.disabled=!job.eligible||!job.complete;selected.set(job.jobId,choice);
        const label=document.createElement('label');label.append(choice,document.createTextNode(job.company+' · '+job.title+' · '+job.score+'分'));row.append(label,node('p',job.reasons.join('；')||'请在原岗位核对要求'));
        if(choice.disabled)row.append(node('small','尚未通过完整 JD 复核或已有处理记录，不纳入待投岗位。'));
        const recruiter=document.createElement('input');recruiter.value=job.recipient||'';recruiter.maxLength=80;recruiter.placeholder='待核对的招聘方姓名';recruiter.setAttribute('aria-label','招聘方姓名');recipients[job.jobId]=recruiter;row.append(recruiter);dialog.append(row);
      }
      const resume=document.createElement('input');resume.value=source.resumeName||'';resume.maxLength=160;resume.placeholder='BOSS 账号内附件的完整文件名（尚未核对）';resume.setAttribute('aria-label','附件完整文件名');
      const message=document.createElement('textarea');message.maxLength=600;message.placeholder='填写将要发送的完整消息；只写真实经历';message.setAttribute('aria-label','待发送消息');
      const status=node('p','先保存草稿；执行须重新核对当前会话，并在原生确认卡逐条确认。');status.setAttribute('role','status');
      const save=node('button','保存待确认清单');save.type='button';
      // Capture the reviewed snapshot. Background polling never changes these targets.
      const reviewed=structuredClone(source),reviewedOwner=owner;
      save.onclick=()=>{try{if(owner!==reviewedOwner)throw Error('账号已变化，请重新预览');const draft=saveDraft(localStorage,owner,reviewed,message.value,resume.value,[...selected].filter(([,box])=>box.checked).map(([id])=>id),Object.fromEntries(Object.entries(recipients).map(([id,input])=>[id,input.value])));status.textContent='清单已保存，待具体确认；未发送、未上传。编号 '+draft.id;renderHistory();}catch(error){status.textContent=error.message;}};
      const actions=document.createElement('div');actions.append(node('p','发送前须自行打开对应的已有会话。附件操作还须在 BOSS 选中完整文件名；不会自动发送未知的默认招呼。'));
      for(const target of reviewed.jobs)for(const kind of ['message','resume']){
        const prepare=node('button',(kind==='message'?'核对并准备消息：':'核对并准备附件：')+target.title);prepare.type='button';prepare.disabled=!target.complete;
        prepare.onclick=()=>{if(owner!==reviewedOwner){status.textContent='账号已变化，请重新核对';return;}status.textContent='正在通过受保护的插件通道核对当前会话…';request('application_propose',{arguments:{kind,jobId:target.jobId,title:target.title,company:target.company,recipient:recipients[target.jobId].value.trim(),message:kind==='message'?message.value.trim():'',resumeName:kind==='resume'?resume.value.trim():''}});};actions.append(prepare);
      }
      const close=node('button','返回浏览器');close.type='button';close.onclick=()=>dialog.close();dialog.append(resume,message,status,save,actions,close);dialog.showModal();
    }
    function clear(){dialog.close();dialog.replaceChildren();owner='';source=null;seenReady='';task.textContent='浏览器已关闭，进度仍保存在本机插件。';messages.replaceChildren();history.textContent='';feedback.textContent='';stop.hidden=true;open.disabled=true;}
    open.onclick=preview;
    return {
      receiveApplication(value){if(disposed||value?.nativeRecruitment!==true||value.ownerKey!==owner)return;stop.hidden=true;if(value.proposal)showNative(value.proposal);else this.error(value.note||'请在网站核对后重新准备');},
      error(message){feedback.textContent=message;const line=dialog.querySelector('[role=status]');if(line)line.textContent=message;section.open=true;},
      receive(value){
        if(disposed||value?.nativePluginSnapshot!==true||!/^[a-f0-9]{64}$/.test(value.ownerKey||''))return;
        if(owner&&owner!==value.ownerKey)clear();owner=value.ownerKey;
        if(value.snapshot?.available===false){task.textContent='正在等待插件初始化…';return;}
        source=value.snapshot;
        task.textContent=({search:'正在搜索和采集',review:'正在复核 JD',paused:'已暂停',idle:'等待读取或确认'}[source.phase]||'状态待核对')+' · 已记录 '+source.total+' 个岗位 · 当前步骤 '+source.done;
        open.disabled=!source.jobs.length;messages.replaceChildren(node('h3','插件已读取的消息（分类仅供核对）'));
        const kinds={automatic:'自动回执',rejected:'疑似拒绝',interview:'疑似面试邀约',resume:'疑似附件请求',review:'待人工核对'};
        for(const item of source.messages)messages.append(node('p',(kinds[item.kind]||'待核对')+'：'+item.preview));
        renderHistory();
        if(source.event==='preview_ready'&&source.revision!==seenReady){seenReady=source.revision;section.open=true;preview();}
        if(source.event==='error'||source.event==='paused'){section.open=true;feedback.textContent=source.note;}
      },
      clear,
      dispose(){disposed=true;dialog.close();dialog.remove();section.remove();}
    };
  }
  globalThis.NebulaRecruitmentWorkbench={mount,load,saveDraft};
})();
