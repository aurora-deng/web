import { chatApi } from '../ChatApi/ChatApi.js?v=4af1763e8245ea0e';

export function mountCallConsent({ $, actions, state }, redraw, onSaved = () => {}) {
  const dialog = $('#chat-call-consent-dialog');
  const form = $('#chat-call-consent-form');
  const notice = $('#chat-call-consent-status');
  let context;
  let snapshot;
  let request;

  function paint() {
    const editable = Boolean(snapshot && !request);
    for (const kind of ['audio', 'video']) {
      form.elements[kind].disabled = !editable;
      form.elements[kind].checked = Boolean(snapshot?.own[kind]);
    }
    form.querySelector('button[type=submit]').disabled = !editable;
    redraw();
  }

  function select(conversation) {
    const next = conversation?.kind === 'direct' && !conversation.containsAi && state.me?.id
      ? String(state.me.id) + ':' + String(conversation.id) : '';
    if (context?.key === next) return;
    request?.abort();
    request = undefined;
    snapshot = undefined;
    context = { key:next, id:conversation?.id };
    if (dialog.open) dialog.close();
    if (next) void load();
  }

  async function load(changes) {
    const current = context;
    if (!current?.key) return;
    if (request) {
      if (!changes) return;
      request.abort();
    }
    const controller = new AbortController();
    request = controller;
    notice.textContent = changes ? '正在保存通话设置…' : '正在读取通话设置…';
    paint();
    try {
      const { id } = current;
      const value = changes
        ? await actions.api(chatApi.patchConversationsIdCallConsent({ id }), {
          signal:controller.signal, data:changes,
        })
        : await actions.api(chatApi.getConversationsIdCallConsent({ id }), { signal:controller.signal });
      if (controller.signal.aborted) return;
      if (![value?.own?.audio, value?.own?.video, value?.mutual?.audio, value?.mutual?.video]
        .every(flag => typeof flag === 'boolean')) throw new Error('暂时无法读取通话权限。');
      snapshot = value;
      notice.textContent = changes ? '通话设置已保存。' : '';
      if (changes) onSaved({conversationId:id, own:value.own});
    } catch (error) {
      if (controller.signal.aborted) return;
      snapshot = undefined;
      notice.textContent = error.status === 403 ? '当前会话需要成为好友后才可通话。' : error.message;
    } finally {
      if (request === controller) {
        request = undefined;
        paint();
      }
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (request || !snapshot) return;
    void load({ audio:String(form.elements.audio.checked), video:String(form.elements.video.checked) });
  });
  $('#chat-call-consent-reload').addEventListener('click', () => load());

  return {
    select,
    load,
    open() {
      if (!context?.key) return;
      if (!dialog.open) dialog.showModal();
      void load();
    },
    available(kind) { return snapshot?.mutual?.[kind] === true; },
    reason(kind) {
      if (!snapshot) return '请在通话设置中读取权限。';
      if (!snapshot.own[kind]) return '请在通话设置中开启此类型。';
      return '对方尚未为这段会话开启此类型。';
    },
  };
}
