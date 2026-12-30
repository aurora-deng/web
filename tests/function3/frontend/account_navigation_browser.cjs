const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { mkdir, mkdtemp, writeFile } = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const root = path.resolve(__dirname, '../../..');
const site = path.join(root, 'frontend/phase11');
const browserPath = process.env.CHAT_TEST_BROWSER ||
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const recordLoginFrames = `<script>
  window.visibleLoginFrames = 0;
  function record() {
    if (document.getElementById('auth-panel')?.getClientRects().length) window.visibleLoginFrames++;
    requestAnimationFrame(record);
  }
  requestAnimationFrame(record);
</script>`;

async function until(read, description) {
  for (let attempts = 0; attempts < 150; attempts++) {
    const value = await read();
    if (value) return value;
    await wait(80);
  }
  throw new Error('Timed out waiting for ' + description);
}

async function openBrowser(profile) {
  const browser = spawn(browserPath, [
    '--headless=new', '--inprivate', '--disable-sync', '--disable-gpu', '--disable-background-networking', '--no-first-run',
    '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  const file = path.join(profile, 'DevToolsActivePort');
  let wire;
  try {
    const port = await until(() => existsSync(file) && readFileSync(file, 'utf8').split(/\r?\n/)[0], 'DevTools port');
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    wire = new WebSocket((targets.find(target => target.type === 'page' && target.url==='about:blank')||targets.find(target => target.type === 'page')).webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      wire.addEventListener('open', resolve, { once: true });
      wire.addEventListener('error', reject, { once: true });
    });
  } catch (error) {
    browser.kill();
    throw error;
  }
  let serial = 0;
  const pending = new Map();
  wire.addEventListener('message', event => {
    const response = JSON.parse(event.data);
    pending.get(response.id)?.(response);
    pending.delete(response.id);
  });
  const send = (method, params = {}) => new Promise(resolve => {
    const id = ++serial;
    pending.set(id, resolve);
    wire.send(JSON.stringify({ id, method, params }));
  }).then(response => {
    if (response.error) throw new Error(response.error.message);
    return response.result;
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  return {
    send, evaluate,
    until: (expression, description) => until(() => evaluate(expression).catch(() => false), description),
    close() { wire.close(); browser.kill(); },
  };
}

async function run() {
  let sessionStatus = 200;
  let account = '7';
  let audience = 'friends';
  let follows = false;
  let readingFollowedFeed = false;
  const hiddenTopics = new Set();
  const scope = 'a'.repeat(32);
  const studyUrl = '/api/study/' + scope + '/';
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const route = ({'/chat':'/phase11/','/community':'/phase11/tree/',
      '/me':'/phase11/profile/','/assistant':'/phase11/assistant/',
      '/study':'/phase11/study/','/career':'/phase11/jobs/','/tools':'/phase11/tools/'})[url.pathname] || url.pathname;
    const json = (status, data) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(data));
    };
    if (route.startsWith('/phase11/')) {
      const name = path.resolve(site, route.slice('/phase11/'.length), route.endsWith('/') ? 'index.html' : '');
      if (!name.startsWith(site + path.sep) || !existsSync(name)) return json(404, {});
      response.writeHead(200, { 'Content-Type': types[path.extname(name)] ?? 'application/octet-stream' });
      if (route === '/phase11/') return response.end(readFileSync(name, 'utf8').replace('<head>', '<head>' + recordLoginFrames));
      return response.end(readFileSync(name));
    }
    if (route === '/api/me') {
      const status = sessionStatus;
      await wait(600);
      return json(status, status === 200 ? { user: { id: account, displayName: 'Fixture' }, csrfToken: 'synthetic' } : {});
    }
    if (route === '/api/tree/posts') {
      readingFollowedFeed = url.searchParams.get('following') === 'true';
      return json(200, { posts: [], total: 0, next: null });
    }
    if (route === '/api/tree/ranking') return json(200, { entries: [] });
    if (route === '/api/search/hot') return json(200, {
      refreshedAt:Date.UTC(2026, 11, 3), stale:false,
      items:hiddenTopics.has(account) ? [] : [{categoryId:'5', name:'系统开发', rank:1, heatTenths:'90'}],
    });
    if (route === '/api/search/negative') {
      assert.equal(request.headers['x-csrf-token'], 'synthetic');
      hiddenTopics.add(account);
      return json(200, { hidden:true });
    }
    if (route === '/api/tree/categories') return json(200, [{id:'5', name:'系统开发'}]);
    if (route === '/api/users/search') return json(200, { items:[{id:'12', displayName:'Synthetic peer'}], nextCursor:'0' });
    if (route === '/api/me/direct-message-privacy') {
      if (request.method === 'PATCH') {
        assert.equal(request.headers['x-csrf-token'], 'synthetic');
        let body = '';
        for await (const chunk of request) body += chunk;
        audience = JSON.parse(body).audience;
      }
      return json(200, { audience });
    }
    if (route === '/api/follows') return json(200, { items: follows ? [{
      id:'9', username:'peer', displayName:'Fixture peer', following:true, follower:true,
    }] : [], nextCursor:'0' });
    if (route === '/api/follows/9') {
      assert.equal(request.headers['x-csrf-token'], 'synthetic');
      follows = request.method === 'POST';
      return json(200, { ok:true });
    }
    if (route === '/api/me/notification-settings') return json(200, { soundEnabled: false });
    if (route === '/api/study/session') return json(200, { accountId: '7', scope, url: studyUrl });
    if (route === studyUrl) {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      return response.end('<title>Study fixture</title>');
    }
    if (route === '/api/local/session/info') return json(404, {});
    return json(200, []);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const builds = path.join(root, 'build-function3');
  await mkdir(builds, { recursive: true });
  let browser;
  try {
    const report = await mkdtemp(path.join(builds, 'account-navigation-edge-'));
    browser = await openBrowser(path.join(report, 'profile'));
    const { send, evaluate, until: check } = browser;
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await send('Page.navigate', { url: origin + '/phase11/tree/#feed' });
    const chat = `document.querySelector('#nebula-navigation .workspace-top-messages')`;
    await check(`${chat}?.getAttribute('aria-label') === '消息' && document.body.dataset.treeView === 'feed'`, 'chat link');
    assert(await evaluate(`document.querySelector('.workspace-desktop [data-nav-page=tree]').textContent.includes('广场')`));
    await check(`document.querySelector('.workspace-sidebar').getBoundingClientRect().width === 240`, 'desktop sidebar');
    await evaluate(`document.querySelector('[data-action=sidebar]').click()`);
    await check(`document.querySelector('.workspace-sidebar').getBoundingClientRect().width === 72`, 'collapsed desktop sidebar');
    await evaluate(`document.querySelector('[data-action=sidebar]').click()`);
    await check(`document.querySelector('.workspace-sidebar').getBoundingClientRect().width === 240`, 'expanded desktop sidebar');
    await check(`document.querySelector('.workspace-account')?.title==='个人主页'`, 'desktop account ready');
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'k', ctrlKey:true, bubbles:true, cancelable:true}))`);
    await check(`document.querySelector('.workspace-search-preview:not([hidden])')?.textContent.includes('系统开发')`, 'desktop hot topic preview');
    await evaluate(`document.querySelector('.workspace-search input').blur()`);
    const turn = `(() => {
      scrollTo({top:document.documentElement.scrollHeight, behavior:'instant'});
      for (let index = 0; index < 2; index++) {
        document.body.dispatchEvent(new WheelEvent('wheel', { deltaY: 110, bubbles: true, cancelable: true }));
      }
      return document.querySelector('.community-main').getAnimations().some(animation =>
        animation.playState === 'running' && animation.effect.getKeyframes().some(frame =>
          Number(frame.opacity) >= .88 && Number(frame.opacity) < 1));
    })()`;
    const animating = await evaluate(turn);
    assert.equal(animating, true, JSON.stringify(await evaluate(`({view:document.body.dataset.treeView,
      distance:document.documentElement.scrollHeight - scrollY - innerHeight,
      dialog:Boolean(document.querySelector('dialog[open]')), active:getComputedStyle(document.querySelector('.community-main')).display})`)));
    await check(`document.body.dataset.treeView === 'rank' && !document.querySelector('.community-main').hasAttribute('aria-busy')`, 'wheel transition');
    await evaluate(`${chat}.click()`);
    const isChatReady = `['/phase11/','/chat'].includes(location.pathname) && document.getElementById('chat-panel')?.hidden === false`;
    await check(isChatReady, 'authorized chat');
    assert.equal(await evaluate('window.visibleLoginFrames'), 0);
    await evaluate(`document.querySelector('[data-action=settings]').click()`);
    await check(`document.querySelector('.workspace-drawer').open && new URLSearchParams(location.search).get('drawer') === 'settings'`, 'settings history');
    await evaluate(`document.querySelector('[data-message-privacy]').open = true`);
    await check(`document.querySelector('[name=audience]').value === 'friends' && !document.querySelector('[name=audience]').disabled`, 'read direct message privacy');
    await evaluate(`document.querySelector('[name=audience]').value = 'followers'; document.querySelector('[data-message-privacy] form').requestSubmit()`);
    await check(`document.querySelector('[data-message-privacy] [role=status]').textContent.includes('已保存')`, 'write direct message privacy');
    assert.equal(audience, 'followers');
    await evaluate('history.back()');
    await check(`!document.querySelector('.workspace-drawer').open && ['/phase11/','/chat'].includes(location.pathname)`, 'back closes drawer');
    await evaluate(`document.getElementById('show-friends').click()`);
    await check(`document.getElementById('follow-status').textContent.includes('还没有')`, 'empty follows');
    await evaluate(`document.querySelector('#follow-form input').value = '9'; document.getElementById('follow-form').requestSubmit()`);
    await check(`document.getElementById('follow-list').textContent.includes('互相关注')`, 'reciprocal follows');
    await evaluate(`document.querySelector('#follow-list button').click()`);
    await check(`document.getElementById('follow-status').textContent.includes('还没有')`, 'unfollow');
    assert.equal(follows, false);
    await evaluate(`document.querySelector('#friend-dialog [data-close-dialog]').click()`);
    await check(`!document.getElementById('friend-dialog').open`, 'close contacts');
    await send('Page.navigate', { url: origin + '/phase11/search/' });
    await check(`document.getElementById('community-hot-list')?.textContent.includes('系统开发')`, 'ranked search landing');
    await evaluate(`document.getElementById('community-hot-list').querySelector('button').click()`);
    await check(`document.getElementById('community-hot-list').textContent.includes('当前没有')`, 'personal hot topic dismissal');
    await evaluate(`document.getElementById('community-search-text').value='系统'; document.getElementById('community-search-form').requestSubmit()`);
    await check(`document.getElementById('community-search-result-list').textContent.includes('没有匹配')`, 'post search empty state');
    await evaluate(`document.querySelector('[data-result=topic]').click()`);
    await check(`document.getElementById('community-search-result-list').textContent.includes('系统开发')`, 'topic results from real domain contract');
    await evaluate(`document.querySelector('[data-result=user]').click()`);
    await check(`document.getElementById('community-search-result-list').textContent.includes('Synthetic peer')`, 'user results from directory contract');
    await evaluate(`document.getElementById('community-search-cancel').click()`);
    await check(`document.getElementById('community-search-history-list').textContent.includes('系统')`, 'local search history');
    await evaluate(`document.getElementById('community-search-clear').click()`);
    await check(`document.getElementById('community-search-history').hidden`, 'clear local search history');
    await send('Page.navigate', {url:origin + '/phase11/jobs/'});
    await check(`Boolean(document.querySelector('script[src*="JobsWorkspace.js"]'))`, 'job workspace loaded');
    await evaluate(`import(document.querySelector('script[src*="JobsWorkspace.js"]').src).then(()=>true)`);
    await evaluate(`(() => {
      const fixture={version:1,jobs:[
        {title:'系统实习',company:'合成单位',city:'成都',salary:'260-300元/天',description:'系统调试与单元测试'},
        {title:'云工程师',company:'合成单位',city:'南京',salary:'20-30K',description:'云环境运维'}
      ]};
      const transfer=new DataTransfer();
      transfer.items.add(new File([JSON.stringify(fixture)],'fixture.json'));
      const input=document.getElementById('jobs-backup');
      input.files=transfer.files;
      input.dispatchEvent(new Event('change'));
    })()`);
    await check(`/^(已在本页读取|导入失败)/.test(document.getElementById('jobs-import-status').textContent)`, 'parse fixture job backup');
    const importStatus = await evaluate(`document.getElementById('jobs-import-status').textContent`);
    assert(importStatus.startsWith('已在本页读取'), importStatus);
    assert.equal(await evaluate(`document.getElementById('jobs-list').querySelectorAll('article').length`), 2);
    await evaluate(`(() => {const filter=document.getElementById('jobs-salary-filter'); filter.value='day'; filter.dispatchEvent(new Event('change'));})()`);
    await check(`document.getElementById('jobs-list').querySelectorAll('article').length===1 && document.getElementById('jobs-list').textContent.includes('系统实习')`, 'comparison only within salary unit');
    await evaluate(`document.querySelector('.job-card button').click()`);
    await check(`document.getElementById('job-detail').open && document.getElementById('job-detail-description').textContent==='系统调试与单元测试'`, 'job detail opens with imported content');
    await evaluate(`document.getElementById('job-detail-close').click()`);
    await check(`!document.getElementById('job-detail').open`, 'close job detail');
    await evaluate(`document.querySelector('#nebula-navigation nav a[data-nav-page="study"]').click()`);
    await check(`(() => {const raw=document.querySelector('#study-surface iframe')?.getAttribute('src');
      if(!raw)return false;const entry=new URL(raw,location.origin);return entry.origin===location.origin &&
      entry.pathname==='${studyUrl}' && entry.searchParams.get('view')==='overview' && entry.searchParams.get('embed')==='v5';})()`, 'identity-bound study');
    await evaluate(`${chat}.click()`);
    await check(isChatReady, 'authorized chat from study');
    assert.equal(await evaluate('window.visibleLoginFrames'), 0);
    sessionStatus = 503;
    await send('Page.reload', {});
    await check(`document.getElementById('account-check-retry')?.getClientRects().length`, 'retry state');
    assert.equal(await evaluate('window.visibleLoginFrames'), 0);
    sessionStatus = 401;
    await evaluate(`document.getElementById('account-check-retry').click()`);
    await check(`document.getElementById('auth-panel')?.getClientRects().length`, 'anonymous login');
    sessionStatus = 200;
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.navigate', { url: origin + '/phase11/tree/#feed' });
    await check(`document.querySelector('.community-main') && document.body.dataset.treeView === 'feed'`, 'mobile feed');
    await wait(800);
    await evaluate(`document.querySelector('[data-feed-source=following]').click()`);
    await check(`document.getElementById('post-list').textContent.includes('你关注的人')`, 'following feed empty state');
    assert.equal(readingFollowedFeed, true);
    await evaluate(`document.querySelector('[data-feed-source=discover]').click()`);
    await check(`document.getElementById('post-list').textContent.includes('这里还没有故事')`, 'return to discovery feed');
    assert.equal(readingFollowedFeed, false);
    await evaluate(`(() => {
      document.getElementById('show-publish').click();
      const form = document.getElementById('publish-form');
      form.elements.body.value = '合成草稿正文';
      form.elements.publicConfirmed.checked = true;
      const buttons = form.querySelectorAll('.publisher-draft button');
      buttons[0].click();
      form.elements.body.value = '';
      buttons[1].click();
    })()`);
    assert.equal(await evaluate(`document.getElementById('publish-form').elements.body.value`), '合成草稿正文');
    assert.equal(await evaluate(`document.getElementById('publish-form').elements.publicConfirmed.checked`), false);
    await evaluate(`document.querySelector('#publish-dialog [data-close]').click()`);
    await check(`!document.getElementById('publish-dialog').open`, 'close publisher with draft');
    assert.equal(await evaluate(turn), false);
    await check(`document.body.dataset.treeView === 'rank'`, 'reduced-motion wheel transition');
    assert(await evaluate('document.documentElement.scrollWidth <= 390'));
    await send('Page.navigate', { url: origin + '/phase11/study/' });
    await check(`document.querySelector('#study-sections')?.hidden === false`, 'study section strip');
    const measurements = [];
    for (const width of [375, 390, 768, 1200, 1440]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await check(`innerWidth === ${width}`, 'responsive viewport');
      await check(`document.querySelector('.workspace-sidebar').getBoundingClientRect().width === ${width < 768 ? 0 : width < 1200 ? 72 : 240}`, 'responsive sidebar');
      const state = await evaluate(`(() => {
        const sidebar = document.querySelector('.workspace-sidebar').getBoundingClientRect();
        const topbar = document.querySelector('.workspace-topbar').getBoundingClientRect();
        const mobile = document.querySelector('.workspace-mobile-tabs');
        const linkCount = mobile.getClientRects().length ? mobile.querySelectorAll('a').length : 0;
        return { sidebar:sidebar.width, sidebarTop:sidebar.y, topbarStart:topbar.x,
          topbarVisible:document.querySelector('.workspace-topbar').getClientRects().length>0,
          mobileLinks:linkCount, pageWidth:document.documentElement.scrollWidth };
      })()`);
      assert.equal(state.sidebar, width < 768 ? 0 : width < 1200 ? 72 : 240);
      if(state.topbarVisible)assert.equal(state.topbarStart, state.sidebar);
      else assert(width>=768,'study only replaces the desktop global topbar');
      assert.equal(state.sidebarTop, 0);
      assert.equal(state.mobileLinks, width < 768 ? 4 : 0);
      assert(state.pageWidth <= width, `viewport overflow at ${width}`);
      const shot = await send('Page.captureScreenshot', { format:'png' });
      await writeFile(path.join(report, `study-${width}.png`), Buffer.from(shot.data, 'base64'));
      measurements.push({ width, ...state });
    }
    await evaluate(`document.querySelector('[data-action=sidebar]').click()`);
    const collapsed = await send('Page.captureScreenshot', { format:'png' });
    await writeFile(path.join(report, 'study-1440-collapsed.png'), Buffer.from(collapsed.data, 'base64'));

    await send('Page.navigate', { url: origin + '/phase11/read/' });
    await check(`document.querySelector('#reader-content')?.hidden === false`, 'authenticated bookshelf');
    await evaluate(`(() => {
      const source = new DataTransfer();
      source.items.add(new File(['# 第一章\\n\\n这是一段合成正文。\\n\\n# 第二章\\n\\n这是续读段落。'], '测试电子书.md'));
      const input = document.getElementById('reader-import');
      input.files = source.files;
      input.dispatchEvent(new Event('change'));
    })()`);
    await check(`document.getElementById('reader-title')?.textContent === '测试电子书'`, 'actual IndexedDB book import');
    await evaluate(`document.getElementById('reader-next').click()`);
    await check(`(async () => {
      const mod = await import('/phase11/shared/Reading/ShelfStore.js');
      const shelf = await mod.openShelf('7');
      try { return (await shelf.list())[0]?.progress.read?.chapter === 1; }
      finally { shelf.close(); }
    })()`, 'persisted second chapter');
    await send('Page.reload', {});
    await check(`document.getElementById('reader-article')?.textContent.includes('这是续读段落')`, 'restore reading progress');
    await evaluate(`(async () => {
      const {slot, dispose} = (()=>{const node=document.createElement('section'); document.body.append(node); return {slot:node,dispose:()=>node.remove()};})();
      try {
        const {extractReadableBlocks} = await import('/phase11/shared/Reading/ReadableContent.js');
        slot.dataset.readScope = 'body';
        slot.innerHTML = '<p data-read-block>正文'.replace('正文','正文'.repeat(400)) +
          '<nav>侧栏功能</nav><aside>推荐内容</aside></p>' +
          '<div class="comments">' + Array.from({length:20},(_,i)=>'<p data-read-block>评论者'+i+'</p>').join('') + '</div>';
        const lines=extractReadableBlocks(slot).map(x=>x.text).join('');
        return {len:lines.length,leak:/评论者|侧栏|推荐/.test(lines)};
      } finally { dispose(); }
    })()`).then(check => { assert.equal(check.len,800); assert.equal(check.leak,false); });
    await evaluate(`(async () => {
      const {readingFrames,createSentenceMarker} = await import('/phase11/shared/Reading/SentenceMarker.js');
      const node = document.createElement('article');
      node.dataset.readScope = 'body';
      node.innerHTML = '<p data-read-block>第一句。第二句🙂！第三句。</p><div class="comments"><p data-read-block>评论。</p></div>';
      document.body.append(node);
      const marker = createSentenceMarker();
      try {
        const frames = readingFrames(node);
        marker.show(frames[1]);
        const highlight = CSS.highlights.get('nebula-reading-sentence');
        return { count:frames.length, selected:[...highlight][0].toString() };
      } finally { marker.clear(); node.remove(); }
    })()`).then(result => { assert.deepEqual(result, {count:3, selected:'第二句🙂！'}); });
    await send('Page.navigate', { url: origin + '/phase11/study/' });
    await check(`document.querySelector('.continue-reading:not([hidden])')?.textContent.includes('测试电子书')`, 'cross-page continue reading');
    account = '8';
    await send('Page.navigate', { url: origin + '/phase11/read/' });
    await check(`document.getElementById('reader-books')?.textContent.includes('导入 TXT')`, 'separate account bookshelf');
    assert.equal(await evaluate(`document.getElementById('reader-books').textContent.includes('测试电子书')`), false);
    await writeFile(path.join(report, 'shell.json'), JSON.stringify({ passed:true, measurements }, null, 2));
    console.log(report);
  } finally {
    browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { openBrowser, until };
