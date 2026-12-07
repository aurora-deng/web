import { chatApi } from '../ChatApi/ChatApi.js?v=b027d982e87f8a43';
import { messageIsVisible } from '../MessageVisibility/MessageVisibility.js?v=b027d982e87f8a43';

export function messageThreadRoot(message) {
  if (message.threadRootId) return String(message.threadRootId);
  if (typeof message.id === 'string' && /^[1-9]\d*$/.test(message.id)) return message.id;
  if (Number.isSafeInteger(message.id) && message.id > 0) return String(message.id);
  return '';
}

export function collapseThreadReplies(messages) {
  const roots = new Set(messages.filter(message => !message.threadRootId).map(messageThreadRoot));
  return messages.filter(message => !message.threadRootId || !roots.has(String(message.threadRootId)));
}

export function mountChatThreads(context) {
  const { $, state, actions, runtime } = context;
  const dialog = $('#chat-thread-dialog'), title = $('#chat-thread-title');
  const rows = $('#chat-thread-rows'), form = $('#chat-thread-form'), text = form.elements.text;
  const follow = $('#chat-thread-follow'), more = $('#chat-thread-more'), status = $('#chat-thread-status');
  const send = form.querySelector('button[type=submit]');
  const listing = $('#chat-thread-list');
  const inbox = $('#chat-thread-inbox'), badge = $('#chat-thread-badge');
  const filter = $('#chat-thread-unread-filter'), unread = filter?.querySelector('input');
  let view = null, badgeTimer = null, badgeRequest = null, badgeAccount;
  addEventListener('nebula:history-visibility',()=>{if(view)paint(view);},{signal:runtime.lifecycle.signal});

  const available = () => state.capabilities?.messageThreads === true && !!state.me && !!state.conversation;
  const inboxAvailable = () => state.capabilities?.messageThreadInbox === true && !!state.me;
  const current = item => view === item && item.account === state.me?.id &&
    (item.inbox || item.conversation === String(state.conversation?.id));
  const notify = message => { status.textContent = message; };

  function refreshBadge() {
    const account = inboxAvailable() ? state.me.id : null;
    if (account !== badgeAccount) {
      clearTimeout(badgeTimer);
      badgeTimer = null;
      badgeRequest?.abort();
      badge?.classList.add('hidden');
      badgeAccount = account;
    }
    if (!badge || !inboxAvailable() || badgeTimer !== null) return;
    badgeTimer = setTimeout(async () => {
      badgeTimer = null;
      if (!inboxAvailable() || state.me.id !== account || runtime.lifecycle.signal.aborted) return;
      badgeRequest?.abort();
      const request = badgeRequest = new AbortController();
      try {
        const page = await actions.api(chatApi.getThreadsFollowed({}, 'unreadOnly=true&limit=1'), {
          signal:AbortSignal.any([request.signal, runtime.lifecycle.signal]),
        });
        if (!request.signal.aborted && inboxAvailable() && state.me?.id === account)
          badge.classList.toggle('hidden', !page.items.length);
      } catch { /* Leave the last confirmed state visible until the next refresh. */ }
    }, 250);
  }

  function invalidate() {
    view?.controller.abort();
    view = null;
    rows.replaceChildren();
    text.value = '';
    notify('');
  }

  function paint(item) {
    if (filter) filter.hidden = !item.inbox;
    follow.hidden = !item.rootId;
    follow.textContent = item.following ? '取消关注' : '关注线程';
    follow.setAttribute('aria-pressed', String(item.following));
    follow.disabled = !item.root || item.savingFollow;
    more.hidden = item.cursor === '0';
    more.disabled = item.loading;
    form.hidden = !item.rootId;
    send.disabled = !item.root || item.sending;
    if (item.rootId) {
      const sorted = [...item.items.values()].sort((a, b) => {
        const first = BigInt(a.sequence), second = BigInt(b.sequence);
        return first === second ? 0 : first < second ? -1 : 1;
      });
      const display = item.root ? [item.root, ...sorted] : sorted;
      rows.replaceChildren(...display.filter(message=>messageIsVisible(state.me?.id,message)).map(message => actions.createMessageElement(message, {threadPanel:true})));
    } else {
      const buttons = [...item.items.values()].filter(message=>messageIsVisible(state.me?.id,message)).map(message => {
        const root = document.createElement('li'), button = document.createElement('button');
        button.type = 'button'; button.className = 'outline-button';
        const room = item.inbox && state.conversations?.find(entry => String(entry.id) === String(message.conversationId));
        const preview = message.state === 'recalled' ? '已撤回的消息' : (message.body || '附件消息').slice(0, 100);
        const roomName = item.inbox ? (room ? actions.conversationTitle(room) : '其他会话') + ' · ' : '';
        button.textContent = (message.threadUnread ? '未读 · ' : '') + roomName + preview;
        button.addEventListener('click', async () => {
          if (!item.inbox || String(message.conversationId) === String(state.conversation?.id)) {
            open(messageThreadRoot(message)); return;
          }
          if (!room) { notify('此会话暂不可用，请刷新会话列表。'); return; }
          try {
            await actions.openConversation(room);
            if (state.me?.id === item.account && String(state.conversation?.id) === String(room.id)) open(messageThreadRoot(message));
          } catch (error) { notify(error.message); }
        });
        root.append(button);
        return root;
      });
      rows.replaceChildren(...buttons);
    }
  }

  async function load(item, before = '0') {
    if (item.loading) return;
    item.loading = true;
    notify('正在读取…');
    paint(item);
    const query = new URLSearchParams({before, limit:'30', ...(item.inbox ? {unreadOnly:String(item.onlyUnread)} : {})}).toString();
    try {
      const route = item.rootId ? chatApi.getConversationsIdMessagesMessageIdThread({id:item.conversation, messageId:item.rootId}, query)
        : item.inbox ? chatApi.getThreadsFollowed({}, query) : chatApi.getConversationsIdThreadsFollowed({id:item.conversation}, query);
      const page = await actions.api(route, {signal:item.controller.signal});
      if (!current(item)) return;
      if (item.rootId) {
        if (item.root?.state !== 'recalled') item.root = page.root;
        item.following = page.following;
      }
      for (const message of page.items) {
        const id = String(message.id);
        if (item.items.get(id)?.state !== 'recalled') item.items.set(id, message);
      }
      item.cursor = String(page.nextCursor);
      notify(item.items.size ? '' : item.rootId ? '还没有回复。' : item.inbox
        ? (item.onlyUnread ? '没有未读线程。' : '还没有关注的线程。') : '当前会话还没有关注的线程。');
      if (item.rootId && before === '0') markRead(item, page.items.at(-1)?.sequence);
    } catch (error) {
      if (current(item) && error.name !== 'AbortError') notify(error.message);
    } finally {
      item.loading = false;
      if (current(item)) paint(item);
    }
  }

  async function markRead(item, sequence) {
    const through = String(sequence || '');
    if (!inboxAvailable() || !item.following || !current(item) || document.hidden || !/^[1-9]\d*$/.test(through) ||
        BigInt(through) <= BigInt(item.requestedRead || '0')) return;
    item.requestedRead = through;
    try {
      await actions.api(chatApi.postConversationsIdMessagesMessageIdThreadRead({id:item.conversation,messageId:item.rootId}),
        {data:{through},signal:item.controller.signal});
      if (current(item)) refreshBadge();
    } catch { if (item.requestedRead === through) item.requestedRead = '0'; }
  }

  function open(rootId = '', before = '0') {
    if (!available() || (rootId && !/^[1-9]\d*$/.test(rootId))) return;
    invalidate();
    view = {rootId, conversation:String(state.conversation.id), account:state.me.id, controller:new AbortController(),
      cursor:'0', items:new Map(), following:false, root:null, loading:false, sending:false, savingFollow:false};
    title.textContent = rootId ? '消息线程' : '本会话关注的线程';
    if (!dialog.open) dialog.showModal();
    return load(view, before);
  }

  function ingest(message) {
    if (message.threadRootId) refreshBadge();
    if (!view?.rootId || !current(view) || String(message.conversationId) !== view.conversation) return;
    const id = String(message.id);
    if (id === view.rootId) {
      if (view.root?.state === 'recalled' && message.state !== 'recalled') return;
      view.root = message;
    } else if (String(message.threadRootId) === view.rootId) {
      if (view.items.get(id)?.state === 'recalled' && message.state !== 'recalled') return;
      view.items.set(id, message);
      if (view.root && !view.loading) markRead(view, message.sequence);
    } else return;
    paint(view);
  }

  listing.addEventListener('click', () => open(), {signal:runtime.lifecycle.signal});
  function openInbox() {
    if (!inboxAvailable()) return;
    invalidate();
    view = {rootId:'', inbox:true, onlyUnread:!!unread?.checked, account:state.me.id, controller:new AbortController(),
      cursor:'0', items:new Map(), following:false, root:null, loading:false};
    title.textContent = '全部关注的线程';
    if (!dialog.open) dialog.showModal();
    return load(view);
  }
  inbox?.addEventListener('click', openInbox, {signal:runtime.lifecycle.signal});
  unread?.addEventListener('change', openInbox, {signal:runtime.lifecycle.signal});
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshBadge(); }, {signal:runtime.lifecycle.signal});
  more.addEventListener('click', () => { if (view && view.cursor !== '0') load(view, view.cursor); }, {signal:runtime.lifecycle.signal});
  dialog.addEventListener('close', () => { if (!dialog.open) invalidate(); }, {signal:runtime.lifecycle.signal});
  follow.addEventListener('click', async () => {
    const item = view;
    if (!item?.root || item.savingFollow || item.loading) return;
    item.savingFollow = true; paint(item);
    try {
      const route = chatApi.patchConversationsIdMessagesMessageIdThread({id:item.conversation, messageId:item.rootId});
      const result = await actions.api(route, {data:{following:String(!item.following)}});
      if (current(item)) { item.following = result.following; notify(result.following ? '已关注线程。' : '已取消关注。'); refreshBadge(); }
    } catch (error) {
      if (current(item)) notify(error.message);
    } finally {
      item.savingFollow = false;
      if (current(item)) paint(item);
    }
  }, {signal:runtime.lifecycle.signal});

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const item = view, body = text.value.trim();
    if (!item?.root || !body || item.sending) return;
    if (item.pending?.body !== body) item.pending = {body, id:actions.createClientId()};
    const data = {text:body, clientMessageId:item.pending.id, threadRootId:item.rootId};
    if (new TextEncoder().encode(JSON.stringify(data)).length > 16384) { notify('回复过长，请缩短后发送。'); return; }
    item.sending = true; paint(item); notify('正在发送…');
    try {
      const message = await actions.api(chatApi.postConversationsIdMessages({id:item.conversation}), {
        data
      });
      if (!current(item)) return;
      item.pending = null;
      if (text.value.trim() === body) text.value = '';
      actions.appendMessage(message);
      notify('回复已保存。');
    } catch (error) {
      if (current(item)) notify(error.uncertain ? '发送结果待确认。保留原文重试时会沿用同一消息标识。' : error.message);
    } finally {
      item.sending = false;
      if (current(item)) paint(item);
    }
  }, {signal:runtime.lifecycle.signal});

  return {open, ingest, available, refreshBadge,
    refresh: () => { listing.classList.toggle('hidden', !available()); inbox?.classList.remove('hidden'); refreshBadge(); },
    close: () => { invalidate(); if (dialog.open) dialog.close(); },
  };
}
