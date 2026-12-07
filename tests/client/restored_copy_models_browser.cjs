/* Fresh test profile and synthetic account only. No page dumps or screenshots. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {openBrowser} = require('../function3/frontend/account_navigation_browser.cjs');

async function main(input) {
  const browser = await openBrowser(path.join(input.output, 'browser'));
  const report = {passed: false, checks: [], capturesOriginalContent: false};
  const checked = (ok, name) => {assert(ok, name); report.checks.push(name);};
  const wait = async (expression, label, seconds = 120) => {
    const deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline) {
      if (await browser.evaluate(expression)) return;
      if(await browser.evaluate(`Boolean(document.querySelector('.assistant-status.error'))`))throw new Error('Assistant UI failed: '+label);
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('Timed out: ' + label);
  };
  try {
    await browser.send('Page.enable');
    await browser.send('Network.enable');
    await browser.send('Network.setBlockedURLs', {urls: ['https://*', 'http://127.0.0.1:11434/*']});
    await browser.send('Network.setCookies', {cookies: input.cookies});
    await browser.send('Page.navigate', {url: input.base + '/phase11/assistant/'});
    await wait(`Boolean(document.querySelector('[data-ai]')?.value) && document.querySelector('.assistant-status')?.textContent.includes('已连接')`, 'automatic local assistant model');
    checked(await browser.evaluate(`Boolean(document.querySelector('[data-model-choice]')?.value)`),
            'server_model_selected_automatically');
    const before=await browser.evaluate(`document.querySelectorAll('.assistant-bubble.assistant').length`);
    await browser.evaluate(`(() => {const t=document.querySelector('.assistant-composer textarea');t.value='Reply briefly with a greeting in one sentence.';t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.assistant-composer').requestSubmit();})()`);
    await wait(`document.querySelectorAll('.assistant-bubble.assistant').length>${before} && document.querySelector('.assistant-status')?.textContent.includes('回答已保存在本机') && document.querySelector('[data-send]')?.dataset.running === 'false'`, 'actual answer complete');
    checked(await browser.evaluate(`document.querySelector('.assistant-bubble.assistant p')?.textContent !== '正在思考…' && !document.querySelector('.assistant-status')?.classList.contains('error')`),
            'assistant_page_receives_server_answer');
    await browser.send('Page.reload', {ignoreCache: true});
    await wait(`document.querySelectorAll('.assistant-bubble.assistant').length>${before}`, 'local answer restored');
    checked(true, 'answer_survives_reload_in_fresh_local_profile');
    report.passed = true;
  } catch (error) {
    // Error messages are static harness labels; no server response or DOM text.
    report.failure = error instanceof assert.AssertionError ? 'assertion_failed' :
      (/^Timed out: /.test(error.message) ? error.message : 'browser_check_failed');
    report.diagnostics=await browser.evaluate(`({selectedModel:Boolean(document.querySelector('[data-ai]')?.value),running:document.querySelector('[data-send]')?.dataset.running,assistantBubbles:document.querySelectorAll('.assistant-bubble.assistant').length,nonemptyAnswer:Boolean(document.querySelector('.assistant-bubble.assistant p')?.textContent&&document.querySelector('.assistant-bubble.assistant p')?.textContent!=='正在思考…'),statusKind:(()=>{const t=document.querySelector('.assistant-status')?.textContent||'';return t.includes('已保存在本机')?'saved':t.includes('未完成')?'failed':t.includes('准备')?'preparing':t.includes('正在回答')?'answering':t.includes('已停止')?'stopped':'other';})(),errorClass:document.querySelector('.assistant-status')?.classList.contains('error')})`).catch(()=>({unavailable:true}));
    report.diagnostics.syntheticError=await browser.evaluate(`(document.querySelector('.assistant-status.error')?.textContent||'').replace(/[A-Za-z0-9_-]{32,}/g,'<redacted>').slice(0,180)`);
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(input.output, 'browser-report.json'), JSON.stringify(report, null, 2));
  }
  return report;
}
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => raw += chunk);
process.stdin.on('end', async () => {
  try {const report = await main(JSON.parse(raw)); process.exitCode = report.passed ? 0 : 1;}
  catch {process.exitCode = 1;}
});
