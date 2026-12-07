import { mergeConversationView } from '../ConversationView/ConversationView.js?v=edf5e0c46f95b509';
import { chatApi } from "../ChatApi/ChatApi.js?v=edf5e0c46f95b509";
import { createChatScope } from '../ChatScope/ChatScope.js?v=edf5e0c46f95b509';
export const dependencies={"resources":["$","elements","state"],"commands":["setStatus","toast","setButtonBusy","api","renderConversations","loadConversations","paintConversationChrome","openConversation","createDirectConversation","openConversationDialog","searchWorkspace"],"types":[],"events":true};
/** Conversation UI subscriptions. All listeners belong to the page lifecycle. */
export function bindConversation(context) {
  const scope=createChatScope(context,dependencies);
  const {$,elements,state,listen}=scope;
  const {setStatus,toast,setButtonBusy,api,renderConversations,loadConversations,paintConversationChrome,openConversation,createDirectConversation,openConversationDialog,searchWorkspace}=scope.actions;
listen($('#show-conversations'), 'click', loadConversations);

listen($('#new-conversation'), 'click', openConversationDialog);
listen($('#new-direct-conversation'), 'click', () => {
  openConversationDialog();
  $('#direct-conversation-form').elements.peerId.focus();
});
listen($('#new-group-conversation'), 'click', () => {
  openConversationDialog();
  $('#group-conversation-form').elements.title.focus();
});
listen($('#empty-create-conversation'), 'click', openConversationDialog);
listen($('#welcome-create-conversation'), 'click', openConversationDialog);

listen($('#conversation-filter-input'), 'input', event => {
  state.conversationQuery = event.currentTarget.value.trim();
  renderConversations();
});
document.querySelectorAll('[data-conversation-filter]').forEach(button => {
  listen(button, 'click', () => {
    state.conversationFilter = button.dataset.conversationFilter;
    document.querySelectorAll('[data-conversation-filter]').forEach(item => {
      item.classList.toggle('active', item === button);
      item.setAttribute('aria-pressed', String(item === button));
    });
    renderConversations();
  });
});

listen($('#open-global-search'), 'click', () => {
  $('#search-form').elements.scope.value='all';elements.searchDialog.showModal();$('#search-form').elements.query.focus();
});

const detailsToggle = $('#toggle-details');
function showDetails(open, restoreFocus = false) {
  elements.detailPane.classList.toggle('open', open);
  detailsToggle.setAttribute('aria-expanded', String(open));
  if (open) $('#close-details').focus();
  else if (restoreFocus) detailsToggle.focus();
}
listen(detailsToggle, 'click', () => showDetails(!elements.detailPane.classList.contains('open')));
listen($('#close-details'), 'click', event => showDetails(false, event.isTrusted));
listen($('#mobile-back'), 'click', () => {
  showDetails(false);
  elements.chatPanel.classList.remove('conversation-open');
  elements.conversationList.querySelector('[aria-current=true]')?.focus({ preventScroll: true });
});

listen(document, 'keydown', event => {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k' && state.me) {
    event.preventDefault();
    $('#conversation-filter-input').focus();
  }
  if (event.key === 'Escape' && elements.detailPane.classList.contains('open')
      && !document.querySelector('dialog[open]')) showDetails(false, true);
  if (!state.me || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey
      || !['ArrowUp', 'ArrowDown'].includes(event.key) || event.repeat || event.isComposing
      || event.target?.closest?.('input,textarea,select,[contenteditable=true]')
      || document.querySelector('dialog[open]')) return;
  const conversations = [...elements.conversationList.querySelectorAll('button.conversation-item')];
  if (!conversations.length) return;
  const direction = event.key === 'ArrowUp' ? -1 : 1;
  const current = conversations.findIndex(button => button.classList.contains('active'));
  const start = current < 0 && direction < 0 ? 0 : current;
  for (let offset = 1; offset <= conversations.length; offset++) {
    const index = (start + direction * offset + conversations.length) % conversations.length;
    const button = conversations[index];
    if (index === current || !button.querySelector('.unread-badge')) continue;
    event.preventDefault();
    button.click();
    break;
  }
});


listen($('#direct-conversation-form'), 'submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const peerId = new FormData(form).get('peerId');
  setButtonBusy(button, true, '创建中…');
  try { await createDirectConversation(peerId); form.reset(); }
  catch (error) { setStatus($('#conversation-status'), error.message, 'error'); }
  finally { setButtonBusy(button, false); }
});

listen($('#group-conversation-form'), 'submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const fields = Object.fromEntries(new FormData(form));
  setButtonBusy(button, true, '创建中…');
  try {
    const conversation = await api(chatApi.postConversations({}), {
      method: 'POST', body: JSON.stringify({ kind: 'group', ...fields }),
    });
    elements.conversationDialog.close();
    form.reset();
    await loadConversations();
    await openConversation(conversation);
    toast('群聊已创建');
  } catch (error) { setStatus($('#conversation-status'), error.message, 'error'); }
  finally { setButtonBusy(button, false); }
});


listen($('#search-messages'), 'click', () => {
  $('#search-results').replaceChildren();
  setStatus($('#search-status'));
  elements.searchDialog.showModal();
  $('#search-form').elements.query.focus();
});

listen($('#search-form'), 'submit', event => {
  event.preventDefault(); state.search.cursor='0'; state.search.mentions=false;
  state.search.query=event.currentTarget.elements.query.value.trim();
  state.search.conversation=event.currentTarget.elements.scope.value==='all'?'0':String(state.conversation?.id||'0');
  searchWorkspace(false);
});
listen($('#search-more'), 'click',()=>searchWorkspace(true));
const mentionSearch=$('#search-mentions');
if(mentionSearch)listen(mentionSearch,'click',()=>{
  const username=String(state.me?.username || '');
  if(!username)return;
  const form=$('#search-form');
  form.elements.query.value='@'+username;
  form.elements.scope.value='all';
  state.search.mentions=true;
  state.search.query='@'+username;
  state.search.cursor='0';
  state.search.conversation='0';
  void searchWorkspace(false);
});

listen($('#conversation-muted'), 'change',async event=>{
  const input=event.currentTarget, conversation=state.conversation, user=state.me?.id;
  if(!conversation) return; input.disabled=true;
  try {
    const result=await api(chatApi.patchConversationsIdPreferences({"id":(conversation.id)}),{method:'PATCH',data:{notificationsMuted:String(input.checked)}});
    if(state.me?.id!==user)return;
    const current=state.conversations.find(c=>Number(c.id)===Number(conversation.id));
    const muted=state.preferenceSnapshots.absorb(conversation.id,result.notificationsMuted,result.version);
    if(current)current.notificationsMuted=muted;
    if(Number(state.conversation?.id)===Number(conversation.id))paintConversationChrome(current||conversation);
    renderConversations(); toast(result.notificationsMuted?'已开启免打扰，消息与未读仍正常同步':'已恢复会话提醒');
  }catch(error){input.checked=Boolean(conversation.notificationsMuted);toast(error.message,'error');}
  finally{input.disabled=!state.conversation;}
});
for (const [selector,field] of [['#conversation-pinned','pinned'],['#conversation-hidden','hidden']]) {
  listen($(selector),'change',async event => {
    const input=event.currentTarget, conversation=state.conversation, owner=state.me?.id;
    const group=$('#conversation-view-controls');
    if (!conversation || !state.conversationViewAvailable || group.disabled) return;
    group.disabled=true;
    try {
      const result=await api(chatApi.patchConversationsIdViewPreferences({id:conversation.id}),{
        data:{[field]:String(input.checked)},
      });
      if (state.me?.id !== owner) return;
      const current=state.conversations.find(item => String(item.id) === String(conversation.id));
      if (current) current.listView=mergeConversationView(current.listView,result);
      if (current && String(state.conversation?.id) === String(current.id)) {
        state.conversation=current;
        paintConversationChrome(current);
      }
      renderConversations();
      if (field === 'hidden') toast(result.hidden ? '已隐藏，可以在「隐藏」中找到这条会话。' : '已移回会话列表。');
    } catch (error) {
      if (state.me?.id !== owner) return;
      if (String(state.conversation?.id) === String(conversation.id)) input.checked=Boolean(conversation.listView?.[field]);
      toast(error.message,'error');
    } finally { group.disabled=false; }
  });
}

}
