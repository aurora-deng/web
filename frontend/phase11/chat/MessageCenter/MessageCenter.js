import { icon } from '../../shared/DesignSystem/Icon.js?v=e1e72cb8b0c27f60';
import {mountMessageSearchTabs} from './MessageSearchTabs.js?v=e1e72cb8b0c27f60';

/** Present the existing controllers as full work surfaces, preserving form state. */
export function mountMessageCenter(context) {
  const {$,elements,state,actions,runtime}=context;
  const searchTabs=mountMessageSearchTabs(context);
  const center=document.createElement('section');center.className='v5-message-center';center.hidden=true;
  elements.chatPanel.append(center);
  let current='',intent='contacts',switching=false,activeDialog=null;
  const items=[['show-conversations','recent','chat'],['show-friends','contacts','users'],['show-requests','requests','user'],['open-global-search','search','search'],['chat-thread-inbox','threads','cards'],['show-knowledge','knowledge','book']];
  for(const [id,kind,name] of items){
    const button=$('#'+id);if(!button)continue;
    if(!button.querySelector('svg'))button.insertAdjacentHTML('afterbegin','<span class="nav-glyph">'+icon(name)+'</span>');
    button.addEventListener('click',()=>{
      intent=kind;
      if(kind==='recent')close();
      if(kind==='threads'&&!state.capabilities?.messageThreadInbox){
        present(null,kind);const text=document.createElement('p');text.className='v5-note';text.textContent='当前服务尚未启用关注线程。启用后，这里会列出你实际关注的消息线程。';center.append(text);
      }
    },{capture:true,signal:runtime.lifecycle.signal});
  }
  const dialogs=[['friend-dialog','contacts'],['search-dialog','search'],['knowledge-dialog','knowledge'],['chat-thread-dialog','threads']];
  function mark(kind){for(const [id,value]of items){const button=$('#'+id);button?.classList.toggle('active',value===kind);if(button)button.setAttribute('aria-current',value===kind?'page':'false');}}
  function present(dialog,kind){
    activeDialog=dialog;
    switching=true;for(const [id]of dialogs){const other=$('#'+id);if(other!==dialog&&other.open)other.close();}
    switching=false;center.querySelectorAll(':scope > :not(dialog)').forEach(node=>node.remove());
    current=kind;center.hidden=false;center.dataset.view=kind;elements.chatPanel.classList.add('message-center-open');
    if(dialog){if(dialog.parentElement!==center)center.append(dialog);dialog.classList.add('v5-center-dialog');if(!dialog.open)dialog.show();}
    mark(kind);if(kind==='contacts')decorateContacts();
  }
  function close(){
    activeDialog=null;
    switching=true;for(const [id]of dialogs){const dialog=$('#'+id);if(dialog.open)dialog.close();}switching=false;
    current='';center.hidden=true;elements.chatPanel.classList.remove('message-center-open');mark('recent');
  }
  for(const [id,kind]of dialogs){
    const dialog=$('#'+id);dialog.dataset.uiLayer='inline';dialog.showModal=()=>present(dialog,id==='friend-dialog'&&intent==='requests'?'requests':kind);
    dialog.addEventListener('close',()=>{if(!switching&&dialog===activeDialog&&!dialog.open)close();},{signal:runtime.lifecycle.signal});
  }
  // Contact grouping is explicitly local; relationship and messaging permissions stay server-owned.
  const friends=$('#friend-list'),main=friends.closest('section');
  const layout=document.createElement('div');layout.className='v5-contact-layout';
  const groups=document.createElement('nav');groups.className='v5-contact-groups';groups.setAttribute('aria-label','联系人本机分组');
  const list=document.createElement('section');list.className='v5-contact-list';
  const filter=document.createElement('input');filter.type='search';filter.placeholder='搜索昵称、备注、标签';filter.setAttribute('aria-label',filter.placeholder);
  const detail=document.createElement('aside');detail.className='v5-contact-detail';
  main.append(layout);list.append(filter,friends);layout.append(groups,list,detail);
  let group='all',selected='';
  const metadata=()=>{try{const value=JSON.parse(localStorage.getItem('nebula:contact-groups:1:'+state.me?.id));return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}};
  function decorateContacts(){
    const meta=metadata(),q=filter.value.trim().toLocaleLowerCase();
    for(const row of friends.children){
      const id=row.dataset.userId,user=state.friends.find(user=>String(user.id)===id),data=meta[id]||{};
      const matches=!q||[user?.displayName,user?.username,user?.remark,data.tags].filter(Boolean).join(' ').toLocaleLowerCase().includes(q);
      row.hidden=Boolean(id)&&(!matches||(group==='star'?!data.star:group!=='all'&&data.group!==group));
      row.classList.toggle('v5-selected',id===selected);
    }
    if(!state.friends.some(user=>String(user.id)===selected))selected=String(state.friends[0]?.id||'');
    paintDetail();
  }
  for(const [id,title]of [['all','全部好友'],['star','特别关心'],['classmate','同学'],['study','研友'],['work','工作']]){
    const button=document.createElement('button');button.type='button';button.textContent=title;button.dataset.group=id;
    button.onclick=()=>{group=id;for(const other of groups.children)other.setAttribute('aria-pressed',String(other===button));decorateContacts();};button.setAttribute('aria-pressed',String(id==='all'));groups.append(button);
  }
  function paintDetail(){
    detail.replaceChildren();const user=state.friends.find(user=>String(user.id)===selected);
    if(!user){detail.textContent='选择联系人查看资料。小研始终在会话列表里。';return;}
    const meta=metadata(),saved=meta[selected]||{},name=document.createElement('h2'),presence=document.createElement('p');
    name.textContent=user.remark||user.displayName||user.username;presence.textContent=user.online?'● 在线':'○ 离线';detail.append(name,presence);
    const account=document.createElement('p');account.textContent='账号：'+user.username;detail.append(account);
    const profile=document.createElement('a');profile.href='/me?user='+encodeURIComponent(user.id);profile.textContent='访问 TA 的个人主页';detail.append(profile);
    const chat=document.createElement('button');chat.type='button';chat.className='primary-button';chat.textContent='发消息';chat.onclick=()=>actions.createDirectConversation(user.id).catch(error=>actions.toast(error.message));detail.append(chat);
    const controls=document.createElement('div');controls.className='v5-contact-management';
    const row=[...friends.children].find(row=>row.dataset.userId===selected);
    for(const original of row?.querySelectorAll('.contact-actions button')||[]){
      if(original.textContent==='私聊')continue;
      const button=document.createElement('button');button.type='button';button.textContent=original.textContent==='删除'?'删除好友':original.textContent;
      button.className=original.className;button.onclick=()=>original.click();controls.append(button);
    }
    detail.append(controls);
    const form=document.createElement('form');form.innerHTML='<label>本机分组<select name="group"><option value="">未分组</option><option value="classmate">同学</option><option value="study">研友</option><option value="work">工作</option></select></label><label>本机标签<input name="tags" maxlength="120" placeholder="用空格分隔"></label><label class="v5-contact-star"><input name="star" type="checkbox">特别关心</label><button type="submit">保存本机分组</button><p role="status"></p>';
    form.elements.group.value=saved.group||'';form.elements.tags.value=saved.tags||'';form.elements.star.checked=saved.star===true;
    form.onsubmit=event=>{event.preventDefault();try{const value=metadata();value[selected]={group:form.elements.group.value,tags:form.elements.tags.value,star:form.elements.star.checked};localStorage.setItem('nebula:contact-groups:1:'+state.me.id,JSON.stringify(value));decorateContacts();}catch{form.querySelector('[role=status]').textContent='本机存储不可用，未保存分组。';}};detail.append(form);
    const note=document.createElement('p');note.className='v5-note';note.textContent='分组与标签只保存在这台设备；好友关系、备注和免打扰由账号服务保存。';detail.append(note);
  }
  filter.oninput=decorateContacts;
  friends.addEventListener('click',event=>{const row=event.target.closest('li[data-user-id]');if(!row)return;selected=row.dataset.userId;decorateContacts();},{signal:runtime.lifecycle.signal});
  const observer=new MutationObserver(()=>{if(current==='contacts')decorateContacts();});observer.observe(friends,{childList:true});
  const searchNote=document.createElement('p');searchNote.className='v5-note v5-search-range';searchNote.textContent='ⓘ 服务器搜索只展示近 90 天；未同步消息不假装有结果。附件正文请在知识库或学习资料中检索。';$('#search-dialog .dialog-card').append(searchNote);
  const requestNote=document.createElement('p');requestNote.className='v5-note';requestNote.textContent='ⓘ 同意会建立好友关系；忽略只处理申请，不向对方发送拒绝通知。';$('#friend-request-list').after(requestNote);
  return {close,dispose(){searchTabs.dispose();observer.disconnect();close();}};
}
