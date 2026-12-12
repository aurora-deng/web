import {xiaoYanAvatar} from './XiaoYan.js?v=aaa21dfee9a5e099';

/** Fixed system contact, separate from user-to-user relationships and IDs. */
export function xiaoYanFriendRow({conversation=false,onOpen,active=false}={}) {
  const row=document.createElement('li');row.dataset.builtinFriend='xiaoyan';
  const entry=document.createElement(onOpen?'button':'a');
  if(onOpen){entry.type='button';entry.onclick=onOpen;}else entry.href='/chat?assistant=xiaoyan';
  entry.className=conversation?'conversation-item':'sidebar-friend';
  entry.classList.toggle('active',active);if(active)entry.setAttribute('aria-current','true');
  entry.setAttribute('aria-label','小研，默认永久 AI 好友，打开对话');
  const copy=document.createElement('span');copy.className=conversation?'conversation-copy':'friend-copy';
  const name=document.createElement('strong');name.textContent='小研';
  const description=document.createElement('small');description.textContent='AI 助手 · 默认永久好友';
  const badge=document.createElement('small');badge.textContent='AI';badge.className='chat-pin';
  copy.append(name,description);entry.append(xiaoYanAvatar('avatar avatar-friend'),copy,badge);row.append(entry);
  return row;
}
export function matchesXiaoYan(query='',filter='all') {
  return !['group','hidden','unread'].includes(filter) &&
    '小研 xiaoyan ai 助手'.includes(query.trim().toLocaleLowerCase());
}
