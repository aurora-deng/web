export function messageActions(item,{body,senderName,conversationId,compose,chooseForward}) {
  const box=document.createElement('details');
  box.className='message-actions';
  const summary=document.createElement('summary');
  summary.textContent='操作';
  const entry=(label,action)=>{
    const button=document.createElement('button');
    button.type='button';
    button.textContent=label;
    button.className='ds-button';
    button.onclick=()=>{
      box.open=false;
      action();
    };
    return button;
  };
  const author=senderName.trim().replace(/\s+/g,' ').slice(0,64);
  const excerpt=body.slice(0,4000).split('\n').map(line=>'> '+line).join('\n');
  box.append(summary,
    entry('引用文字',()=>compose(conversationId,'引用 ' + author + '\n' + excerpt)),
    entry('转发文字',()=>chooseForward('转发自 ' + author + '\n' + excerpt)));
  let timer,start;
  const cancel=()=>{
    clearTimeout(timer);
    start=undefined;
  };
  item.addEventListener('pointerdown',event=>{
    if(event.pointerType!=='touch' || event.target.closest('button,a,audio,summary'))return;
    start={x:event.clientX,y:event.clientY};
    timer=setTimeout(()=>{if(item.isConnected)box.open=true;},500);
  });
  item.addEventListener('pointermove',event=>{
    if(start && Math.hypot(event.clientX-start.x,event.clientY-start.y)>10)cancel();
  });
  for(const name of ['pointerup','pointercancel','pointerleave'])item.addEventListener(name,cancel);
  return box;
}

export function composeForward(conversations,title,compose,signal,excerpt) {
  const dialog=document.createElement('dialog');
  dialog.className='ds-dialog chat-forward';
  dialog.innerHTML='<form><header><h2>转发文字</h2></header><label>目标会话<select required aria-label="目标会话"></select></label><p></p><footer><button type="button" class="ds-button">取消</button><button type="submit" class="ds-button">写入草稿</button></footer></form>';
  const list=dialog.querySelector('select');
  const preview=dialog.querySelector('p');
  preview.textContent=excerpt;
  list.append(new Option('请选择会话',''),...conversations.map(entry=>new Option(title(entry),String(entry.id))));
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    if(signal.aborted || !list.value)return;
    const target=list.value;
    dialog.close();
    compose(target,excerpt);
  };
  const close=()=>dialog.close();
  signal.addEventListener('abort',close,{once:true});
  dialog.addEventListener('close',()=>{
    signal.removeEventListener('abort',close);
    dialog.remove();
  },{once:true});
  if(signal.aborted)return;
  document.body.append(dialog);
  dialog.showModal();
}
