import {localToolLabels} from '../../tools/LocalTools/LocalToolLabels.js?v=140e684974d82ee4';
import {LocalAssistantApi} from '../LocalAssistantApi/LocalAssistantApi.js?v=140e684974d82ee4';

const navigation = [
  ['升学','/study'],['求职','/career'],['历代故事广场','/community/feed'],['七日心动榜','/community/rank'],
  ['神树','/community/tree/all'],['我的许愿树','/me/wishes'],['搜索','/search'],['消息','/chat'],
  ['小研','/agent'],['书架','/read/shelf'],['生成专题读物','/read#generate'],['模型设置','/settings/models'],
  ['技能设置','/settings/skills'],['MCP 管理','/settings/mcp'],['工具箱','/tools?tab=study'],['任务与回执','/tasks'],['MATLAB 多项式','/tools/matlab'],
  ['合规单页采集','/tools/crawler'],
];
export function openCommandPalette() {
  const dialog = document.createElement('dialog');
  dialog.className = 'ds-dialog command-palette';
  dialog.setAttribute('aria-labelledby','command-palette-title');
  dialog.innerHTML = '<header><h2 id="command-palette-title">前往功能</h2><button class="ds-button" type="button" aria-label="关闭命令面板">关闭</button></header><label>查找页面或工具<input autofocus type="search" placeholder="名称"></label><ul></ul><p role="status"></p>';
  const list = dialog.querySelector('ul');
  const input = dialog.querySelector('input');
  const status = dialog.querySelector('[role=status]');
  let destinations = navigation;
  function paint() {
    const term = input.value.trim().toLocaleLowerCase();
    const matches = destinations.filter(([label,path]) => (label + ' ' + path).toLocaleLowerCase().includes(term));
    list.replaceChildren(...matches.map(([label, path]) => {
      const row = document.createElement('li');
      const link = document.createElement('a');
      link.href = path;
      link.textContent = label;
      row.append(link);
      return row;
    }));
    status.textContent = matches.length ? '' : '没有找到对应入口。';
  }
  input.addEventListener('input',paint);
  dialog.addEventListener('keydown',event => {
    const links = [...list.querySelectorAll('a')];
    const current = links.indexOf(document.activeElement);
    if (event.key === 'Enter' && document.activeElement === input && links.length) {
      event.preventDefault();
      links[0].click();
    }
    if (!['ArrowDown','ArrowUp'].includes(event.key) || !links.length) return;
    if (document.activeElement !== input && current < 0) return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? Math.min(current + 1,links.length - 1) : current - 1;
    (links[next] || input).focus();
  });
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.addEventListener('close',() => dialog.remove(),{once:true});
  document.body.append(dialog);
  paint();
  dialog.showModal();
  const api = new LocalAssistantApi();
  api.start().then(result => result.available ? api.request('/tools/capabilities') : null).then(result => {
    if (!result || !dialog.open) return;
    const ids = [...new Set([...result.readTools,...result.confirmedWriteTools])];
    destinations = [...navigation,...ids.filter(id => Object.hasOwn(localToolLabels,id)).map(id => [localToolLabels[id],'/tools/' + id])];
    paint();
  }).catch(() => { /* Keep the site destinations when the device is unavailable. */ });
}
