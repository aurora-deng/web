/* Local mirror of public plugin fields. No resume, chat, credentials or uploads. */
export function commonCatalogWorkspace(rows){
  if(!Array.isArray(rows)||rows.length>20000)throw Error('岗位目录超过上限');
  const jobs=[],seen=new Set();
  for(const row of rows){
    if(!row||!/^[A-Za-z0-9_-]{1,128}$/.test(row.jobId||'')||row.url!=='https://www.zhipin.com/job_detail/'+row.jobId+'.html'||seen.has(row.jobId))throw Error('岗位目录链接或标识无效');
    seen.add(row.jobId);
    for(const key of ['title','company','city','salary','education','experience','industry','tags','description','status','submission','updatedAt','contactedAt','submittedAt'])if(typeof row[key]!=='string')throw Error('岗位目录字段无效');
    if(row.description.length>24000||row.title.length>320||row.company.length>320)throw Error('岗位目录字段超过上限');
    const submission=['evidenced','contacted','unverified','none'].includes(row.submission)?row.submission:'unverified';
    jobs.push({key:'boss:'+row.jobId,platform:'boss',url:row.url,title:row.title,company:row.company,city:row.city,salary:row.salary,education:row.education,experience:row.experience,industry:row.industry,tags:row.tags.split(/[；;、|\n]+/u).filter(Boolean).slice(0,8),description:row.description,status:row.status,score:row.score,updatedAt:row.updatedAt,
      activity:{submission,submittedAt:row.submittedAt,contactedAt:row.contactedAt,replyCount:0,automaticCount:0,replyKind:'unsynced',needsReview:submission==='unverified',source:'plugin'}});
  }
  return {jobs,queues:{},platform:'boss',summary:{submitted:jobs.filter(job=>job.activity.submission==='evidenced').length,replied:0,review:jobs.filter(job=>job.activity.needsReview).length},source:'plugin'};
}
export function mountNativeJobSync({accept,status}){
  const bridge=globalThis.chrome?.webview;if(!bridge){status('桌面版可直接同步插件岗位；网页版可导入备份。');return {sync(){},manual(){}};}
  const pending=new Map();let session='',owner='',revision='',running=false,again=false,timer,closed=false,automatic=true,modeEpoch=0;
  function rejectPending(){for(const entry of pending.values()){clearTimeout(entry.timeout);entry.reject(Error('浏览器会话已变化，保留上次记录'));}pending.clear();}
  const queue=()=>{if(!automatic)return;clearTimeout(timer);timer=setTimeout(sync,250);};
  function request(cursor){return new Promise((resolve,reject)=>{
    const requestId='career_'+crypto.randomUUID().replaceAll('-',''),scope=session;
    const timeout=setTimeout(()=>{pending.delete(requestId);reject(Error('岗位同步超时，原页面记录已保留'));},16000);
    pending.set(requestId,{scope,resolve,reject,timeout});bridge.postMessage({type:'nebula-browser-command',action:'plugin_catalog',requestId,cursor});
  });}
  async function sync(){
    if(running){again=true;return;}if(!session||closed){status('请先打开招聘浏览器并启动招聘助手，已同步记录仍保留。');return;}running=true;const mode=modeEpoch;
    try{
      for(let restart=0;restart<2;restart++){
        const scope=session,rows=[];let cursor=0,snapshot='',account='',total=-1,changed=false;
        do{
          let value;for(let attempt=0;;attempt++){try{value=await request(cursor);break;}catch(error){if(error.message!=='busy'||attempt>=3)throw error;await new Promise(resolve=>setTimeout(resolve,300));}}
          if(mode!==modeEpoch)return;
          if(scope!==session)throw Error('浏览器会话已变化，未覆盖原记录');
          if(value?.nativeJobCatalog!==true||!/^[a-f0-9]{64}$/.test(value.ownerKey||'')||!value.page||value.page.version!==1)throw Error('岗位目录归属无效');
          const page=value.page;if(page.cursor!==cursor||!Array.isArray(page.jobs)||page.jobs.length>50||!Number.isInteger(page.total)||page.total<0||page.total>20000)throw Error('岗位目录分页无效');
          if(!/^[a-f0-9]{1,8}_[a-f0-9]{1,8}$/.test(page.revision||''))throw Error('岗位目录版本无效');
          if(!snapshot){snapshot=page.revision;account=value.ownerKey;total=page.total;}else if(snapshot!==page.revision||account!==value.ownerKey||total!==page.total){changed=true;break;}
          rows.push(...page.jobs);if(rows.length>20000)throw Error('岗位目录超过上限');
          if(cursor+page.jobs.length>total||page.next===null&&cursor+page.jobs.length!==total||page.next!==null&&(!Number.isInteger(page.next)||page.next<=cursor||page.next>=total||page.next!==cursor+page.jobs.length))throw Error('岗位目录游标无效');cursor=page.next;
        }while(cursor!==null);
        if(changed)continue;
        if(owner!==account||revision!==snapshot){const workspace=commonCatalogWorkspace(rows);accept(workspace);owner=account;revision=snapshot;status('已从内嵌插件同步 '+workspace.jobs.length+' 个岗位 · 仅本机 · '+new Date().toLocaleTimeString());}
        return;
      }
      status('岗位正在变化，保留上次记录；稍后可手动同步。');
    }catch(error){if(mode===modeEpoch)status(error.message==='not_ready'?'请先在浏览器页打开网站并启动招聘助手，已同步记录仍保留。':error.message==='busy'?'插件正在处理任务，已同步记录仍保留。':error.message);}
    finally{running=false;if(again){again=false;queue();}}
  }
  bridge.addEventListener('message',event=>{
    const data=event.data;if(data?.type!=='nebula-browser-result')return;
    const entry=pending.get(data.requestId);if(entry){clearTimeout(entry.timeout);pending.delete(data.requestId);if(entry.scope!==data.browserSessionId){entry.reject(Error('浏览器会话已变化'));return;}if(data.ok)entry.resolve(data.value);else entry.reject(Error(data.state));return;}
    if(data.state==='closed'&&data.browserSessionId===session){session='';rejectPending();return;}
    if(data.state==='ready'&&typeof data.browserSessionId==='string'&&data.browserSessionId){if(session&&session!==data.browserSessionId)rejectPending();session=data.browserSessionId;queue();}
    else if(session===data.browserSessionId&&['plugin_data_changed','application_finished'].includes(data.state))queue();
  });
  addEventListener('pagehide',()=>{closed=true;clearTimeout(timer);for(const entry of pending.values()){clearTimeout(entry.timeout);entry.reject(Error('页面已关闭'));}pending.clear();},{once:true});
  return {sync(){if(!automatic)revision='';automatic=true;return sync();},manual(){modeEpoch++;automatic=false;clearTimeout(timer);}};
}
