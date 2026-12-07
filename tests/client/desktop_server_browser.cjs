/* Existing Edge -> native Companion -> approved synthetic Linux candidate. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {openBrowser} = require('../function3/frontend/account_navigation_browser.cjs');

(async () => {
  const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
  const report = {passed: false, syntheticOnly: true, checks: [], pages: []};
  const profile = path.join(input.output, 'edge');
  await fs.mkdir(profile, {recursive: true});
  const browser = await openBrowser(profile);
  const base = input.base;
  assert.match(base, /^http:\/\/localhost:(?:1809[1-9]|18100)$/);
  const checked = (ok, name) => { assert(ok, name); report.checks.push(name); };
  const navigate = async (route, ready) => {
    await browser.send('Page.navigate', {url: base + route});
    await browser.until(ready, 'ready page ' + route);
    await new Promise(resolve => setTimeout(resolve, 350));
    const errors = await browser.evaluate('window.__e2eErrors || []');
    const resources = await browser.evaluate(`performance.getEntriesByType('resource').filter(e=>e.responseStatus>=400 && e.name.startsWith(location.origin+'/phase11/')).map(e=>({path:new URL(e.name).pathname,status:e.responseStatus}))`);
    report.pages.push({route, scriptErrors: errors, failedAssets: resources});
    checked(errors.length === 0, 'no_script_error:' + route);
    checked(resources.length === 0, 'no_missing_asset:' + route);
  };
  try {
    await browser.send('Page.enable');
    await browser.send('Emulation.setDeviceMetricsOverride', {width: 1200, height: 820, deviceScaleFactor: 1.25, mobile: false});
    await browser.send('Network.enable');
    await browser.send('Network.setBlockedURLs', {urls: ['https://*', 'http://127.0.0.1:11434/*']});
    await browser.send('Network.setCookies', {cookies: input.cookies});
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {source: `
      window.__e2eErrors = []; window.__e2eFailedRequests=[];
      addEventListener('error', event => { if (event.message) window.__e2eErrors.push(event.message); });
      addEventListener('unhandledrejection', event => window.__e2eErrors.push(String(event.reason?.message || event.reason)));
      const request=window.fetch.bind(window);window.fetch=async(...args)=>{const response=await request(...args);if(!response.ok){const path=new URL(typeof args[0]==='string'?args[0]:args[0].url,location.href).pathname.replace(/\\/api\\/study\\/[a-f0-9]{32}\\//,'/api/study/<scope>/');const value=await response.clone().json().catch(()=>({}));window.__e2eFailedRequests.push({path,status:response.status,message:String(value.message||value.error||'').slice(0,200)});}return response;};
    `});
    await navigate('/phase11/', `document.querySelector('#chat-panel')?.hidden === false && document.querySelector('#header-ws-state')?.textContent.includes('已连接')`);
    checked(await browser.evaluate(`!document.querySelector('#auth-panel').getClientRects().length`), 'restored_account_hides_login');
    await browser.until(`Boolean(document.querySelector('[data-conversation-id="${input.conversationId}"]'))`, 'conversation rendered');
    await browser.evaluate(`document.querySelector('[data-conversation-id="${input.conversationId}"]').click()`);
    await browser.until(`!document.querySelector('#message-form')?.classList.contains('hidden')`, 'message composer');
    const message = '合成界面发送-' + randomBytes(6).toString('hex');
    await browser.evaluate(`(() => {const field=document.querySelector('#message-form textarea');field.value=${JSON.stringify(message)};field.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#message-form').requestSubmit();})()`);
    await browser.until(`document.querySelector('#message-list')?.innerText.includes(${JSON.stringify(message)})`, 'message real acknowledgement');
    // Optimistic rendering can precede the server commit. Wait for the real
    // acknowledgement before asserting exactly-once persistence.
    await browser.until(`(async()=>{const r=await fetch('/api/conversations/${input.conversationId}/messages');return (await r.json()).filter(m=>m.body===${JSON.stringify(message)}).length===1;})()`, 'server acknowledgement persisted');
    checked(await browser.evaluate(`(async()=>{const r=await fetch('/api/conversations/${input.conversationId}/messages');return (await r.json()).filter(m=>m.body===${JSON.stringify(message)}).length===1;})()`), 'ui_send_persisted_exactly_once');
    await browser.evaluate(`(() => {const files=new DataTransfer();files.items.add(new File(['synthetic-e2e-attachment'], 'synthetic-e2e.txt', {type:'text/plain'}));const field=document.querySelector('#message-file');field.files=files.files;field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await browser.until(`!document.querySelector('#selected-file')?.classList.contains('hidden')`, 'attachment selected');
    await browser.evaluate(`document.querySelector('#message-form').requestSubmit()`);
    await browser.until(`(async()=>{const r=await fetch('/api/conversations/${input.conversationId}/messages');return (await r.json()).some(m=>m.attachments?.some(a=>a.name==='synthetic-e2e.txt'));})()`, 'attachment persisted');
    checked(await browser.evaluate(`(async()=>{const rows=await fetch('/api/conversations/${input.conversationId}/messages').then(r=>r.json());const file=rows.flatMap(m=>m.attachments || []).find(a=>a.name==='synthetic-e2e.txt');const r=await fetch(file.url);return r.status===200 && await r.text()==='synthetic-e2e-attachment';})()`), 'ui_attachment_upload_and_native_download');
    await browser.evaluate(`document.querySelector('#toggle-details').click();document.querySelector('#conversation-muted').click()`);
    await browser.until(`(async()=>{const r=await fetch('/api/conversations/${input.conversationId}/preferences');return (await r.json()).notificationsMuted===true;})()`, 'conversation preference acknowledged');
    checked((await browser.evaluate('window.__e2eErrors')).length === 0, 'conversation_preferences_realtime_refresh');
    checked(await browser.evaluate(`new Promise((resolve,reject)=>{const s=new EventSource('/events');const t=setTimeout(()=>{s.close();reject(Error('SSE timeout'));},8000);s.onopen=()=>{clearTimeout(t);s.close();resolve(true);};s.onerror=()=>{clearTimeout(t);s.close();reject(Error('SSE rejected'));};})`), 'real_sse_connected');
    await browser.send('Page.reload', {ignoreCache: true});
    await browser.until(`document.querySelector('#chat-panel')?.hidden === false && document.querySelector('#header-ws-state')?.textContent.includes('已连接')`, 'reloaded account and websocket');
    checked(true, 'reload_restores_account_and_realtime');
    await navigate('/phase11/?account=change', `Boolean(document.querySelector('#login-form')?.getClientRects().length)`);
    await browser.evaluate(`(() => {const form=document.querySelector('#login-form');form.elements.username.value=${JSON.stringify(input.login.username)};form.elements.password.value=${JSON.stringify(input.login.password)};form.requestSubmit();})()`);
    await browser.until(`document.querySelector('#chat-panel')?.hidden === false && document.querySelector('#header-ws-state')?.textContent.includes('已连接')`, 'login form and realtime');
    checked(true, 'login_form_uses_real_server');
    await navigate('/tools', `document.querySelectorAll('#tools-directory .v5-tool-directory-card').length >= 7`);
    await navigate('/tools/detail?tool=local%3Aquery_visible_conversations', `Boolean(document.querySelector('#tools-local form button[type="submit"]:not(:disabled)'))`);
    await browser.evaluate(`document.querySelector('#tools-local form').requestSubmit()`);
    await browser.until(`document.querySelectorAll('#tools-local .tool-receipt').length >= 2`, 'tool query receipt');
    checked(true, 'ui_tool_query_reaches_server');
    await browser.send('Page.captureScreenshot', {format: 'png'}).then(r => fs.writeFile(path.join(input.output, 'tools.png'), Buffer.from(r.data, 'base64')));
    await navigate('/me', `document.body.innerText.includes('合成端到端账号') && !document.querySelector('#profile-status')?.textContent.includes('权限')`);
    await navigate('/settings/mcp', `Boolean(document.querySelector('#settings-list.mcp-workspace')) && document.body.innerText.includes('Office')`);
    await navigate('/community', `Boolean(document.querySelector('.tree-stage'))`);
    await navigate('/study', `document.querySelector('#study-sync-state')?.textContent !== '正在恢复账号会话…' && document.querySelector('#study-entry-detail') !== null`);
    report.study = await browser.evaluate(`({status:document.querySelector('#study-sync-state')?.textContent, detail:document.querySelector('#study-entry-detail')?.textContent,frameReady:Boolean(document.querySelector('#study-surface iframe'))})`);
    checked(report.study.frameReady, 'study_account_workspace_reachable');
    await browser.until(`document.querySelector('#study-surface iframe')?.contentDocument?.body?.classList.contains('app-ready')`, 'embedded study application ready');
    checked(true, 'study_frame_loaded_and_initialized');
    report.passed = true;
  } catch (error) {
    report.failure = error.message;
    report.lastPage = await browser.evaluate(`({path:location.pathname,title:document.title,text:document.body.innerText.slice(0,1400),chatStatus:document.querySelector('#chat-status')?.textContent,requests:window.__e2eFailedRequests,errors:window.__e2eErrors || []})`).catch(() => ({}));
    await browser.send('Page.captureScreenshot', {format: 'png'}).then(r => fs.writeFile(path.join(input.output, 'failure.png'), Buffer.from(r.data, 'base64'))).catch(() => {});
  } finally {
    browser.close();
    await fs.writeFile(path.join(input.output, 'browser-report.json'), JSON.stringify(report, null, 2));
  }
  console.log(JSON.stringify({passed: report.passed, checks: report.checks.length, failure: report.failure}));
  process.exitCode = report.passed ? 0 : 1;
})().catch(error => { console.error(error.name + ': ' + error.message); process.exitCode = 1; });
