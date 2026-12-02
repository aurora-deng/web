/* Local Edge profile and two synthetic web AI pages. No network provider or installed user profile. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { launch, until } = require('../../project/edge_loopback.cjs');

async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {server, origin:'http://127.0.0.1:' + server.address().port};
}

function sendPage(response, html) {
  response.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(html);
}

async function site(title) {
  return serve((_request, reply) => sendPage(reply,
    '<meta name="nebula-ai-relay" content="v1"><script>(' + ((label) => {
      window.addEventListener('message', event => {
        if (event.source !== window || event.origin !== location.origin || event.data.type !== 'nebula:ai:run:v1') return;
        const [port] = event.ports;
        port.postMessage({type:'text', text:label + ' ' + document.visibilityState});
        setTimeout(() => {
          port.postMessage({type:'done', text:label + ' 回答 ' + event.data.prompt});
          port.close();
        }, event.data.prompt === '停止测试' ? 5000 : 100);
      });
    }).toString() + ')(' + JSON.stringify(title) + ')</script>'));
}

async function main() {
  const root = path.resolve(__dirname, '../../..');
  const output = path.join(root, 'build-model-output-check');
  await fs.mkdir(output, {recursive:true});
  const run = await fs.mkdtemp(path.join(output, 'edge-ai-extension-'));
  const extensionDir = path.join(root, 'client', 'browser', 'ai-delegation');
  const channelSource = await fs.readFile(path.join(root, 'frontend', 'phase11', 'shared',
    'BrowserAiDelegation', 'BrowserScriptChannel.js'));
  const workspace = await serve((request, reply) => {
    if (request.url === '/channel.js') {
      reply.writeHead(200, {'Content-Type':'text/javascript'}).end(channelSource);
      return;
    }
    sendPage(reply, '<script type="module">import {connectScriptChannel} from "/channel.js"; window.connectScriptChannel = connectScriptChannel</script>');
  });
  const sites = [await site('甲'), await site('乙')];
  let browser;
  try {
    browser = await launch(path.join(run, 'profile'), 'edge://extensions/', {extensionDir});
    const extensionId = await until(() => browser.evaluate(`(async () => {
        if (!chrome.developerPrivate?.getExtensionsInfo) return null;
        const extensions = await chrome.developerPrivate.getExtensionsInfo({includeDisabled:true,includeTerminated:true});
        return extensions.find(extension => extension.name === 'NEBULA 网页 AI 协作')?.id;
      })()`).catch(() => null), 'isolated Edge extension');
    const options = await browser.command('Page.navigate', {url:'chrome-extension://' + extensionId + '/options.html'});
    if (options.errorText) throw Error('Extension options page could not open: ' + options.errorText);
    await until(() => browser.evaluate('document.querySelector("#extensionId")?.textContent.length === 32'), 'extension settings');
    await browser.evaluate(`(() => {
      const form = document.querySelector('form');
      form.elements.origin.value = ${JSON.stringify(workspace.origin)};
      form.elements.providers.value = ${JSON.stringify(sites.map(({origin}, i) => (i ? '乙' : '甲') + ',' + origin + '/ai').join('\n'))};
      form.elements.consent.checked = true;
      form.requestSubmit();
    })()`);
    await until(() => browser.evaluate('document.querySelector("[role=status]").textContent.includes("绑定已保存")'), 'stored isolated binding');
    await browser.command('Page.navigate', {url:workspace.origin + '/phase11/assistant/'});
    await until(() => browser.evaluate('typeof window.connectScriptChannel === "function"'), 'workspace port client');
    const result = await browser.evaluate(`(async () => {
      const lifetime = new AbortController();
      const relay = connectScriptChannel(${JSON.stringify(extensionId)}, lifetime.signal);
      try {
        const signal = AbortSignal.timeout(10000);
        const catalog = await relay.catalog(signal);
        const responses = [];
        for (const {id, url} of catalog) {
          const pieces = [];
          const answer = await relay.run({provider:id,url}, '公开示例', part => pieces.push(part), signal);
          responses.push({answer,pieces});
        }
        const cancel = new AbortController();
        let kept = '', cancelled = false;
        try {
          const first = catalog[0];
          await relay.run({provider:first.id,url:first.url}, '停止测试', part => { kept = part; cancel.abort(); },
            AbortSignal.any([signal,cancel.signal]));
        } catch (error) { cancelled = error.name === 'AbortError'; }
        return {responses, kept, cancelled};
      } finally { lifetime.abort(); }
    })()`);
    assert.deepEqual(result.responses, ['甲','乙'].map(name => ({answer:name + ' 回答 公开示例', pieces:[name + ' hidden', name + ' 回答 公开示例']})));
    assert.equal(result.cancelled, true);
    assert.equal(result.kept, '甲 hidden');
    await until(async () => {
      const {targetInfos} = await browser.command('Target.getTargets');
      return !targetInfos.some(target => target.url === sites[0].origin + '/ai');
    }, 'cancelled provider tab closed');
    assert.equal(await browser.evaluate('location.pathname'), '/phase11/assistant/');
    const report = path.join(run, 'browser-extension.json');
    await fs.writeFile(report, JSON.stringify({passed:true, source:'actual extension, temporary Edge profile, two loopback sites',
      sites:result.responses.length, cancelled:true, providerTabsInBackground:true, workspaceStayedOpen:true}, null, 2));
    console.log(report);
  } finally {
    await browser?.close();
    for (const service of [workspace, ...sites]) service.server.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
