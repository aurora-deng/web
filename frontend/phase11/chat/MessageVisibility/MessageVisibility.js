/** Per-account, per-origin removal from this device's chat history.
 * Shared server records and the other participant's history are never changed.
 */
const valid=value=>/^[1-9]\d{0,19}$/.test(String(value||''));
const cache=new Map();
const key=(owner,conversation)=>`nebula:chat-visibility:1:${owner}:${conversation}`;
function read(owner,conversation) {
  if(!valid(owner)||!valid(conversation))return {through:'0',removed:[]};
  const name=key(owner,conversation);if(cache.has(name))return cache.get(name);
  let saved;try{saved=JSON.parse(localStorage.getItem(name));}catch{}
  const value={through:/^\d{1,20}$/.test(saved?.through)?saved.through:'0',removed:Array.isArray(saved?.removed)?saved.removed.filter(valid).slice(-20000):[]};
  cache.set(name,value);return value;
}
function save(owner,conversation,value) {
  if(!valid(owner)||!valid(conversation))throw new Error('当前会话无效');
  const name=key(owner,conversation);localStorage.setItem(name,JSON.stringify(value));cache.set(name,value);
  dispatchEvent(new CustomEvent('nebula:history-visibility',{detail:{owner:String(owner),conversation:String(conversation)}}));
}
export function messageIsVisible(owner,message) {
  if(!message.id)return true;
  const value=read(owner,message.conversationId);
  return !value.removed.includes(String(message.id))&&(!/^\d+$/.test(String(message.sequence))||BigInt(message.sequence)>BigInt(value.through));
}
export function removeOwnRecord(owner,message) {
  if(!valid(message.id))throw new Error('消息尚未保存，不能删除');
  const value=read(owner,message.conversationId);
  if(value.removed.length>=20000)throw new Error('单条删除标记已达上限，请使用清空当前会话记录');
  save(owner,message.conversationId,{...value,removed:[...new Set([...value.removed,String(message.id)])]});
}
export function clearOwnRecords(owner,conversation,through) {
  if(!/^\d{1,20}$/.test(String(through)))throw new Error('请等待会话同步完成后再清空');
  const value=read(owner,conversation);
  save(owner,conversation,{through:String(BigInt(through)>BigInt(value.through)?through:value.through),removed:[]});
}
addEventListener('storage',event=>{
  if(event.key?.startsWith('nebula:chat-visibility:1:')){cache.delete(event.key);dispatchEvent(new Event('nebula:history-visibility'));}
});
