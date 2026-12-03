import {mountMatlabResult} from './MatlabResult/MatlabResult.js?v=140e684974d82ee4';
import {mountNavigation} from '../shared/AppNavigation/AppNavigation.js?v=140e684974d82ee4';
import {mountLocalTools} from './LocalTools/LocalTools.js?v=140e684974d82ee4';

mountNavigation('tools');
mountMatlabResult();
const workspace = document.querySelector('.tools-workspace');
const cards = [...workspace.querySelectorAll('[data-tool-id]')];
const groups = { study:['matlab','reader'], career:['jobs'], data:['crawler'], system:[] };
const directory = document.getElementById('tools-directory');
const localHost = document.getElementById('tools-local');
const recentKey = 'nebula:tool-recent';
let registered = [];
let localError = '';

function toolLink(id, label) {
  const item = document.createElement('a');
  item.className = 'ds-button';
  item.href = '/tools/' + encodeURIComponent(id);
  item.textContent = label;
  return item;
}

function recordTool(id) {
  try {
    const current = JSON.parse(sessionStorage.getItem(recentKey) || '[]');
    sessionStorage.setItem(recentKey, JSON.stringify([id,...current.filter(item => item !== id)].slice(0,8)));
  } catch { /* Optional visit history. */ }
}

function render() {
  const tab = new URLSearchParams(location.search).get('tab') || 'recent';
  const id = /^\/tools\/([a-z0-9_-]+)\/?$/.exec(location.pathname)?.[1];
  for (const card of cards) card.hidden = card.dataset.toolId !== id;
  directory.replaceChildren();
  localHost.hidden = true;
  if (id) {
    const back = document.createElement('a');
    back.href = '/tools?tab=' + (Object.keys(groups).find(group => groups[group].includes(id)) || 'system');
    back.textContent = '返回工具目录';
    directory.append(back);
    const local = registered.find(item => item.id === id);
    if (local) {
      localHost.hidden = false;
      local.show();
    } else if (!cards.some(card => card.dataset.toolId === id)) {
      directory.append(Object.assign(document.createElement('p'), {
        textContent: localError || '正在读取已登记的本机工具…',
      }));
    }
    if (local || cards.some(card => card.dataset.toolId === id)) recordTool(id);
    return;
  }
  let recent = [];
  try { recent = JSON.parse(sessionStorage.getItem(recentKey) || '[]'); } catch { /* Optional history. */ }
  const descriptions = new Map([
    ...cards.map(card => [card.dataset.toolId, card.querySelector('h2').textContent]),
    ...registered.map(item => [item.id, item.label]),
  ]);
  const ids = tab === 'recent' ? (recent.length ? recent : Object.values(groups).flat())
    : [...(groups[tab] || []), ...(tab === 'system' ? registered.map(item => item.id) : [])];
  for (const item of ids) if (descriptions.has(item)) directory.append(toolLink(item, descriptions.get(item)));
  if (!directory.childElementCount) {
    const note = document.createElement('p');
    note.textContent = tab === 'recent' ? '还没有最近使用的工具。' : localError || '正在读取本机工具…';
    directory.append(note);
    if (tab === 'recent') {
      const link = document.createElement('a');
      link.href = '/tools?tab=study';
      link.textContent = '浏览学习工具';
      directory.append(link);
    }
  }
}

window.addEventListener('popstate', render);
render();
mountLocalTools(localHost).then(items => { registered = items; localError = '该工具不可用或未登记。'; render(); })
  .catch(error => { localError = error.message; render(); });

const form = document.getElementById('crawl-form');
const output = document.getElementById('crawl-command');
const status = document.getElementById('crawl-status');

form.addEventListener('submit', event => {
  event.preventDefault(); output.hidden = true; output.textContent = '';
  try {
    const target = new URL(document.getElementById('crawl-url').value);
    if (target.protocol !== 'https:' || !target.hostname.includes('.') || target.username || target.password ||
        (target.port && target.port !== '443') || document.getElementById('crawl-ack').checked !== true) {
      throw new Error('仅能为已核对使用规则的公开 HTTPS 域名生成命令。');
    }
    if (/(?:token|auth|session|cookie|password|secret|api[_-]?key|code)/i.test([...target.searchParams.keys()].join(' '))) {
      throw new Error('网址疑似含凭据参数，请先移除。');
    }
    // Single-quote escaping is for PowerShell display only; the Python CLI
    // performs its own domain, DNS, robots and response checks before fetching.
    const quote = value => `'${value.replaceAll("'", "''")}'`;
    const parser = document.getElementById('crawl-engine').value === 'scrapling' ? ' --engine scrapling' : '';
    output.textContent = `python -m tools.crawler.safe_fetch ${quote(target.href)} --allow-host ${quote(target.hostname)} --ack-policy${parser}`;
    output.hidden = false;
    status.textContent = '命令已生成；运行前仍须人工核对站点规则，CLI 会再次校验。';
  } catch (error) {
    status.textContent = error instanceof TypeError ? '网址格式无效。' : error.message;
  }
});

document.getElementById('matlab-form').addEventListener('submit', event => {
  event.preventDefault();
  const result = document.getElementById('matlab-command');
  const status = document.getElementById('matlab-status');
  result.hidden = true; result.textContent = '';
  try {
    const raw = document.getElementById('matlab-coefficients').value.split(',').map(value => value.trim());
    if (raw.length < 2 || raw.length > 8 || raw.some(value => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)))
      throw new Error('请填写 2–8 个有限数值系数，用英文逗号分隔。');
    const coefficients = raw.map(Number), xMin = Number(document.getElementById('matlab-min').value);
    const xMax = Number(document.getElementById('matlab-max').value);
    const samples = Number(document.getElementById('matlab-samples').value);
    if (coefficients.some(value => !Number.isFinite(value) || Math.abs(value) > 1e6) || coefficients[0] === 0 ||
        !Number.isFinite(xMin) || !Number.isFinite(xMax) || Math.abs(xMin) > 1e6 || Math.abs(xMax) > 1e6 ||
        xMin >= xMax || xMax - xMin > 1e4 || !Number.isInteger(samples) || samples < 2 || samples > 501)
      throw new Error('系数或范围超限；请检查首项不为零、x 最小值小于最大值。');
    const spec = {coefficients, x_min:xMin, x_max:xMax, samples};
    const blob = new Blob([JSON.stringify(spec, null, 2) + '\n'], {type:'application/json'});
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'matlab-worksheet.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    result.textContent = 'python -m tools.matlab.worksheet .\\matlab-worksheet.json --png .\\plot.png --result .\\matlab-result.json --script .\\worksheet.m';
    result.hidden = false;
    status.textContent = '题目 JSON 已下载；在项目根目录运行显示的本机命令。没有 MATLAB/Engine 时会明确报错。';
  } catch (error) { status.textContent = error.message; }
});
