// 在受信任的后台标签页中运行。页面必须明确实现消息协议。
export function handOff(expected, jobId, prompt) {
  if (location.href !== expected || !document.querySelector('meta[name="nebula-ai-relay"][content="v1"]')) return false;
  const channel = new MessageChannel();
  const forward = (type, text = '') => chrome.runtime.sendMessage({channel:'nebula-provider-v1', jobId, type, text}).catch(() => {});
  const timer = setTimeout(() => { channel.port1.close(); forward('error'); }, 120000);
  channel.port1.onmessage = ({data}) => {
    if (!['text', 'done', 'error'].includes(data?.type)) return;
    const text = typeof data.text === 'string' ? data.text : '';
    if (text.length > 65536) data = {type:'error'};
    else if (data.type !== 'error') forward(data.type, text);
    if (data.type === 'error') forward('error');
    if (data.type !== 'text') { clearTimeout(timer); channel.port1.close(); }
  };
  window.postMessage({type:'nebula:ai:run:v1', prompt}, location.origin, [channel.port2]);
  return true;
}
