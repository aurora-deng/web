import {LocalAssistantApi} from '../../shared/LocalAssistantApi/LocalAssistantApi.js?v=43914d5e2e64ea2c';

export function mountStudyOcrBridge(frame,owner) {
  const life=new AbortController();
  const api=new LocalAssistantApi();
  let active;
  const ready=api.start().then(value=>value.studyOcr===true && api.account===String(owner)).catch(()=>false);
  function reply(data) {
    if(!life.signal.aborted) frame.contentWindow?.postMessage(data,location.origin);
  }
  window.addEventListener('message',async event=>{
    if(event.source!==frame.contentWindow || event.origin!==location.origin) return;
    const value=event.data;
    if(value?.type==='nebula-study-ocr-capability-request'){
      reply({type:'nebula-study-ocr-capability',available:await ready});
      return;
    }
    if(value?.type!=='nebula-study-ocr-request' || !/^[a-f0-9-]{36}$/.test(value.id || '') ||
       !(value.photo instanceof File) || value.photo.size<1 || value.photo.size>6*1024*1024 ||
       !['image/png','image/jpeg','image/webp'].includes(value.photo.type)) return;
    const {id,photo}=value;
    if(active) {
      reply({type:'nebula-study-ocr-result',id,error:'本机正在识别另一张图片。'});
      return;
    }
    active=id;
    try {
      if(!await ready) throw new Error('请从已登录 NEBULA 的 Windows 本机入口打开研途识字。');
      const result=await api.request('/study/ocr',{method:'POST',body:photo,
        headers:{'Content-Type':photo.type,'X-Nebula-Local-Action':'recognize-photo'},
        signal:AbortSignal.any([life.signal,AbortSignal.timeout(45000)])});
      if(typeof result?.text!=='string' || result.text.length>120000) throw new Error('本机识字返回的数据无效。');
      reply({type:'nebula-study-ocr-result',id,text:result.text});
    } catch(error) {
      reply({type:'nebula-study-ocr-result',id,error:error.name==='TimeoutError'?'识字超时，请重试。':String(error.message).slice(0,200)});
    } finally { active=undefined; }
  },{signal:life.signal});
  return ()=>life.abort();
}
