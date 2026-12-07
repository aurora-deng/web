import {loadToolCatalog,toolHref} from './ToolCatalog.js?v=19378cc96c58ecd8';

/** This chooser only opens a detail. It cannot grant permissions or invoke a tool. */
export async function toolPicker(host,{signal,onChoose,allowWrite=true}={}){
  host.textContent='正在读取工具目录…';
  const catalog=await loadToolCatalog({signal});
  if(signal?.aborted)return;
  host.replaceChildren();
  for(const item of catalog.items){
    const control=document.createElement(onChoose?'button':'a');
    control.textContent=item.label+(item.available?'':' · 需配置');
    if(onChoose){control.type='button';control.disabled=!allowWrite&&item.effect!=='read';if(control.disabled){control.textContent+=' · 只读模式不可执行';control.title='切换为逐次确认后可以创建写入草稿，执行仍需确认。';}control.onclick=()=>onChoose(item,catalog);}
    else control.href=toolHref(item.key);
    host.append(control);
  }
  if(!catalog.items.length){const empty=document.createElement('p');empty.textContent='当前没有可读取的已登记工具，请核对登录、桌面客户端或服务端权限。';host.append(empty);}
  for(const message of catalog.errors){const note=document.createElement('p');note.textContent=message;host.append(note);}
  return catalog;
}

export function openToolDialog(spec,catalog,{onResult}={}){
  const dialog=document.createElement('dialog');dialog.className='ds-dialog mcp-assistant-dialog';
  const close=document.createElement('button');close.type='button';close.className='ds-button';close.textContent='返回对话';close.onclick=()=>dialog.close();
  const host=document.createElement('div');host.textContent='正在读取工具详情…';dialog.append(close,host);
  const life=new AbortController();
  dialog.addEventListener('close',()=>{life.abort();dialog.remove();},{once:true});
  window.addEventListener('nebula:user',()=>dialog.close(),{signal:life.signal});
  window.addEventListener('pagehide',()=>dialog.close(),{signal:life.signal,once:true});
  document.body.append(dialog);dialog.showModal();
  import('./ToolDetail.js?v=19378cc96c58ecd8').then(({mountToolDetail})=>{
    if(!life.signal.aborted)return mountToolDetail(host,spec,{catalog,signal:life.signal,onResult});
  }).catch(error=>{if(!life.signal.aborted)host.textContent=error.message;});
  return dialog;
}
