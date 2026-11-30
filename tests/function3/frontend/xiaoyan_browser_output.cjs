/* The real sidebar in Edge, with a local deterministic site-generation fixture. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { launch, until } = require('../../project/edge_loopback.cjs');

function initialize(WebAssistantPanel) {
  let mode = 'limit', account = '123', panel, pollCount, stops = 0, caps = [];
  window.fixture = {
    async open(next = account) {
      panel?.dispose();
      account = next;
      panel = new WebAssistantPanel(document.querySelector('main'), {close:() => panel.dispose()});
      panel.api.restore = async () => ({id:account});
      panel.api.request = async (endpoint, options) => {
        if (endpoint.path.endsWith('/models')) return [{accountId:1, name:'Fixture', runtime:'local test'}];
        if (endpoint.method === 'POST') {
          pollCount = 0;
          caps.push(options.data.maxOutputTokens);
          return {state:'running', pieces:['已显示的首段'], next:1};
        }
        if (endpoint.method === 'DELETE') { stops++; return {}; }
        if (mode === 'limit') {
          if (++pollCount === 1) throw new TypeError('synthetic transient network error');
          return {state:'completed', pieces:['和完整尾部'], next:2, outputLimited:true};
        }
        if (mode === 'disconnect') throw new TypeError('synthetic disconnected connection');
        return {state:'running', pieces:[], next:1};
      };
      await panel.start();
    },
    start(kind, prompt) {
      mode = kind;
      panel.consent.checked = true;
      panel.input.value = prompt;
      panel.form.requestSubmit();
    },
    get stops() { return stops; },
    get caps() { return caps; },
  };
}

async function main() {
  const root = path.resolve(__dirname, '../../..');
  const output = path.join(root, 'build-model-output-check');
  await fs.mkdir(output, {recursive:true});
  const run = await fs.mkdtemp(path.join(output, 'edge-xiaoyan-'));
  const moduleFile = '/phase11/shared/WebAssistantPanel/WebAssistantPanel.js';
  const service = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname === '/') {
        const moduleSource = 'import { WebAssistantPanel } from ' + JSON.stringify(moduleFile) +
          ';(' + initialize.toString() + ')(WebAssistantPanel); await fixture.open();';
        response.writeHead(200, {'Content-Type':'text/html; charset=utf-8'})
          .end('<main></main><script type="module">' + moduleSource + '</script>');
        return;
      }
      const asset = path.resolve(root, 'frontend' + url.pathname);
      const scope = path.join(root, 'frontend', 'phase11') + path.sep;
      if (!asset.startsWith(scope)) { response.writeHead(404).end(); return; }
      const mime = {'.js':'text/javascript', '.css':'text/css', '.png':'image/png'}[path.extname(asset)];
      if (!mime) { response.writeHead(404).end(); return; }
      const bytes = await fs.readFile(asset);
      response.writeHead(200, {'Content-Type':mime}).end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await launch(path.join(run, 'profile'), 'http://127.0.0.1:' + service.address().port);
    const wait = (condition, description) => until(() => browser.evaluate(condition), description);
    await wait('window.fixture && document.querySelector("[role=status]").textContent.includes("保留")', 'real sidebar startup');
    await browser.evaluate('fixture.start("limit", "请详细解释并给示例，写完整的分步教程")');
    await wait('document.querySelector("[role=status]").textContent.includes("输出上限")', 'bounded temporary poll recovery');
    assert.match(await browser.evaluate('document.querySelector(".assistant-messages").textContent'), /已显示的首段和完整尾部/);
    assert.deepEqual(await browser.evaluate('fixture.caps'), ['2048']);
    await browser.evaluate('fixture.start("stop", "需要手动停止的测试")');
    await wait('!document.querySelector("[data-stop]").disabled && [...document.querySelectorAll(".assistant-bubble.assistant")].at(-1).querySelector("p").textContent === "已显示的首段"', 'visible partial answer');
    await browser.evaluate('document.querySelector("[data-stop]").click()');
    await wait('document.querySelector("[role=status]").textContent.includes("已停止")', 'user stop and saved prefix');
    assert.equal(await browser.evaluate('fixture.stops'), 1);
    await browser.evaluate('fixture.start("disconnect", "验证断线时是否还保留已显示文字")');
    await wait('document.querySelector("[role=status]").textContent.includes("连接失败")', 'exhausted network retries');
    await browser.evaluate('fixture.open()');
    const persisted = await browser.evaluate('document.querySelector(".assistant-messages").textContent');
    assert.match(persisted, /小研 · 已停止已显示的首段/);
    assert.match(persisted, /小研 · 回复中断已显示的首段/);
    assert.match(persisted, /小研 · 达到输出上限已显示的首段和完整尾部/);
    await browser.evaluate('fixture.open("124")');
    assert.doesNotMatch(await browser.evaluate('document.querySelector(".assistant-messages").textContent'), /已显示的首段/);
    await browser.evaluate('fixture.open("123")');
    assert.equal(await browser.evaluate('document.querySelector(".assistant-messages").textContent'), persisted);
    assert.deepEqual(browser.exceptions, []);
    const reportPath = path.join(run, 'browser-xiaoyan.json');
    await fs.writeFile(reportPath, JSON.stringify({passed:true, source:'real sidebar, synthetic local inference fixture',
      checks:['2048 request cap', 'retry from existing output', 'manual stop', 'disconnection', 'reopening and account isolation']}, null, 2));
    console.log(reportPath);
  } finally {
    await browser?.close();
    service.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
