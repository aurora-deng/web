/* Real Edge + real HTTP/account storage/native worker. Authority/data are synthetic. */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdir, mkdtemp, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { openBrowser, until } = require('./account_navigation_browser.cjs');

const root = path.resolve(__dirname, '../../..');
const worker = process.argv[2];
if (!worker) throw new Error('Supply the existing native worker executable');
const owner = 'fixture-owner-00000000', reviewer = 'fixture-reviewer-00000';
const prefix = '/api/private/agent-control/';
const q = suffix => `[data-note-${suffix}]`;
const button = name => `[data-note-action="${name}"]`;

async function host(unconfigured = false) {
  const child = spawn('python', ['tests/project/note_workflow_http_fixture.py', '--worker', path.resolve(worker),
    ...(unconfigured ? ['--unconfigured'] : [])], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let line = '', failure = '';
  child.stdout.on('data', data => { line += data; });
  child.stderr.on('data', data => { failure = (failure + data).slice(-2000); });
  try {
    const port = await until(() => {
      if (child.exitCode !== null) throw Error('Fixture host exited before ready: ' + failure);
      return line.includes('\n') && JSON.parse(line.split('\n')[0]).port;
    }, 'owned fixture HTTP host');
    return { child, url: 'http://127.0.0.1:' + port };
  } catch (error) { child.kill(); throw error; }
}

async function cookie(browser, url, value) {
  assert.equal((await browser.send('Network.setCookie', { name: 'phase11_session', value, url })).success, true);
}

async function open(browser, url, actor) {
  await cookie(browser, url, actor);
  await browser.send('Page.navigate', { url: url + '/phase11/agent-control/index.html' });
  await browser.until(`!!document.querySelector('${q('workflow')}') && !document.querySelector('${button('refresh')}').disabled`, 'note panel ready');
}

async function click(browser, selector) {
  await browser.until(`!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`, 'enabled ' + selector);
  await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
}

async function json(browser, route, body) {
  return browser.evaluate(`(async()=>{const r=await fetch(${JSON.stringify(prefix + route)}, {credentials:'same-origin',
    ${body === undefined ? '' : `method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':'fixture-csrf-00000000000000000000'},body:JSON.stringify(${JSON.stringify(body)}),`}
  });return {status:r.status,body:await r.json()};})()`);
}

async function run() {
  const base = path.join(root, 'build-function3/note-browser-contracts');
  await mkdir(base, { recursive: true });
  const directory = await mkdtemp(path.join(base, 'run-'));
  const evidence = { passed: false, authority: 'synthetic', data: 'synthetic', browser: 'real Edge', nativeWorker: true, checks: [] };
  const hosts = [], browsers = [];
  try {
    const active = await host(); hosts.push(active);
    const a = await openBrowser(path.join(directory, 'owner-profile')); browsers.push(a);
    const b = await openBrowser(path.join(directory, 'reviewer-profile')); browsers.push(b);
    await open(a, active.url, owner);
    assert.match(await a.evaluate(`document.querySelector('${q('source')}').textContent`), /Fixture material 7/);
    assert.equal(await a.evaluate(`document.querySelector('${q('source')}').textContent.includes('Fixture material 9')`), false);
    await a.evaluate(`document.querySelector('${q('title')}').value='Browser excerpt';document.querySelector('${q('title')}').dispatchEvent(new Event('input',{bubbles:true}))`);
    await click(a, button('prepare'));
    await a.until(`document.querySelector('${q('state')}').textContent.includes('草稿待确认')`, 'source excerpt draft');
    assert.match(await a.evaluate(`document.querySelector('${q('draft')}').textContent`), /Selected source 7/);
    assert.equal(await a.evaluate(`document.querySelector('${button('execute')}').disabled`), true);
    evidence.checks.push('own material excerpt and no unapproved save');
    await click(a, button('request'));
    await a.until(`document.querySelector('${q('state')}').textContent.includes('待审批')`, 'save request created');
    const runs = await json(a, 'note/list');
    assert.equal(runs.status, 200); assert.equal(runs.body.runs.length, 1);
    const runId = runs.body.runs[0].runId;
    await open(b, active.url, reviewer);
    await b.until(`!!document.querySelector('[aria-label="待审批资料摘录草稿"]')`, 'reviewer draft');
    assert.match(await b.evaluate(`document.querySelector('[aria-label="待审批资料摘录草稿"]').textContent`), /Selected source 7/);
    assert.equal(await b.evaluate(`document.querySelector('${q('draft')}').textContent.includes('Selected source 7')`), false);
    await b.evaluate(`Array.from(document.querySelectorAll('#proposals button')).find(x=>x.textContent==='批准').click()`);
    await b.until(`document.querySelector('#proposals').textContent.includes('已批准')`, 'separate reviewer approval');
    await click(a, button('refresh'));
    await a.until(`!document.querySelector('${button('execute')}').disabled`, 'approved save enabled');
    await click(a, button('execute'));
    await a.until(`document.querySelector('${q('state')}').textContent.startsWith('已保存')`, 'single atomic save');
    const saved = await json(a, 'note/status', { runId });
    assert.equal(saved.body.state, 'succeeded'); assert.ok(saved.body.receipt);
    const preparedTraceId=saved.body.traceId;
    assert.ok(saved.body.events.some(e=>e.phase==='prepare'));
    assert.ok(saved.body.events.some(e=>e.phase==='commit'));
    assert.equal(new Set(saved.body.events.map(e=>e.executionId)).size,2);
    const exported=await a.evaluate(`(async()=>{
      const module=await import('/phase11/shared/AgentRuntime/NoteWorkflowPanel.js');
      const row=(await fetch('${prefix}note/status',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':'fixture-csrf-00000000000000000000'},body:JSON.stringify({runId:${JSON.stringify(runId)}})}).then(r=>r.json()));
      row.events[0].secret='SYNTHETIC-EXCLUDED-CREDENTIAL';
      return module.noteWorkflowTrace(row);
    })()`);
    assert.ok(exported.traceEvents.length>0);assert.ok(exported.traceEvents.every(e=>e.ph==='i'&&e.args.traceId===preparedTraceId));
    for(const hidden of ['Selected source 7','Browser excerpt','SYNTHETIC-EXCLUDED-CREDENTIAL'])assert.equal(JSON.stringify(exported).includes(hidden),false);
    assert.equal(exported.otherData.processIdsAreLogical,true);
    evidence.checks.push('cross-process trace retains prepare/save and exports status only');
    const replay = await json(a, 'execute', { requestId: saved.body.approvalId });
    assert.equal(replay.body.state, 'succeeded');
    assert.deepEqual(await a.evaluate(`fetch('/fixture/counts').then(r=>r.json())`), { notes: 1 });
    evidence.checks.push('separate reviewer approval and duplicate execute saves once');
    await a.send('Page.reload', { ignoreCache: true });
    await a.until(`document.querySelector('${q('state')}')?.textContent.startsWith('已保存')`, 'restored server receipt');
    assert.equal((await json(a,'note/status',{runId})).body.traceId,preparedTraceId);
    assert.match(await a.evaluate(`document.querySelector('${q('trace')}').textContent`),/准备草稿/);
    assert.match(await a.evaluate(`document.querySelector('${q('trace')}').textContent`),/保存笔记/);
    assert.match(await a.evaluate(`document.querySelector('${q('draft')}').textContent`), /Browser excerpt/);
    assert.equal(await a.evaluate(`document.querySelector('${q('receipt')} a').getAttribute('href')`), '/study?view=resources');
    evidence.checks.push('page reload restores draft and receipt from server');
    await a.send('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:true });
    assert.equal(await a.evaluate(`document.querySelector('${q('workflow')}').scrollWidth<=document.querySelector('${q('workflow')}').clientWidth`), true);
    evidence.checks.push('note panel remains within a 390px simulated viewport');
    // Switch AFTER identity verification, immediately before the real note request.
    await a.evaluate(`window.noteFetch=window.fetch;window.fetch=async(...args)=>{
      if(String(args[0]).endsWith('/note/list')){
        window.notePaused=true;await new Promise(resolve=>{window.releaseNote=resolve});
        const reply=await window.noteFetch(...args);window.noteRaceStatus=reply.status;return reply;
      }return window.noteFetch(...args);
    }`);
    await click(a, button('refresh'));
    await a.until(`window.notePaused===true`, 'inflight ownership check');
    await cookie(a, active.url, reviewer);
    await a.evaluate(`window.releaseNote()`);
    await a.until(`document.querySelector('#control-workspace').hidden`, 'account switch fence');
    assert.equal(await a.evaluate('window.noteRaceStatus'),403);
    assert.equal(await a.evaluate(`!!document.querySelector('${q('workflow')}')`),false);
    await open(a, active.url, reviewer);
    assert.equal(await a.evaluate(`document.querySelector('${q('draft')}').textContent.includes('Selected source 7')`), false);
    assert.equal((await json(a, 'note/status', { runId })).status, 404); // Hide another account's run existence.
    evidence.checks.push('account switch fences old panel and denies foreign run');
    const disabled = await host(true); hosts.push(disabled);
    await open(a, disabled.url, owner);
    assert.equal(await a.evaluate(`document.querySelector('${button('prepare')}').disabled`), true);
    assert.match(await a.evaluate(`document.querySelector('${q('workflow')}').textContent`), /原生执行器未配置或校验失败/);
    evidence.checks.push('unconfigured runtime is visibly unavailable');
    evidence.passed = true;
    console.log(JSON.stringify({ passed: true, checks: evidence.checks }));
  } finally {
    for (const browser of browsers) browser.close();
    for (const server of hosts) server.child.kill();
    await writeFile(path.join(directory, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
