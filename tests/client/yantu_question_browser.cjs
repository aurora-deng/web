/* Real browser verification with a disposable Yantu instance and synthetic questions. */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const {createInterface} = require('node:readline');
const { launch, until } = require('../project/edge_loopback.cjs');

async function verifyHostedDraft(root, run, photoPath, draftPath) {
  const data = path.join(run, 'hosted-data');
  await fs.mkdir(data);
  const child = spawn('python', ['-B', 'tests/client/yantu_account_workspace_test.py',
    '--serve', '--work-dir', data, '--port', '0'], {cwd:root, windowsHide:true, stdio:['pipe','pipe','inherit']});
  const exited = new Promise(resolve => child.once('exit', resolve));
  const lines = createInterface({input:child.stdout});
  let browser, descriptor;
  lines.once('line', line => { descriptor = JSON.parse(line); });
  try {
    const {url} = await until(() => {
      if (child.exitCode !== null) throw new Error('Hosted test gateway stopped');
      return descriptor;
    }, 'hosted test gateway');
    browser = await launch(path.join(run, 'hosted-profile'), 'about:blank');
    await browser.command('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    const cookie = await browser.command('Network.setCookie', {
      name:'phase11_session', value:'synthetic_account7_device1', url, httpOnly:true
    });
    assert.equal(cookie.success, true);
    await browser.command('Page.navigate', {url:url + '/phase11/study/'});
    const inStudy = code => browser.evaluate(`document.querySelector('#study-surface iframe')?.contentWindow.eval(${JSON.stringify(code)})`);
    await until(() => inStudy("Boolean(document.querySelector('#questionImportDialog'))"), 'authenticated account workspace');
    await browser.evaluate(`document.querySelector('[data-study-view=resources]').click()`);
    await until(() => inStudy("document.body.dataset.view === 'resources'"), 'hosted section navigation');
    assert.equal(await browser.evaluate("new URL(location.href).searchParams.get('view')"), 'resources');
    await browser.evaluate(`document.querySelector('[data-theme-toggle]').click()`);
    await until(() => inStudy("document.documentElement.dataset.wxTheme === 'light'"), 'hosted theme bridge');
    await inStudy(`(async () => {
      await Workspace.put('subjects', {id:'photo-test-subject', name:'合成题库', maximum:100});
      window.fixtureRequests = [];
      const request = PrepLocal.jsonRequest;
      PrepLocal.jsonRequest = function (route, body, options) {
        if (route === '/api/workspace/question-panel') {
          fixtureRequests.push({action:body.action,
            containsOriginal:'photo' in body.args || 'photoHash' in body.args || Boolean(body.args.draft?.photoHash)});
        }
        return request.call(this, route, body, options);
      };
      document.querySelector('.nav-item[data-view="practice"]').click();
      [...document.querySelectorAll('#view-practice header button')]
        .find(node => node.textContent.trim() === '导入题目').click();
    })()`);
    const photo = (await fs.readFile(photoPath)).toString('base64');
    const draft = await fs.readFile(draftPath, 'utf8');
    await inStudy(`(() => {
      const select = (selector, content, name, type) => {
        const field = document.querySelector(selector);
        const transfer = new DataTransfer();
        transfer.items.add(new File([content], name, {type}));
        field.files = transfer.files;
        field.dispatchEvent(new Event('change', {bubbles:true}));
      };
      select('#questionDraftFile', ${JSON.stringify(draft)}, 'draft.json', 'application/json');
      select('#questionPhoto', Uint8Array.from(atob(${JSON.stringify(photo)}), value => value.charCodeAt(0)), 'source.png', 'image/png');
    })()`);
    await until(() => inStudy(`document.querySelector('#questionPhotoPreview').naturalWidth > 0 &&
      document.querySelector('#questionDraftRows [name=content]')?.value.includes('照片题复核')`), 'actual local OCR draft and original preview');
    assert.equal(await inStudy("document.querySelector('#questionReadPhoto').hidden"), true);
    await inStudy(`document.querySelector('#questionDraftRows [name=subjectId]').value = 'photo-test-subject';
      document.querySelector('#questionImportCheck').click()`);
    await until(() => inStudy("!document.querySelector('#questionImportConfirm').disabled"), 'hosted archive preview');
    assert.equal(await inStudy('state.questionBank.length'), 0);
    await inStudy("document.querySelector('#questionImportConfirm').click()");
    await until(() => inStudy('state.questionBank.length === 1'), 'current account archive');
    assert.equal(await inStudy('state.questionBank[0].files.length'), 0);
    assert.deepEqual(await inStudy('fixtureRequests'), [
      {action:'import-preview', containsOriginal:false}, {action:'import-confirm', containsOriginal:false}
    ]);
    await browser.evaluate("document.querySelector('[data-study-shortcut=assistant]').click()");
    await until(()=>inStudy("document.querySelector('#view-assistant')?.dataset.xiaoyanState==='ready'"),'shared study XiaoYan surface',25000);
    assert.equal(await inStudy("Boolean(document.querySelector('#view-assistant .assistant-inspector'))"),true);
    await inStudy("document.querySelector('.v5-legacy-assistant').click()");
    assert.equal(await inStudy("document.querySelector('.v5-study-xiaoyan').hidden"),true);
    await inStudy("document.querySelector('.v5-legacy-assistant').click()");
    assert.equal(await inStudy("document.querySelector('.v5-study-xiaoyan').hidden"),false);
    const image=await browser.command('Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(run,'hosted-xiaoyan.png'),Buffer.from(image.data,'base64'));
  } catch(error) {
    if(browser){const detail=await browser.evaluate(`({outer:document.body.innerText.slice(0,600),frame:document.querySelector('#study-surface iframe')?.contentDocument?.querySelector('#view-assistant')?.innerText.slice(0,1800),environment:document.querySelector('#study-surface iframe')?.contentWindow.YantuEnvironment?.hosted})`).catch(()=>null);await fs.writeFile(path.join(run,'hosted-failure.json'),JSON.stringify({error:error.message,detail,exceptions:browser.exceptions},null,2));}
    throw error;
  } finally {
    await browser?.close();
    lines.close();
    child.stdin.end();
    await exited;
  }
}

async function main() {
  const root = path.resolve(__dirname, '../..');
  const folder = path.join(root, 'build-model-output-check');
  await fs.mkdir(folder, {recursive:true});
  const run = await fs.mkdtemp(path.join(folder, 'edge-yantu-'));
  const reservation = net.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const url = 'http://127.0.0.1:' + port;
  const downloads = path.join(run, 'downloads');
  const draftPath = path.join(downloads, 'yantu-question-draft.json');
  const photoPath = path.join(run, 'source.png');
  await fs.mkdir(downloads);
  const service = spawn('python', ['-B', '-m', 'client.yantu.LocalWorkspace.LocalWorkspace',
    '--data-dir', path.join(run, 'data'), '--port', String(port)], {cwd:root, windowsHide:true, stdio:'ignore'});
  let browser;
  const checks = [];
  try {
    await until(async () => {
      if (service.exitCode !== null) throw Error('Yantu process stopped before startup');
      return (await fetch(url + '/api/health').catch(() => null))?.ok;
    }, 'Yantu health');
    browser = await launch(path.join(run, 'profile'), url);
    await browser.command('Browser.setDownloadBehavior', {behavior:'allow', downloadPath:downloads});
    const evaluate = (fn, ...args) => browser.evaluate('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
    const waitFor = (fn, description, limit) => until(() => evaluate(fn), description, limit);
    const click = (selector, index = 0) => evaluate((value, position) => document.querySelectorAll(value)[position].click(), selector, index);
    const set = (selector, value) => evaluate((key, text) => {
      const input = document.querySelector(key);
      input.value = text;
      input.dispatchEvent(new Event('input', {bubbles:true}));
    }, selector, value);
    await waitFor(() => document.querySelector('#questionImportDialog'), 'local authenticated workspace');
    await evaluate(async () => {
      await Workspace.put('subjects', {id:'test-cs', name:'计算机', maximum:100});
      await Workspace.put('papers', {id:'test-original', title:'合成原试卷', subjectId:'test-cs', year:2026});
      await Workspace.put('knowledgeTopics', {id:'test-topic', name:'进程', aliases:[]});
      await Workspace.put('questionSets', {id:'legacy-test', title:'旧版本题组', createdAt:'2026-01-01',
        items:[{id:'legacy-1', sourceId:'legacy-source', title:'旧题', content:'遗留数据的打印题干', subjectId:'test-cs',
          solution:'旧解答', knowledgeIds:[], anchors:[], files:[], hints:[]}]});
    });
    await click('.nav-item[data-view="practice"]');
    const openImport = () => evaluate(() => [...document.querySelectorAll('#view-practice header button')]
      .find(item => item.textContent.trim() === '导入题目').click());
    const openPaper = () => evaluate(() => [...document.querySelectorAll('#view-practice header button')]
      .find(item => item.textContent.trim() === '自动组卷').click());
    const paperFields = () => evaluate(() => {
      const form = document.querySelector('#questionPaperForm');
      form.elements.subjectId.value = 'test-cs';
      form.elements.subjectId.dispatchEvent(new Event('change', {bubbles:true}));
    });
    await openImport();
    await set('#questionPaste', '撤销试题');
    await click('#questionUsePaste');
    await set('#questionDraftRows [name=subjectId]', 'test-cs');
    await click('#questionImportCheck');
    await waitFor(() => !document.querySelector('#questionImportConfirm').disabled, 'text preview');
    await click('#questionImportCancel');
    assert.equal(await evaluate(() => state.questionBank.length), 0);
    checks.push('preview and cancel leave the bank empty');

    const photoResults = [];
    for (const blurred of [false, true]) {
      await openImport();
      await evaluate(async opaque => {
        const canvas = document.createElement('canvas');
        canvas.width = 1100;
        canvas.height = 330;
        const drawing = canvas.getContext('2d');
        drawing.fillStyle = 'white';
        drawing.fillRect(0, 0, canvas.width, canvas.height);
        drawing.fillStyle = opaque ? '#eee' : 'black';
        drawing.filter = opaque ? 'blur(14px)' : 'none';
        drawing.font = '52px Arial';
        drawing.fillText('1. What is a process?', 35, 100);
        drawing.fillText('2. Explain thread scheduling.', 35, 192);
        const file = new File([await new Promise(resolve => canvas.toBlob(resolve))], 'fixture.png', {type:'image/png'});
        const transfer = new DataTransfer();
        transfer.items.add(file);
        const picker = document.querySelector('#questionPhoto');
        picker.files = transfer.files;
        picker.dispatchEvent(new Event('change', {bubbles:true}));
      }, blurred);
      await click('#questionReadPhoto');
      await waitFor(() => !!document.querySelector('#questionDraftRows fieldset'), 'local OCR or manual correction fallback', 40000);
      photoResults.push(await evaluate(() => [...document.querySelectorAll('#questionDraftRows [name=content]')]
        .map(input => input.value).filter(Boolean).length));
      if (!blurred) {
        await set('#questionDraftRows [name=content]', '照片题复核（图形和公式以原图为准）');
        await set('#questionDraftRows [name=subjectId]', 'test-cs');
        await set('#questionDraftRows [name=sourcePaperId]', 'test-original');
        await set('#questionDraftRows [name=questionType]', '单选');
        await set('#questionDraftRows [name=options]', 'A. 进程\nB. 线程');
        await set('#questionDraftRows [name=knowledgeIds]', 'test-topic');
        await click('#questionDraftRows input[value=mistakes]');
        await click('#questionDraftRows input[value=notes]');
        while (await evaluate(() => document.querySelectorAll('#questionDraftRows fieldset').length) > 1) {
          await evaluate(() => [...document.querySelectorAll('#questionDraftRows fieldset:last-child button')]
            .find(item => item.textContent.trim() === '从草稿移除').click());
        }
        await click('#questionExportDraft');
        await until(async () => (await fs.stat(draftPath).catch(() => null))?.size > 0, 'local OCR draft download');
        const original = await evaluate(async () => Array.from(new Uint8Array(
          await document.querySelector('#questionPhoto').files[0].arrayBuffer())));
        await fs.writeFile(photoPath, Buffer.from(original));
        await click('#questionImportCheck');
        await waitFor(() => !document.querySelector('#questionImportConfirm').disabled, 'photo archive preview');
        await click('#questionImportConfirm');
        await waitFor(() => state.questionBank.length === 1 && !document.querySelector('#questionImportDialog').open, 'photo archive');
        assert.equal(await evaluate(() => new Set([state.questionBank[0], state.mistakes[0], state.notes[0]]
          .map(item => item.files[0].id)).size), 1);
      } else await click('#questionImportCancel');
    }
    assert.deepEqual(photoResults, [2, 0]);
    checks.push('clear and blurred pictures, manual review, and one original shared across all three collections');

    await openImport();
    await set('#questionPaste', '新题：调度策略');
    await click('#questionUsePaste');
    await set('#questionDraftRows [name=subjectId]', 'test-cs');
    await set('#questionDraftRows [name=options]', 'A. 先来先服务\nB. 时间片轮转');
    await set('#questionDraftRows [name=sourcePaperId]', 'test-original');
    await set('#questionDraftRows [name=questionType]', '单选');
    await click('#questionImportCheck');
    await waitFor(() => !document.querySelector('#questionImportConfirm').disabled, 'second import preview');
    await click('#questionImportConfirm');
    await waitFor(() => state.questionBank.length === 2 && !document.querySelector('#questionImportDialog').open, 'second imported item');
    for (let index = 0; index < 2; index++) {
      await openPaper();
      await paperFields();
      await waitFor(() => document.querySelector('#questionPaperStatus').textContent.includes('沿用'), 'history defaults');
      await set('#questionPaperForm [name=count]', '1');
      await click('#questionPaperCheck');
      await waitFor(() => !document.querySelector('#questionPaperConfirm').disabled, 'paper preview');
      assert.match(await evaluate(() => document.querySelector('#questionPaperStatus').textContent), /近期补题 0 道/);
      await click('#questionPaperConfirm');
      await waitFor(() => !document.querySelector('#questionPaperDialog').open, 'paper confirmation');
    }
    assert.equal(await evaluate(() => new Set(state.questionSets.filter(group => group.id !== 'legacy-test')
      .flatMap(group => group.items.map(item => item.bankId))).size), 2);
    await openPaper();
    await paperFields();
    await waitFor(() => document.querySelector('#questionPaperStatus').textContent.includes('沿用'), 'latest defaults');
    await set('#questionPaperForm [name=count]', '3');
    await click('#questionPaperCheck');
    await waitFor(() => !document.querySelector('#questionPaperConfirm').disabled, 'reused preview');
    assert.match(await evaluate(() => document.querySelector('#questionPaperStatus').textContent), /近期补题 2 道。.*缺 1 道/);
    await click('#questionPaperCancel');
    checks.push('two confirmed consecutive papers avoid repetition, then show fallback and shortage');

    await evaluate(async () => {
      state.mistakes.push(
        {id:'review-overdue', title:'最早到期的合成错题', content:'过去', mastery:'review', nextReview:'2000-01-01'},
        {id:'review-future', title:'未来的合成错题', content:'未来', mastery:'review', nextReview:'2099-12-31'},
        {id:'review-mastered', title:'已掌握的合成错题', content:'已掌握', mastery:'mastered', nextReview:'2000-01-01'},
      );
      saveState(); await PrepLocal.flush();
    });
    await click('.nav-item[data-view="mistakes"]');
    await click('[data-col=mistakes] [data-action=review-due]');
    await waitFor(() => document.getElementById('studyDetail')?.open, 'due review dialog');
    assert.equal(await evaluate(() => document.getElementById('studyDetailTitle').textContent), '最早到期的合成错题');
    assert.equal(await evaluate(() => document.getElementById('studyDetailPosition').textContent), '1 / 2');
    const suggested = await evaluate(() => document.getElementById('studyNextReview').value);
    assert(suggested > await evaluate(() => PrepLocal.dateText(PrepLocal.nowDate())));
    await evaluate(() => StudyLibrary.rate('review'));
    assert.equal(await evaluate(() => state.mistakes.find(row => row.id === 'review-overdue').nextReview), suggested);
    await evaluate(() => StudyLibrary.rate('mastered'));
    await evaluate(() => StudyLibrary.restartReview());
    assert.match(await evaluate(() => document.getElementById('studyDetailBody').textContent), /已到本组末尾/);
    await evaluate(() => document.getElementById('studyDetail').close());
    checks.push('due review sorts overdue first, skips future and mastered, and schedules rated records');

    await evaluate(() => PracticeWorkspace.printSet('legacy-test'));
    await waitFor(() => document.querySelector('#practicePrintPreview iframe')?.contentDocument?.body?.textContent.includes('遗留数据的打印题干'), 'legacy paper print view');
    await click('#practicePrintCancel');
    await evaluate(() => PracticeWorkspace.startSet('legacy-test'));
    assert.equal(await evaluate(() => Workspace.el('practiceDialog')?.open), false);
    const activeSet=await evaluate(()=>state.questionSets.find(row=>row.id!=='legacy-test').id);
    await evaluate(id => PracticeWorkspace.startSet(id),activeSet);
    await waitFor(() => Workspace.el('practiceDialog')?.open && Boolean(PracticeWorkspace.debug()), 'original-paper choice practice');
    assert.equal(await evaluate(()=>document.querySelectorAll('#practiceDialog [data-v5-answer] input[type=radio]').length),2);
    await click('#practiceInterrupt');
    await click('.nav-item[data-view="exam-sessions"]');
    await click('#view-exam-sessions .workspace-actions button');
    await set('#examCreateForm [name=source]', 'questionSets:'+activeSet);
    await click('#examPrepare');
    await click('#examCreateForm button[type=submit]');
    await until(() => evaluate(id => Workspace.el('examSessionDialog')?.open && state.examSessions.some(row => row.setId === id),activeSet), 'original-paper choice exam session');
    checks.push('legacy written questions still print; only linked original-paper choices enter online practice and exams');
    assert.deepEqual(browser.exceptions, []);
    await verifyHostedDraft(root, run, photoPath, draftPath);
    checks.push('hosted study mounts the shared XiaoYan UI and retains access to legacy study history');
    checks.push('real Windows OCR draft enters the hosted account workflow and the original stays in browser preview');
    const report = {passed:true, checks, photoRecognizedRows:photoResults, browser:await evaluate(() => navigator.userAgent)};
    const reportPath = path.join(run, 'browser-yantu.json');
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
    console.log(reportPath, JSON.stringify(report));
  } catch (error) {
    if (browser) {
      const statuses = await browser.evaluate(`[...document.querySelectorAll('.question-workspace [role=status]')]
        .map(node => node.textContent).filter(Boolean)`).catch(() => []);
      const syncError = await browser.evaluate('window.PrepLocal?.diagnostics().lastError').catch(() => '');
      console.error(JSON.stringify({statuses, syncError, browserExceptions:browser.exceptions}));
    }
    throw error;
  } finally {
    await browser?.close();
    if (service.exitCode === null) service.kill();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
