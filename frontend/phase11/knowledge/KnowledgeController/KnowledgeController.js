import { knowledgeApi } from "../KnowledgeApi/KnowledgeApi.js?v=b027d982e87f8a43";
export const dependencies={"resources":["$","elements","state"],"commands":["setStatus","conversationTitle","api","actionListEmpty"],"types":[]};
/** KnowledgeController: explicit use cases; shared state/other controllers arrive through context. */
export function createKnowledgeController(context) {
  const {$,elements,state,actions}=context;

  const setStatus = (...args) => actions.setStatus(...args);
  const conversationTitle = (...args) => actions.conversationTitle(...args);
  const api = (...args) => actions.api(...args);
  const actionListEmpty = (...args) => actions.actionListEmpty(...args);
function knowledgeScope() {
  const form = $('#knowledge-form');
  return form.elements.scope.value === 'conversation' && state.conversation
    ? state.conversation.id : null;
}

function renderKnowledgeDocuments(documents) {
  // Keep data records distinct from the browser's DOM document.
  const rows = documents.map(record => {
    const item = document.createElement('li');
    const icon = document.createElement('span');
    icon.className = 'knowledge-file-icon';
    icon.textContent = record.mediaType === 'text/markdown' ? 'MD' : 'TXT';
    const copy = document.createElement('span');
    copy.className = 'item-copy';
    const title = document.createElement('strong');
    title.textContent = record.title;
    const meta = document.createElement('small');
    const phase={unparsed:'未解析',parsing:'解析中',parsed:'已解析 · 未索引',unindexed:'未索引',indexing:'正在索引',indexed:'已索引',ready:'已索引',active:'可用',failed:'处理失败',error:'处理失败',disabled:'已停用'}[record.state]||'状态待核对';
    meta.textContent = `${record.sourceName} · ${record.scope === 'private' ? '私人' : '会话共享'} · ${phase}`;
    item.dataset.knowledgeState=record.state;
    copy.append(title, meta);
    const checksum = document.createElement('code');
    checksum.className = 'knowledge-checksum';
    checksum.textContent = String(record.sha256||'').slice(0, 10)||'校验信息未提供';
    checksum.title = record.sha256||'';
    item.append(icon, copy, checksum);
    return item;
  });
  $('#knowledge-list').replaceChildren(...(rows.length
    ? rows : [actionListEmpty('当前范围还没有可用资料。')]));
  $('#knowledge-count').textContent = String(rows.length);
}

async function loadKnowledgeDocuments() {
  const conversationId = knowledgeScope();
  const query = conversationId
    ? `?conversationId=${encodeURIComponent(conversationId)}` : '';
  $('#knowledge-list').replaceChildren(actionListEmpty('正在加载资料…'));
  try {
    renderKnowledgeDocuments(await api(knowledgeApi.getKnowledgeDocuments({},query)));
  } catch (error) {
    $('#knowledge-list').replaceChildren(actionListEmpty('资料加载失败'));
    setStatus($('#knowledge-status'), error.message, 'error');
  }
}

function updateKnowledgeScopeHint() {
  const form = $('#knowledge-form');
  const conversation = form.elements.scope.value === 'conversation';
  $('#knowledge-scope-hint').textContent = conversation && state.conversation
    ? `共享给“${conversationTitle(state.conversation)}”的当前成员。`
    : '私人资料只会进入本人和 AI 账号的私聊。';
}

  return {knowledgeScope,renderKnowledgeDocuments,loadKnowledgeDocuments,updateKnowledgeScopeHint};
}
