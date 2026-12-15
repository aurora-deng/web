/* Runs in the extension's isolated world. No credentials, native bridge or remote code. */
(async () => {
  'use strict';
  const marker=document.createElement('div');marker.id='nebula-recruitment-state';marker.setAttribute('role','status');
  const status=text=>{marker.textContent=text;marker.dataset.version='3.28.1';marker.dataset.mode='original-pipeline';};
  status('NEBULA 内置招聘助手：正在初始化本机存储…');marker.dataset.stage='storage';document.body.append(marker);
  marker.dataset.diagnostic=!globalThis.chrome?'no-chrome':!chrome.runtime?'no-runtime':!chrome.storage?'no-storage':!chrome.storage.local?'no-local':typeof chrome.storage.local.get!=='function'?'no-getter':'none';
  try{
  const STORE='cpp-helper-v1', GRANT='nebula-automation-grant-v1', MAX=2*1024*1024, listeners=new Map();let sequence=0,tail=Promise.resolve(),browserSession='',automationEpoch='',previewPermit='',automationPermit='',grant=null,nativeReservation=false;
  const clone=value=>value===undefined?undefined:structuredClone(value);
  const commandError=error=>{
    const message=String(error?.message||'');
    if(/附件.*(文件名|关键词)/.test(message))return 'resume_missing';
    if(/没有符合条件/.test(message))return 'no_eligible_jobs';
    if(/最低综合分/.test(message))return 'minimum_invalid';
    if(/API Key|独立接口密钥/.test(message))return 'ai_key_unavailable';
    if(/模型名称/.test(message))return 'ai_model_missing';
    if(/巡检提示词/.test(message))return 'patrol_keywords_missing';
    if(/安全验证|验证窗口|登录要求|平台限制/.test(message))return 'site_verification';
    if(/互斥能力/.test(message))return 'locks_unavailable';
    if(/暂停|已有任务/.test(message))return 'task_paused';
    if(/保存|存储/.test(message))return 'storage_failed';
    if(/尚未就绪|尚未绑定/.test(message))return 'not_ready';
    return 'start_failed';
  };
  const storage=(method,value)=>new Promise((resolve,reject)=>{
    try{
      const result=chrome.storage.local[method](value,data=>{if(chrome.runtime.lastError){marker.dataset.diagnostic='storage-rejected';marker.dataset.detail=String(chrome.runtime.lastError.message||'Storage request rejected').replace(/[A-Za-z]:[\\/][^\n]+/g,'<path>').replace(/https?:\/\/[^\s]+/g,'<url>').slice(0,180);reject(new Error('Local extension storage unavailable'));}else resolve(data||{});});
      if(result?.then)result.then(resolve,reject);
    }catch(error){if(marker.dataset.diagnostic==='none')marker.dataset.diagnostic='storage-threw';reject(error);}
  });
  let cache=await storage('get',STORE);grant=(await storage('get',GRANT))[GRANT]||null;marker.dataset.stage='compatibility';
  const notify=(key,oldValue,newValue,remote)=>{for(const entry of listeners.values())if(entry.key===key)try{entry.callback(key,clone(oldValue),clone(newValue),remote);}catch{}};
  const read=(key,fallback)=>key===STORE&&Object.hasOwn(cache,key)?clone(cache[key]):clone(fallback);
  const flush=()=>tail;
  globalThis.GM_getValue=read;
  globalThis.GM_setValue=(key,value)=>{
    if(key!==STORE)throw new Error('内置插件不保存独立接口密钥，请使用 NEBULA 的模型配置。');
    const encoded=JSON.stringify(value);if(!encoded||new TextEncoder().encode(encoded).byteLength>MAX)throw new Error('插件记录超过本机保存上限，原记录已保留。');
    const next=JSON.parse(encoded),old=read(key);cache[key]=next;notify(key,old,next,false);
    const pending=tail.catch(()=>{}).then(()=>storage('set',{[key]:next}));tail=pending.catch(async()=>{cache=await storage('get',STORE);throw new Error('插件记录未保存，请暂停并重试。');});
    // The enclosing shared lock awaits flush even for legacy synchronous callers.
    tail.catch(()=>{});return pending;
  };
  globalThis.GM_addValueChangeListener=(key,callback)=>{const id=++sequence;listeners.set(id,{key,callback});return id;};
  globalThis.GM_removeValueChangeListener=id=>listeners.delete(id);
  globalThis.GM_notification=options=>status(String(options?.text||'').slice(0,600));
  globalThis.GM_xmlhttpRequest=options=>{queueMicrotask(()=>options.onerror?.({error:'请使用 NEBULA 已配置的模型与数据授权；插件直接外发尚未开放。'}));return {abort(){}};};
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&Object.hasOwn(changes,GRANT))grant=clone(changes[GRANT].newValue)||null;
    if(area!=='local'||!Object.hasOwn(changes,STORE))return;const change=changes[STORE];
    if(JSON.stringify(cache[STORE])===JSON.stringify(change.newValue))return;
    const old=cache[STORE];if(change.newValue===undefined)delete cache[STORE];else cache[STORE]=clone(change.newValue);
    notify(STORE,old,change.newValue,true);
  });
  if(navigator.locks?.request){
    const request=navigator.locks.request.bind(navigator.locks);
    navigator.locks.request=(name,options,callback)=>{
      const work=typeof options==='function'?options:callback;
      const wrapped=async lock=>{
        if(name==='cpp-helper-data')cache=await storage('get',STORE);
        const result=await work(lock);if(name==='cpp-helper-data')await flush();return result;
      };
      return typeof options==='function'?request(name,wrapped):request(name,options,wrapped);
    };
  }
  const validGrant=()=>!!browserSession&&!!automationEpoch&&grant?.session===browserSession&&grant?.epoch===automationEpoch&&(!grant.expires||grant.expires>Date.now());
  const automationAllowed=()=>validGrant()&&grant.kind==='automation'&&cache[STORE]?.pauseState?.active!==true;
  const revokeAutomation=async()=>{grant=null;await storage('remove',GRANT);};
  const arm=async kind=>{if(nativeReservation)throw Error('单条确认操作尚未结束，请先完成或取消。');if(!browserSession||!automationEpoch)throw Error('插件尚未绑定当前浏览器，请等待就绪后重新点击。');grant={session:browserSession,epoch:automationEpoch,kind,startedAt:Date.now(),...(kind==='automation'?{}:{expires:Date.now()+30000})};try{await storage('set',{[GRANT]:grant});}catch(error){grant=null;throw error;}};
  const beforeAction=action=>{
    const actions=['send_message','send_resume','account_setting','contact','site_confirmation','legacy_automation'];
    const manual=validGrant()&&(grant.kind==='message'&&['send_message','site_confirmation'].includes(action)||grant.kind==='resume'&&['send_resume','site_confirmation'].includes(action)||grant.kind==='settings'&&['account_setting','legacy_automation','site_confirmation'].includes(action));
    if(!nativeReservation&&cache[STORE]?.pauseState?.active!==true&&actions.includes(action)&&(automationAllowed()||manual))return;
    status('请点击原插件的一键启动或相应发送操作；打开网页不会自动开始任务。');throw new Error(marker.textContent);
  };
  const nativeHooks=Object.seal({publishPreview:()=>{},runPreview:async()=>{},runAutomation:async()=>{throw Error('原插件一键启动尚未就绪，请等待面板加载。');},panelPolicy:()=>'',greetingPlan:()=>({ready:false,note:'插件尚未就绪'}),greetingSettings:()=>({enabled:false,note:'插件尚未就绪'}),nativePrepare:()=>({ready:false,state:'not_ready',note:'插件尚未就绪'}),nativeExecute:async()=>({state:'blocked',clicked:false,note:'插件尚未就绪'}),nativeCancel:()=>({cancelled:false})});
  const runPanelAction=async(label,event,callback)=>{
    const policy=nativeHooks.panelPolicy(label);if(!policy)return callback();
    if(!(event instanceof Event)||!event.isTrusted||event.type!=='click')return;
    if(policy==='pause'){await revokeAutomation();return callback();}
    const previous=grant;if(!automationAllowed()||policy==='automation')await arm(policy);
    try{return await callback();}catch(error){grant=previous;await (previous?storage('set',{[GRANT]:previous}):storage('remove',GRANT)).catch(()=>{});throw error;}
  };
  Object.defineProperty(globalThis,'NebulaManagedRecruitment',{value:Object.freeze({beforeAction,flush,mode:'original-pipeline',automationAllowed,revokeAutomation,runPanelAction,executionMode:()=>validGrant()?grant.kind:'preview',browserSession:()=>browserSession,runnerAllowed:runner=>!!browserSession&&runner?.nebulaBrowserSession===browserSession&&(runner.nebulaExecutionMode==='preview'&&['search','review'].includes(runner.mode)||runner.nebulaExecutionMode==='automation'&&automationAllowed()||runner.nebulaExecutionMode==='settings'&&validGrant()&&grant.kind==='settings'&&runner.mode==='greeting'),consumeAutomationPermit:mode=>{if(automationPermit!==mode)return false;automationPermit='';return true;},consumePreviewPermit:mode=>{if(previewPermit!==mode)return false;previewPermit='';return true;},nativeIdentify:()=>({extensionWorld:true,version:'3.28.1',mode:'original-pipeline'}),nativeDispatch:(method,args)=>{
    if(method==='identify')return globalThis.NebulaManagedRecruitment.nativeIdentify();
    if(method==='bind'){
      if(!args||Object.keys(args).length!==2||!/^[a-f0-9]{64}$/.test(args.id||'')||!/^[a-f0-9]{64}$/.test(args.epoch||''))throw Error('Invalid browser binding');
      if(marker.dataset.ready!=='true')return {bound:false};
      browserSession=args.id;automationEpoch=args.epoch;return {bound:true};
    }
    if(method==='automation'){
      if(!browserSession||!args||Object.keys(args).length!==1||!['start','filtered','watch','pause','validate'].includes(args.mode))throw Error('Invalid automation command');
      return (async()=>{const previous=grant;if(args.mode==='pause')await revokeAutomation();else if(args.mode!=='validate')await arm('automation');automationPermit=args.mode;try{await nativeHooks.runAutomation(args.mode);return args.mode==='validate'?{requested:false,check:'ready'}:{requested:true};}catch(error){if(!['pause','validate'].includes(args.mode)){grant=previous;await (previous?storage('set',{[GRANT]:previous}):storage('remove',GRANT)).catch(()=>{});}return args.mode==='validate'?{requested:false,check:commandError(error)}:{requested:false,error:commandError(error)};}finally{automationPermit='';}})();
    }
    if(method==='preview'){
      if(!browserSession||!args||Object.keys(args).length!==1||!['search','preview','messages','pause'].includes(args.mode))throw Error('Invalid preview command');
      previewPermit=args.mode;return (async()=>{try{await nativeHooks.runPreview(args.mode);return {requested:true};}finally{previewPermit='';}})();
    }
    if(!browserSession||!['greetingPlan','greetingSettings','prepare','execute','cancel'].includes(method))throw Error('Unknown native recruitment method');
    if(['greetingPlan','prepare'].includes(method)&&automationAllowed()&&cache[STORE]?.runner?.nebulaExecutionMode==='automation')return {ready:false,state:'busy',note:'原插件一键任务正在运行，请先暂停后再进行单条确认。'};
    if(method==='prepare')return Promise.resolve(nativeHooks.nativePrepare(args)).then(value=>{nativeReservation=value?.ready===true;return value;});
    if(method==='execute')return Promise.resolve(nativeHooks.nativeExecute(args)).finally(()=>{nativeReservation=false;});
    if(method==='cancel'){nativeReservation=false;return nativeHooks.nativeCancel(args);}
    return nativeHooks[method](args);
  },runFromPanel:(mode,event)=>{
    if(!(event instanceof Event)||!event.isTrusted||event.type!=='click'||!['search','preview','messages','pause','greeting'].includes(mode))return;
    if(mode==='greeting'){nativeHooks.publishPreview();status('请在 NEBULA 的“合格岗位打招呼”中核对并确认本批；未确认不会发送。');return chrome.storage.local.set({'nebula-greeting-review-v1':crypto.randomUUID()});}
    if(mode==='search'&&!browserSession){status('正在准备插件，请稍后点击；不会自动刷新或开始任务。');return;}
    previewPermit=mode;return nativeHooks.runPreview(mode);
  },hooks:nativeHooks}),writable:false,configurable:false});
  // Only another page belonging to this installed extension can write these
  // storage messages. The website has no bridge or access to extension storage.
  const requestKey='nebula-native-request-v1',responseKey='nebula-native-response-v1',cancelKey='nebula-native-cancel-v1',documentId=crypto.randomUUID();
  let documentActive=true,nativeBusy=false;
  const nativeRequest=async(changes,area)=>{
    const request=changes[cancelKey]?.newValue||changes[requestKey]?.newValue;
    if(area!=='local'||!documentActive||!request||nativeBusy&&request.method!=='cancel'||request.href!==location.href||!Number.isFinite(request.expires)||request.expires<Date.now()||request.expires>Date.now()+20000||typeof request.owner!=='string'||typeof request.id!=='string')return;
    if(request.method!=='bind'&&request.documentId!==documentId)return;
    if(!['bind','preview','automation','identify','greetingPlan','greetingSettings','prepare','execute','cancel'].includes(request.method)||JSON.stringify(request).length>40000)return;
    if(request.method!=='cancel')nativeBusy=true;
    try{
      const value=await globalThis.NebulaManagedRecruitment.nativeDispatch(request.method,request.args);
      if(request.method!=='cancel'&&documentActive&&request.expires>=Date.now())await chrome.storage.local.set({[responseKey]:{id:request.id,owner:request.owner,documentId,expires:request.expires,ok:true,value}});
    }catch{
      if(request.method!=='cancel'&&documentActive)await chrome.storage.local.set({[responseKey]:{id:request.id,owner:request.owner,documentId,expires:request.expires,ok:false}}).catch(()=>{});
    }finally{if(request.method!=='cancel')nativeBusy=false;}
  };
  chrome.storage.onChanged.addListener(nativeRequest);
  window.addEventListener('pagehide',()=>{documentActive=false;browserSession='';automationEpoch='';previewPermit='';automationPermit='';chrome.storage.onChanged.removeListener(nativeRequest);});
  window.addEventListener('pageshow',event=>{if(event.persisted&&!documentActive){documentActive=true;browserSession='';chrome.storage.onChanged.addListener(nativeRequest);}});
    marker.dataset.stage='legacy';
    await import(chrome.runtime.getURL('legacy.js'));
    marker.dataset.ready='true';marker.dataset.stage='ready';status('NEBULA 招聘助手已加载：原一键启动包含搜索、筛选、沟通、附件与回复巡检；按原设置执行。');
  }catch{marker.dataset.ready='false';status('招聘助手加载失败，请核对客户端安装文件；未执行任何外部动作。');}
})();
