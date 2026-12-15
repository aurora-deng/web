/* Untrusted code runs only in a short-lived worker of an opaque sandbox frame. */
export function validateInterestView(value){
  const string=(value,n)=>typeof value==='string'&&Array.from(value).length<=n;
  if(!value||Object.getPrototypeOf(value)!==Object.prototype||JSON.stringify(value).length>32768||Object.keys(value).some(key=>!['title','body','cards','fields','actions'].includes(key))||!string(value.title,120)||!string(value.body??'',4000))throw Error('插件返回了无效界面');
  const cards=value.cards??[],fields=value.fields??[],actions=value.actions??[];
  if(!Array.isArray(cards)||cards.length>50||cards.some(row=>!row||!string(row.title,160)||!string(row.body??'',2000)))throw Error('插件卡片无效或超过上限');
  const ids=new Set();if(!Array.isArray(fields)||fields.length>12||fields.some(row=>!row||!/^[a-z][a-z0-9_]{0,31}$/.test(row.id)||ids.has(row.id)||!ids.add(row.id)||!string(row.label,80)||!['text','textarea','number','checkbox'].includes(row.type)||row.value!==undefined&&typeof row.value!=='boolean'&&!string(String(row.value),8000)))throw Error('插件表单无效');
  ids.clear();if(!Array.isArray(actions)||actions.length>8||actions.some(row=>!row||!/^[a-z][a-z0-9_]{0,31}$/.test(row.id)||ids.has(row.id)||!ids.add(row.id)||!string(row.label,80)))throw Error('插件按钮无效');
  return {title:value.title,body:value.body||'',cards:cards.map(row=>({title:row.title,body:row.body||''})),fields:fields.map(row=>({id:row.id,label:row.label,type:row.type,value:row.value??''})),actions:actions.map(row=>({id:row.id,label:row.label}))};
}
function capsule(){
  let worker=null,timer=null,token='',run='';
  const send=(kind,value)=>parent.postMessage({type:'nebula-interest-capsule',token,run,kind,value},'*');
  onmessage=event=>{
    const p=event.data;if(event.source!==parent||!p||p.type!=='nebula-interest-run'||typeof p.token!=='string')return;
    if(p.command==='storage-result'){if(p.token===token&&p.run===run)worker?.postMessage(p);return;}
    if(worker)worker.terminate();clearTimeout(timer);token=p.token;run=p.run;
    if(p.command==='stop')return;
    const prefix=`'use strict';
      for(const name of ['Worker','SharedWorker','importScripts'])Object.defineProperty(self,name,{value:undefined,writable:false,configurable:false});
      const pending=new Map();let sequence=0;
      const send=postMessage.bind(self);
      onmessage=e=>{const p=e.data;if(p?.command==='storage-result'){const entry=pending.get(p.value?.id);if(entry){pending.delete(p.value.id);p.value.ok?entry.resolve():entry.reject(Error('插件保存失败'));}}};
      const nebula=Object.freeze({config:${JSON.stringify(p.config)},data:${JSON.stringify(p.data)},action:${JSON.stringify(p.action)},render:view=>send({kind:'render',value:view}),save:value=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});send({kind:'save',value:{id,data:value}});})});
      (async()=>{\n`;
    try{
      const url=URL.createObjectURL(new Blob([prefix,p.code,"\n})().then(()=>postMessage({kind:'done'}),()=>postMessage({kind:'error'}));"],{type:'text/javascript'}));
      worker=new Worker(url);URL.revokeObjectURL(url);let rendered=false,count=0,done=false;
      worker.onmessage=event=>{const p=event.data;if(++count>40){worker.terminate();send('error','插件消息过多，已停止');return;}if(p?.kind==='render'){rendered=true;send('render',p.value);}else if(p?.kind==='save')send('save',p.value);else if(p?.kind==='done'){done=true;send('done',null);}else if(p?.kind==='error')send('error','插件执行失败，请检查代码');};
      worker.onerror=()=>send('error','插件代码无法运行，请检查语法');
      // Mandatory lifetime cap remains even if malicious code forges "done".
      timer=setTimeout(()=>{worker?.terminate();worker=null;if(!rendered||!done)send('timeout','插件超过2秒执行期限，已停止；可以修改代码后重试');},2000);
    }catch{send('error','当前浏览器无法创建隔离插件运行环境');}
  };
}
export function createInterestRuntime({row,registry,onView,onError,onSettled=()=>{}}){
  const frame=document.createElement('iframe'),token=crypto.randomUUID().replaceAll('-',''),nonce=crypto.randomUUID().replaceAll('-','');let run='',disposed=false,rendered=false,dataVersion=0,watchdog;
  frame.hidden=true;frame.setAttribute('sandbox','allow-scripts');frame.setAttribute('title','兴趣插件隔离环境');frame.referrerPolicy='no-referrer';
  frame.srcdoc=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"><script nonce="${nonce}">(${capsule.toString()})()<\/script>`;
  let ready;const loaded=new Promise(resolve=>{ready=resolve;});frame.onload=()=>ready();
  document.body.append(frame);
  const message=async event=>{
    const p=event.data;if(disposed||event.source!==frame.contentWindow||event.origin!=='null'||p?.type!=='nebula-interest-capsule'||p.token!==token||p.run!==run)return;
    if(p.kind==='render')try{onView(validateInterestView(p.value));rendered=true;}catch(error){onError(error.message);}
    else if(p.kind==='save'){
      let ok=false;try{if(!p.value||!Number.isInteger(p.value.id)||p.value.id<1||p.value.id>40)throw Error('保存标识无效');dataVersion=await registry.write(row.manifest.id,row.revision,p.value.data,dataVersion);ok=true;}catch{onError('插件数据未能保存，可能已在其他窗口变更；原记录已保留');}
      if(!disposed&&p.run===run)frame.contentWindow.postMessage({type:'nebula-interest-run',command:'storage-result',token,run,value:{id:p.value?.id,ok}},'*');
    }else if(p.kind==='error'||p.kind==='timeout'){clearTimeout(watchdog);onError(typeof p.value==='string'?p.value:'插件执行失败');}
    else if(p.kind==='done'){clearTimeout(watchdog);onSettled(rendered);}
  };
  addEventListener('message',message);
  return {async run(action={id:'open',values:{}}){await loaded;if(disposed)return;run=crypto.randomUUID();rendered=false;const latest=registry.read().plugins.find(item=>item.manifest.id===row.manifest.id);if(!latest?.enabled||latest.revision!==row.revision){onError('插件已停用或更新，请重新打开');return;}dataVersion=latest.dataVersion??0;clearTimeout(watchdog);watchdog=setTimeout(()=>{if(!disposed)onError('插件启动未响应，请检查代码或重新打开。');},3500);
    frame.contentWindow.postMessage({type:'nebula-interest-run',command:'run',token,run,code:row.manifest.code,config:row.manifest.config,data:row.manifest.permissions.includes('local-storage')?latest.data:{},action},'*');},
    dispose(){disposed=true;clearTimeout(watchdog);removeEventListener('message',message);frame.remove();}
  };
}
