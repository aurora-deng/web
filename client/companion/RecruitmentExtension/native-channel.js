/* Private extension page. Not web-accessible; only a fixed payload-free native change notification. */
(() => {
  'use strict';
  const inbox='nebula-native-request-v1',outbox='nebula-native-response-v1',cancelbox='nebula-native-cancel-v1',owner=crypto.randomUUID();
  let pending=null,documentId='';
  const clear=async id=>{
    const stored=await chrome.storage.local.get([inbox,outbox,cancelbox]);
    const keys=[inbox,outbox,cancelbox].filter(key=>stored[key]?.owner===owner&&(!id||stored[key]?.id===id));
    if(keys.length)await chrome.storage.local.remove(keys);
  };
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&changes['cpp-helper-v1']&&globalThis.NebulaJobCatalog?.observe(changes['cpp-helper-v1'].newValue))globalThis.chrome?.webview?.postMessage({type:'nebula-extension-catalog-changed'});
    if(area==='local'&&changes['nebula-greeting-review-v1'])globalThis.chrome?.webview?.postMessage({type:'nebula-extension-greeting-review'});
    const value=changes[outbox]?.newValue;
    if(area!=='local'||!pending||!value||value.owner!==owner||value.id!==pending.id||value.expires<Date.now())return;
    if(pending.method!=='bind'&&value.documentId!==documentId)return;
    if(pending.method==='bind'&&value.ok&&value.value?.bound===true&&typeof value.documentId==='string')documentId=value.documentId;
    pending.result={done:true,ok:value.ok===true,value:value.value};
  });
  Object.defineProperty(globalThis,'NebulaExtensionBridge',{value:Object.freeze({
    enqueue(packet){
      if(pending||!packet||!/^[A-Za-z0-9_]{1,80}$/.test(packet.id||'')||!['catalog','bind','preview','automation','identify','greetingPlan','greetingSettings','prepare','execute','cancel'].includes(packet.method)||typeof packet.href!=='string'||packet.href.length>4096||JSON.stringify(packet).length>32768)return false;
      if(packet.method==='catalog'){const request={...packet,expires:Date.now()+15000};pending=request;globalThis.NebulaJobCatalog.read(packet.args).then(value=>{if(pending===request)pending.result={done:true,ok:true,value};},()=>{if(pending===request)pending.result={done:true,ok:false};});return true;}
      if(packet.method!=='bind'&&!documentId)return false;
      const request={...packet,owner,documentId:packet.method==='bind'?'':documentId,expires:Date.now()+15000};pending=request;
      chrome.storage.local.set({[inbox]:request}).catch(()=>{if(pending===request)pending.result={done:true,ok:false};});return true;
    },
    take(id){
      if(!pending||pending.id!==id)return {done:true,ok:false};
      if(!pending.result&&pending.expires>=Date.now())return {done:false};
      const result=pending.result||{done:true,ok:false};pending=null;clear(id).catch(()=>{});return result;
    },
    cancel(packet){
      if(!documentId||!packet||packet.method!=='cancel'||typeof packet.id!=='string'||typeof packet.href!=='string'||JSON.stringify(packet).length>32768)return false;
      const request={...packet,owner,documentId,expires:Date.now()+15000};
      chrome.storage.local.set({[cancelbox]:request}).then(()=>clear(packet.id)).catch(()=>{});return true;
    },
    reset(){const id=pending?.id;pending=null;documentId='';clear(id).catch(()=>{});},
    close(){pending=null;documentId='';clear().catch(()=>{});}
  }),writable:false,configurable:false});
})();
