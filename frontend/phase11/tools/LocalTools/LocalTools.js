import {localToolLabels} from './LocalToolLabels.js?v=8d89f246b703d393';
import {LocalAssistantApi} from '../../shared/LocalAssistantApi/LocalAssistantApi.js?v=8d89f246b703d393';

const metadata = {
  query_my_profile: {fields:[]},
  query_visible_conversations: {fields:[]},
  search_authorized_documents: {fields:[['query','查找内容',300]]},
  send_message: {fields:[['conversationId','会话 ID',20],['text','消息',2000,true]]},
  publish_activity: {fields:[['body','动态正文',2000,true]],
    defaults:{categoryId:'', destination:'profile', visibility:'friends', confirmPublic:'false'}},
  update_profile: {fields:[['displayName','昵称',64],['biography','简介',800,true]]},
};
const receiptStates = {pending:'待确认', retryable:'执行失败，可按原编号重试', executing:'执行中', cancelled:'已取消', completed:'已完成'};

function node(tag, value) {
  const element = document.createElement(tag);
  if (value) element.textContent = value;
  return element;
}

function control(label, onClick) {
  const button = node('button', label);
  button.type = 'button';
  button.className = 'ds-button';
  button.onclick = onClick;
  return button;
}

export async function mountLocalTools(host) {
  const api = new LocalAssistantApi();
  if (!(await api.start()).available) throw new Error('请从已登录的 NEBULA 本机入口打开工具箱。');
  const registry = await api.request('/tools/capabilities');
  const makeTool = (id, write) => ({id, label:localToolLabels[id], show:() => showTool(host, api, id, write)});
  return [
    ...registry.readTools.filter(id => Object.hasOwn(metadata,id)).map(id => makeTool(id, false)),
    ...registry.confirmedWriteTools.filter(id => Object.hasOwn(metadata,id)).map(id => makeTool(id, true)),
  ];
}

function showTool(host, api, id, write) {
  const label=localToolLabels[id];
  const {fields, defaults} = metadata[id];
  const status = node('p');
  status.setAttribute('role','status');
  const form = node('form');
  for (const [name, title, max, multiline] of fields) {
    const field = node('label', title);
    const input = node(multiline ? 'textarea' : 'input');
    input.name = name;
    input.maxLength = max;
    input.required = name !== 'biography';
    if (name === 'conversationId') input.pattern = '[1-9][0-9]{0,19}';
    field.append(input);
    form.append(field);
  }
  const submit = node('button', write ? '生成确认卡' : '运行查询');
  submit.type = 'submit';
  form.append(submit);
  const output = node('pre');
  output.hidden = true;
  const receipts = node('section');
  receipts.hidden = !write;
  host.replaceChildren(node('h2', label),node('p', write ? '执行前需核对确认卡。修改参数后请重新生成确认卡。'
    : '通过本机 Companion 查询当前账号授权的数据。'),form,status,output,receipts);
  let pendingRead;
  const cancel = control('停止等待', () => pendingRead?.abort());
  cancel.hidden = true;
  form.append(cancel);

  async function loadReceipts() {
    const all = await api.request('/tools/proposals');
    const entries = all.filter(item => item.tool === id);
    receipts.replaceChildren(node('h3','回执'),...entries.map(paintReceipt));
    if (location.hash.startsWith('#receipt-')) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    if (!entries.length) receipts.append(node('p','还没有此工具的操作。'));
  }

  function paintReceipt(item) {
    const card = node('article');
    card.className = 'tool-receipt';
    card.id = 'receipt-' + item.id;
    card.append(node('strong', receiptStates[item.state] || item.state),node('pre', JSON.stringify(item.arguments,null,2)));
    if (item.state === 'completed') card.append(node('pre', JSON.stringify(item.result,null,2)));
    if (['pending','retryable'].includes(item.state)) {
      const row = node('div');
      row.className = 'tool-action-buttons';
      const action = async (kind) => {
        for (const button of row.children) button.disabled = true;
        try {
          await api.request('/tools/' + kind, {method:'POST',data:kind === 'confirm' ? {id:item.id,digest:item.digest} : {id:item.id}});
          status.textContent = kind === 'confirm' ? '操作已提交，结果已更新。' : '已取消此操作。';
          await loadReceipts();
        } catch (error) {
          status.textContent = error.message + '。请刷新回执后重试。';
          await loadReceipts().catch(() => { for (const button of row.children) button.disabled = false; });
        }
      };
      row.append(control(item.state === 'retryable' ? '用原编号重试' : '确认执行', () => action('confirm')),
        control('取消', () => action('cancel')));
      card.append(row);
    }
    return card;
  }

  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    output.hidden = true;
    status.textContent = write ? '正在生成确认卡…' : '正在查询…';
    const args = {...defaults,...Object.fromEntries(new FormData(form))};
    try {
      if (write) {
        await api.request('/tools/proposals', {method:'POST',data:{tool:id,arguments:args}});
        status.textContent = '请核对下方确认卡。';
        await loadReceipts();
      } else {
        pendingRead = new AbortController();
        cancel.hidden = false;
        const result = await api.request('/tools/query',{method:'POST',data:{tool:id,...args},signal:pendingRead.signal});
        output.textContent = JSON.stringify(result,null,2);
        output.hidden = false;
        status.textContent = '查询完成。';
      }
    } catch (error) { status.textContent = error.name === 'AbortError' ? '已停止等待。' : error.message; }
    finally { submit.disabled = false; pendingRead = null; cancel.hidden = true; }
  };
  if (write) loadReceipts().catch(error => { status.textContent = error.message; });
}
