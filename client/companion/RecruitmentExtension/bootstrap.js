/* Runs in the extension's isolated world. No credentials, native bridge or remote code. */
(async () => {
  'use strict';
  const marker=document.createElement('div');marker.id='nebula-recruitment-state';marker.setAttribute('role','status');
  const status=text=>{marker.textContent=text;marker.dataset.version='3.24.0';marker.dataset.mode='read-only';};
  status('NEBULA 内置招聘助手：正在初始化本机存储…');marker.dataset.stage='storage';document.body.append(marker);
  marker.dataset.diagnostic=!globalThis.chrome?'no-chrome':!chrome.runtime?'no-runtime':!chrome.storage?'no-storage':!chrome.storage.local?'no-local':typeof chrome.storage.local.get!=='function'?'no-getter':'none';
  try{
  const STORE='cpp-helper-v1', MAX=2*1024*1024, listeners=new Map();let sequence=0,tail=Promise.resolve();
  const clone=value=>value===undefined?undefined:structuredClone(value);
  const storage=(method,value)=>new Promise((resolve,reject)=>{
    try{
      const result=chrome.storage.local[method](value,data=>{if(chrome.runtime.lastError){marker.dataset.diagnostic='storage-rejected';marker.dataset.detail=String(chrome.runtime.lastError.message||'Storage request rejected').replace(/[A-Za-z]:[\\/][^\n]+/g,'<path>').replace(/https?:\/\/[^\s]+/g,'<url>').slice(0,180);reject(new Error('Local extension storage unavailable'));}else resolve(data||{});});
      if(result?.then)result.then(resolve,reject);
    }catch(error){if(marker.dataset.diagnostic==='none')marker.dataset.diagnostic='storage-threw';reject(error);}
  });
  let cache=await storage('get',STORE);marker.dataset.stage='compatibility';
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
  const beforeAction=()=>{status('外部沟通、发送简历和修改账号设置须先在 NEBULA 预览确认；当前迁移阶段尚未开放执行。');throw new Error(marker.textContent);};
  const nativeHooks=Object.seal({publishPreview:()=>{},runPreview:async()=>{},nativePrepare:()=>({ready:false,state:'not_ready',note:'插件尚未就绪'}),nativeExecute:async()=>({state:'blocked',clicked:false,note:'插件尚未就绪'}),nativeCancel:()=>({cancelled:false})});
  Object.defineProperty(globalThis,'NebulaManagedRecruitment',{value:Object.freeze({beforeAction,flush,mode:'confirmed-only',nativeIdentify:()=>({extensionWorld:true,version:'3.24.0',mode:'confirmed-only'}),nativeDispatch:(method,args)=>{if(!['prepare','execute','cancel'].includes(method))throw Error('Unknown native recruitment method');return nativeHooks[{prepare:'nativePrepare',execute:'nativeExecute',cancel:'nativeCancel'}[method]](args);},hooks:nativeHooks}),writable:false,configurable:false});
    marker.dataset.stage='legacy';
    await import(chrome.runtime.getURL('legacy.js'));
    marker.dataset.ready='true';marker.dataset.stage='ready';status('NEBULA 招聘助手已加载：可采集和筛选；外部发送与附件操作尚未开放。');
  }catch{marker.dataset.ready='false';status('招聘助手加载失败，请核对客户端安装文件；未执行任何外部动作。');}
})();
