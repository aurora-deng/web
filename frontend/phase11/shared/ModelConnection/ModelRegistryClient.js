import {accountsApi} from '../../accounts/AccountsApi/AccountsApi.js?v=d34fac66049c1e2b';

export function readModelRegistry(api, signal) {
  return api.request(accountsApi.getMeModelRegistry({}), {signal});
}

export function saveModelConnection(api, entry, signal) {
  return api.request(accountsApi.postMeModelRegistryConnections({}), {data:entry, signal});
}

export function setModelDefault(api, {accountId='0', connectionId=''}, signal) {
  return api.request(accountsApi.patchMeModelRegistryDefault({}), {data:{accountId, connectionId}, signal});
}

function openKeyStore() {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('nebula-model-keys',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('sealed-keys');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(new Error('无法打开此设备的模型凭据存储。'));
    request.onblocked=()=>reject(new Error('模型凭据存储被其他页面占用。'));
  });
}

async function keyRecord(reference, value) {
  const db=await openKeyStore();
  try {
    return await new Promise((resolve,reject)=>{
      const writing=value!==undefined;
      const tx=db.transaction('sealed-keys',writing ? 'readwrite' : 'readonly');
      const store=tx.objectStore('sealed-keys');
      const request=writing ? store.put(value,reference) : store.get(reference);
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(new Error('模型凭据未能保存在当前设备。'));
    });
  } finally { db.close(); }
}

function binding(owner, entry) {
  return new TextEncoder().encode(JSON.stringify([String(owner),entry.id,entry.secretRef,entry.endpoint,entry.modelId]));
}

export async function sealModelKey(owner, entry, password) {
  if (!password || password.length>4096 || /[\r\n]/.test(password)) throw new Error('请输入有效的 API Key。');
  if (!crypto.subtle) throw new Error('请从安全的 NEBULA 页面保存模型凭据。');
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const bytes=new TextEncoder().encode(password);
  try {
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:binding(owner,entry)},key,bytes);
    await keyRecord(entry.secretRef,{key,iv,encrypted});
  } finally { bytes.fill(0); }
}

export async function modelConnectionValue(owner, entry) {
  let key='';
  if (entry.secretRef) {
    const value=await keyRecord(entry.secretRef);
    if (!value) throw new Error('这个模型的 Key 保存在另一台设备。请在模型管理中重新填写。');
    try {
      const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:value.iv,additionalData:binding(owner,entry)},value.key,value.encrypted);
      key=new TextDecoder().decode(bytes);
      new Uint8Array(bytes).fill(0);
    } catch { throw new Error('这个模型的 Key 与当前连接不匹配。请在模型管理中重新填写。'); }
  }
  return {provider:entry.source,endpoint:entry.endpoint,model:entry.modelId,key,configuredId:entry.id};
}
