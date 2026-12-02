/* The real sidebar in Edge, with a local deterministic site-generation fixture. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { launch, until } = require('../../project/edge_loopback.cjs');

function initialize(WebAssistantPanel) {
  let mode = 'limit', account = '123', panel, pollCount, stops = 0, caps = [];
  const freeCalls = [];
  const scriptCalls = [];
  let finishFree;
  const originalFetch = window.fetch.bind(window);
  window.fetch = (url, options) => {
    if (url !== 'https://openrouter.ai/api/v1/chat/completions') return originalFetch(url, options);
    const data = JSON.parse(options.body);
    freeCalls.push(data);
    if (!data.stream) return Promise.resolve(new Response(JSON.stringify({choices:[{message:{content:'OK'}}]})));
    const encode = new TextEncoder();
    const push = (controller, piece, finish_reason) => controller.enqueue(encode.encode('data: ' + JSON.stringify({
      choices:[{delta:{content:piece}, finish_reason}],
    }) + '\n\n'));
    const body = new ReadableStream({start(controller) {
      push(controller, '<img> 合成', null);
      finishFree = () => {
        push(controller, '免费模型答案', 'length');
        controller.enqueue(encode.encode('data: [DONE]\n\n'));
        controller.close();
      };
    }});
    return Promise.resolve(new Response(body, {headers:{'Content-Type':'text/event-stream; charset=utf-8'}}));
  };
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
    freeCalls,
    scriptCalls,
    finishFree() { finishFree(); },
    enableRelay() {
      const event = () => {
        const listeners = new Set();
        return {addListener:fn => listeners.add(fn), removeListener:fn => listeners.delete(fn),
          emit:value => Array.from(listeners).forEach(fn => fn(value))};
      };
      Object.defineProperty(window.chrome, 'runtime', {configurable:true, value:{connect() {
        const onMessage = event(), onDisconnect = event();
        return {onMessage, onDisconnect, disconnect:() => onDisconnect.emit(), postMessage(message) {
          scriptCalls.push(message);
          if (message.kind === 'catalog') queueMicrotask(() => onMessage.emit({catalog:[
            {id:'1', name:'自管甲', url:'http://127.0.0.1:19001/ai'},
            {id:'2', name:'自管乙', url:'http://127.0.0.1:19002/ai'},
          ]}));
          if (message.kind === 'run') queueMicrotask(() =>
            onMessage.emit({id:message.id, state:'completed', text:'自管网页合成答案'}));
        }};
      }}});
    },
  };
}

async function main() {
  const root = path.resolve(__dirname, '../../..');
  const output = path.join(root, 'build-model-output-check');
  await fs.mkdir(output, {recursive:true});
  const run = await fs.mkdtemp(path.join(output, 'edge-xiaoyan-'));
  const moduleFile = '/phase11/shared/WebAssistantPanel/WebAssistantPanel.js';
  let scans = 0, localTask, desktopPolls = 0, browserOpens = 0;
  const service = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      const json = body => response.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(body));
      if (url.pathname === '/api/local/session/info') {
        return json({available:true, authenticated:true, accountId:'123', sessionVersion:'1', csrfToken:'fixture-only'});
      }
      if (url.pathname === '/api/local/assistant/capabilities') return json({available:true, accountId:'123'});
      if (url.pathname === '/api/local/assistant/browser-ai/open') browserOpens++;
      if (url.pathname === '/api/local/assistant/desktop-ai/discover' && request.method === 'POST') {
        scans++;
        return json({apps:[{id:'ollama', name:'Ollama', installed:true, models:['local-fixture']},
          {name:'ChatGPT', installed:true, models:[]}]});
      }
      if (url.pathname === '/api/local/assistant/desktop-ai/tasks' && request.method === 'POST') {
        let body = '';
        for await (const chunk of request) body += chunk;
        const data = JSON.parse(body);
        localTask = {data, csrf:request.headers['x-local-csrf'], account:request.headers['x-nebula-account']};
        desktopPolls = 0;
        return json({id:data.id, state:'running', answer:''});
      }
      if (url.pathname === '/api/local/assistant/desktop-ai/tasks/' + localTask?.data.id) {
        desktopPolls++;
        return json({id:localTask.data.id, state:desktopPolls < 2 ? 'running' : 'completed', answer:'本机合成答案'});
      }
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
    const modal = "document.querySelector('.browser-ai-dialog')";
    const sentToSite = await browser.evaluate('fixture.caps.length');
    await browser.evaluate('fixture.start("limit", "需要网页 AI 协助：请给出一个公开排序示例")');
    await wait(modal, 'inline collaboration');
    assert.match(await browser.evaluate(modal + '.querySelector("[data-directory]").textContent'), /DeepSeek.*待适配/);
    assert.equal(await browser.evaluate(modal + '.querySelector("[data-task]").value'), '请给出一个公开排序示例');
    assert.equal(await browser.evaluate('fixture.caps.length'), sentToSite);
    await browser.evaluate("(" + (() => {
      const dialog = document.querySelector('.browser-ai-dialog');
      dialog.querySelector('[data-key]').value = 'synthetic-only';
      dialog.querySelector('[data-approval]').click();
      const task = dialog.querySelector('[data-task]');
      task.value = '两个公开排序算法示例';
      task.dispatchEvent(new Event('input'));
    }).toString() + ")()");
    assert.equal(await browser.evaluate(modal + '.querySelector("[data-run]").disabled'), true);
    assert.deepEqual(await browser.evaluate('fixture.freeCalls'), []);
    await browser.evaluate(modal + '.querySelector("[data-approval]").click()');
    await browser.evaluate(modal + '.querySelector("[data-run]").click()');
    await wait(modal + '.querySelector("[data-output]").textContent === "<img> 合成"', 'first streamed answer before completion');
    assert.equal(await browser.evaluate('Boolean(' + modal + '.querySelector("[data-output] img"))'), false);
    await browser.evaluate('fixture.finishFree()');
    await wait(modal + '.querySelector("[data-status]").textContent.includes("输出上限")', 'bounded streamed answer');
    assert.equal(await browser.evaluate(modal + '.querySelector("[data-output]").textContent'), '<img> 合成免费模型答案');
    assert.deepEqual(await browser.evaluate('fixture.freeCalls.at(-1)'), {model:'openrouter/free',
      messages:[{role:'user', content:'两个公开排序算法示例'}], stream:true, max_tokens:2048});

    await browser.evaluate(modal + '.querySelector("[data-scan]").click()');
    assert.equal(scans, 0);
    await browser.evaluate(modal + '.querySelector("[data-scan-cancel]").click()');
    assert.equal(scans, 0);
    await browser.evaluate(modal + '.querySelector("[data-scan]").click()');
    await browser.evaluate(modal + '.querySelector("[data-scan-allow]").click()');
    await wait(modal + '.querySelector("[data-status]").textContent.includes("扫描完成")', 'authorized desktop discovery');
    assert.equal(scans, 1);
    assert.match(await browser.evaluate(modal + '.querySelector("[data-apps]").textContent'), /ChatGPT · 已发现，暂无后台接口/);
    await browser.evaluate("(" + (() => {
      const dialog = document.querySelector('.browser-ai-dialog');
      const pick = dialog.querySelector('[data-site]');
      pick.value = 'ollama';
      pick.dispatchEvent(new Event('change'));
      const task = dialog.querySelector('[data-task]');
      task.value = '桌面合成任务';
      task.dispatchEvent(new Event('input'));
      dialog.querySelector('[data-approval]').click();
      dialog.querySelector('[data-run]').click();
    }).toString() + ")()");
    await wait(modal + '.querySelector("[data-status]").textContent.includes("本次回答已完成")', 'desktop task returned in Xiaoyan');
    assert.equal(await browser.evaluate(modal + '.querySelector("[data-output]").textContent'), '本机合成答案');
    assert.match(localTask.data.id, /^[a-f0-9-]{36}$/);
    assert.deepEqual(localTask, {data:{id:localTask.data.id, provider:'ollama', model:'local-fixture',
      prompt:'桌面合成任务', confirmed:true}, csrf:'fixture-only', account:'123'});
    await browser.evaluate('fixture.enableRelay()');
    await browser.evaluate(modal + '.querySelector("[data-script-toggle]").click()');
    await browser.evaluate(modal + '.querySelector("[data-script-id]").value = "a".repeat(32)');
    await browser.evaluate(modal + '.querySelector("[data-script-connect]").click()');
    await wait(modal + '.querySelector("[data-status]").textContent.includes("扩展已连接")', 'one script channel lists multiple sites');
    assert.deepEqual(await browser.evaluate('fixture.scriptCalls'), [{kind:'catalog'}]);
    await browser.evaluate('(' + (() => {
      const dialog = document.querySelector('.browser-ai-dialog');
      const pick = dialog.querySelector('[data-site]');
      pick.value = 'script-2';
      pick.dispatchEvent(new Event('change'));
      dialog.querySelector('[data-task]').value = '发给自管乙的任务';
      dialog.querySelector('[data-approval]').click();
      dialog.querySelector('[data-run]').click();
    }).toString() + ')()');
    await wait(modal + '.querySelector("[data-output]").textContent === "自管网页合成答案"', 'script reply in Xiaoyan');
    const scriptTask = await browser.evaluate('fixture.scriptCalls.at(-1)');
    assert.deepEqual(scriptTask, {kind:'run', id:scriptTask.id, provider:'2', url:'http://127.0.0.1:19002/ai',
      prompt:'发给自管乙的任务', confirmed:true});
    assert.equal(browserOpens, 0);
    await browser.evaluate('window.dispatchEvent(new CustomEvent("nebula:companion-identity"))');
    await wait('!' + modal, 'account transition closes delegation');
    assert.deepEqual(browser.exceptions, []);
    const reportPath = path.join(run, 'browser-xiaoyan.json');
    await fs.writeFile(reportPath, JSON.stringify({passed:true, source:'real sidebar, synthetic local inference fixture',
      checks:['2048 request cap', 'retry from existing output', 'manual stop', 'disconnection', 'reopening and account isolation',
        'delegation approval resets on edits', 'streamed and inert free answer', 'scan requires consent',
        'desktop task returns without navigation', 'one extension selects and returns from multiple sites', 'delegation closes on account change']}, null, 2));
    console.log(reportPath);
  } finally {
    await browser?.close();
    service.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
