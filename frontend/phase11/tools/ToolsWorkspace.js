import {mountNavigation} from '../shared/AppNavigation/AppNavigation.js?v=1fc8b9d200d79382';
import {mountLocalReader} from './LocalReader.js?v=1fc8b9d200d79382';
import {bookFormat, bookPrompt, renderBookDraft} from './BookDraft.js?v=1fc8b9d200d79382';
import {requestOwnModel} from '../shared/ModelConnection/ModelConnection.js?v=1fc8b9d200d79382';

mountNavigation('tools');
const reader = mountLocalReader();
const bookForm = document.getElementById('book-form');
const bookStatus = document.getElementById('book-status');
const bookGenerate = document.getElementById('book-generate');
const bookCancel = document.getElementById('book-cancel');
const bookExport = document.getElementById('book-export');
let bookRequest, bookText = '';

bookForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (bookRequest) return;
  const fields = bookForm.elements;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
  bookRequest = controller; bookGenerate.disabled = true; bookCancel.disabled = false;
  bookText = ''; bookExport.disabled = true;
  try {
    const messages = bookPrompt(fields.topic.value, fields.audience.value, fields.major.value);
    const model = fields.model.value.trim();
    if (!model) throw new Error('请填写本机 Ollama 中已有的模型 ID');
    bookStatus.textContent = '正在等待本机 Ollama 生成读物草稿…';
    let finishReason;
    const reply = await requestOwnModel({provider:'ollama', endpoint:'http://127.0.0.1:11434', model, key:''},
      messages, {signal, maxTokens:2048, ollamaFormat:bookFormat, onFinish:reason => { finishReason = reason; }});
    signal.throwIfAborted();
    if (finishReason === 'length') throw new Error('草稿达到输出长度上限，请缩小主题后重试。');
    bookText = renderBookDraft(reply);
    reader.loadText(bookText); bookExport.disabled = false;
    bookStatus.textContent = '草稿已载入阅读器。请核对事实后导出或朗读。';
  } catch (error) {
    bookStatus.textContent = signal.aborted ? '生成已取消或超时。'
      : error instanceof TypeError ? '无法连接本机 Ollama，请核对服务和浏览器来源许可。' : error.message;
  } finally {
    bookRequest = undefined; bookGenerate.disabled = false; bookCancel.disabled = true;
  }
});
bookCancel.addEventListener('click', () => bookRequest?.abort());
bookForm.addEventListener('input', () => { bookRequest?.abort(); bookText = ''; bookExport.disabled = true; });
window.addEventListener('pagehide', () => bookRequest?.abort());
bookExport.addEventListener('click', () => {
  if (!bookText) return;
  const url = URL.createObjectURL(new Blob([bookText], {type:'text/markdown;charset=utf-8'}));
  const link = document.createElement('a'); link.href = url; link.download = 'topic-book-draft.md';
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
});
bookGenerate.disabled = false;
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
    result.textContent = 'python -m tools.matlab.worksheet .\\matlab-worksheet.json --png .\\plot.png';
    result.hidden = false;
    status.textContent = '题目 JSON 已下载；在项目根目录运行显示的本机命令。没有 MATLAB/Engine 时会明确报错。';
  } catch (error) { status.textContent = error.message; }
});
