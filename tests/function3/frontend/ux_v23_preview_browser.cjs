const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const origin = 'http://127.0.0.1:18090';
const baseline = 'f79e74c06ccc0be2';
const candidate = process.argv[2];
assert.match(candidate, /^[a-f0-9]{16}$/);
const base = path.resolve('build-model-output-check', 'ux-v23-comparison');
const browserPath = process.env.CHAT_TEST_BROWSER;
assert(browserPath, 'Set CHAT_TEST_BROWSER to the installed Chromium browser');
const measurements = [];
const checks = [];

async function until(test, label, timeout = 12000) {
  const end = Date.now() + timeout;
  do {
    if (await test()) return;
    await delay(150);
  } while (Date.now() < end);
  throw new Error(label);
}

async function browserSession() {
  await fs.mkdir(base, { recursive: true });
  const directory = await fs.mkdtemp(path.join(base, 'edge-'));
  const child = spawn(browserPath, ['--headless=new', '--remote-debugging-port=0',
    '--disable-background-networking', '--no-first-run', '--no-default-browser-check',
    '--user-data-dir=' + directory, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let socket;
  try {
    let debugPort;
    await until(async () => {
      try { debugPort = (await fs.readFile(path.join(directory, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]; }
      catch { return false; }
      return /^\d+$/.test(debugPort);
    }, 'Isolated Edge debug endpoint did not start');
    const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
    socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('Browser control unavailable')), { once: true });
    });
    let sequence = 0;
    const pending = new Map();
    const errors = [];
    socket.addEventListener('message', event => {
      const result = JSON.parse(event.data);
      const waiter = pending.get(result.id);
      if (waiter) {
        pending.delete(result.id);
        clearTimeout(waiter.timer);
        if (result.error) waiter.reject(new Error('Browser command failed: ' + waiter.method));
        else waiter.resolve(result.result);
      } else if (result.method === 'Runtime.exceptionThrown') {
        errors.push(result.params.exceptionDetails.text);
      }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Browser command timed out: ' + method));
      }, 15000);
      pending.set(id, { resolve, reject, method, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const run = async (fn, ...args) => {
      const result = await send('Runtime.evaluate', {
        expression: '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')',
        awaitPromise: true, returnByValue: true,
      });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description
        ?.split('\n')[0] || 'Browser evaluation failed');
      return result.result.value;
    };
    const wait = (fn, label, ...args) => until(() => run(fn, ...args), label);
    const click = selector => run(selector => document.querySelector(selector).click(), selector);
    const navigate = async relative => {
      await send('Page.navigate', { url: origin + relative });
      await wait(value => location.pathname + location.search + location.hash === value &&
        document.readyState === 'complete', 'Navigation did not settle: ' + relative, relative);
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await navigate('/phase11/');
    const version = () => run(async () => (await (await fetch('/phase11/asset-manifest.json', { cache:'no-store' })).json()).version);
    assert([baseline, candidate].includes(await version()), '18090 is not a verified preview');
    const currentCsrf = () => run(async () => (await (await fetch('/api/me')).json()).csrfToken);
    const rpc = (method, route, data, status, token) => run(async (method, route, data, expected, token) => {
      const response = await fetch(route, { method, headers: {
        ...(data ? { 'Content-Type':'application/json' } : {}),
        ...(token ? { 'X-CSRF-Token':token } : {}),
      }, body: data ? JSON.stringify(data) : undefined });
      if (response.status !== expected) throw new Error(method + ' ' + route + ' returned ' + response.status);
      return response.json();
    }, method, route, data, status, token);
    const prefix = 'uxmatrix_' + randomBytes(5).toString('hex');
    const password = randomBytes(26).toString('base64url');

    async function login(index) {
      const result = await rpc('POST', '/api/auth/login', {username:prefix + index,password}, 200);
      return {id:String(result.user.id),csrf:result.csrfToken};
    }

    const names = ['林间笔记', '小满', '晨光'];
    for (const [index, displayName] of names.entries())
      await rpc('POST', '/api/auth/register', {username:prefix + index,password,displayName}, 201);

    const main = await login(0);
    await rpc('PATCH','/api/me',{displayName:names[0],biography:'在读书、学习和日常里，记下值得回看的片段。'},200,main.csrf);
    const category = (await rpc('GET','/api/tree/categories',null,200))[0].id;
    const images = [[350,470,'#227f7d','#e1b172'],[460,280,'#745cb0','#dfa6cb'],[360,390,'#45698c','#95c6b1']];
    const fileIds = [];
    for (const [width, height, sky, sun] of images) {
      fileIds.push(await run(async (width,height,sky,sun,token) => {
        const canvas = document.createElement('canvas');
        Object.assign(canvas,{width,height});
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = sky;ctx.fillRect(0,0,width,height);
        ctx.fillStyle = sun;ctx.beginPath();ctx.arc(width*.63,height*.31,width*.15,0,Math.PI*2);ctx.fill();
        ctx.beginPath();ctx.moveTo(0,height*.76);ctx.lineTo(width*.35,height*.44);ctx.lineTo(width*.66,height*.74);
        ctx.lineTo(width,height*.57);ctx.lineTo(width,height);ctx.lineTo(0,height);ctx.closePath();
        ctx.fillStyle = '#172d44';ctx.fill();
        const body = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
        async function write(url, method='POST', data={}, headers={}) {
          const response = await fetch(url,{method,headers:{'X-CSRF-Token':token,'Content-Type':'application/json',...headers},
            body:data instanceof Blob ? data : JSON.stringify(data)});
          if (!response.ok) throw new Error(url + ' returned ' + response.status);
          return response.json();
        }
        const file = await write('/api/tree/media/uploads','POST',{name:'preview-landscape.png',mediaType:'image/png',size:String(body.size)});
        const location = '/api/files/' + file.id;
        await write(location+'/content','PATCH',body,{'Content-Type':'application/octet-stream','Upload-Offset':'0'});
        await write(location+'/complete');
        await write('/api/tree/media/'+file.id+'/validate');
        return file.id;
      },width,height,sky,sun,main.csrf));
    }

    const publicPosts = [];
    for (const [index, body] of ['湖边的一小时\n散步时拍下的两张照片。','读完一章，把问题留到明天。\n用半小时复盘今天的笔记。','写给傍晚的明信片','小小的复习进度','周末的返程'].entries()) {
      const files = [fileIds.slice(0,2).join(','),'',fileIds[2],'',''][index];
      const result = await rpc('POST','/api/tree/posts',{requestId:prefix+'_post_'+index,categoryId:category,
        body, fileIds:files},201,main.csrf);
      publicPosts.push(result.id);
    }
    const privateText = '仅自己可见的隔离验收草稿';
    await rpc('POST','/api/activities',{requestId:prefix+'_private',destination:'profile',visibility:'private',body:privateText},201,main.csrf);
    await rpc('PATCH','/api/me/direct-message-privacy',{audience:'everyone'},200,main.csrf);

    const rooms = [];
    for (const index of [1,2]) {
      const peer = await login(index);
      await rpc('PATCH','/api/me/direct-message-privacy',{audience:'everyone'},200,peer.csrf);
      const {id} = await rpc('POST','/api/conversations',{kind:'direct',peerId:main.id},201,peer.csrf);
      rooms.push(String(id));
      await rpc('POST','/api/conversations/'+id+'/messages',{clientMessageId:prefix+'_peer_'+index,
        text:index === 1 ? '复习计划我看到了，今晚一起对一下。' : '周末的照片，记得发我看看。'},201,peer.csrf);
      await rpc('POST','/api/tree/posts/'+publicPosts[0]+'/like',{liked:'true'},200,peer.csrf);
    }
    assert.equal((await login(0)).id,main.id);
    const sizes = [[375,812],[390,844],[768,1024],[1440,900]];
    const views = [
      ['chat','/phase11/', '#conversation-list .conversation-item'],
      ['profile','/phase11/profile/', '#profile-content, .timeline-card'],
      ['feed','/phase11/tree/#feed', '#post-list .post-card'],
      ['rank','/phase11/tree/#rank', '#ranking .rank-row, #ranking .rank-featured, #ranking .rank-message'],
    ];

    async function capture(label) {
      for (const [name, relative, selector] of views) {
        await navigate(relative);
        await wait(selector=>Boolean(document.querySelector(selector)), 'Missing '+name, selector);
        if (name==='chat') {
          await click('#conversation-list .conversation-item');
          await wait(() => document.querySelector('#message-list').textContent.includes('复习') ||
            document.querySelector('#message-list').textContent.includes('周末'),'Chat history missing');
        }
        if (name==='rank')
          await wait(()=>!document.querySelector('#ranking').textContent.includes('正在读取'),'Rank never resolved');
        for (const [width,height] of sizes) {
          await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
          for (const theme of ['dark','light']) {
            const metrics = await run(async theme => {
              document.documentElement.dataset.theme = theme;
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              const visible = node => {const box=node.getBoundingClientRect();return box.height>0&&box.top<innerHeight&&box.bottom>0;};
              return { viewport:innerWidth, scroll:document.documentElement.scrollWidth,
                rows:[...document.querySelectorAll('.conversation-item,.post-card,#ranking li')].filter(visible).length };
            },theme);
            const screenshot = await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
            const file = label+'-'+name+'-'+width+'-'+theme+'.png';
            await fs.writeFile(path.join(base,file), Buffer.from(screenshot.data,'base64'));
            measurements.push({label,page:name,width,height,theme,...metrics,file});
          }
        }
      }
      await fs.writeFile(path.join(base,label+'-measurements.json'),JSON.stringify(measurements,null,2));
    }

    if (await version()===baseline) {
      await capture('before');
      process.stdout.write('Windows Edge baseline screenshot matrix saved.\n');
      await until(async () => {try {return await version()===candidate;}catch{return false;}},'Candidate did not reach 18090',900000);
    }
    await capture('after');
    assert(measurements.filter(item=>item.label==='after').every(item=>item.scroll<=item.viewport+2));
    checks.push('four-page viewport and theme matrix without horizontal overflow');

    await navigate('/phase11/');
    const room = id => '#conversation-list [data-conversation-id="'+id+'"]';
    await wait(selector=>Boolean(document.querySelector(selector)),'First room missing',room(rooms[0]));
    await click(room(rooms[0]));
    await run(() => {
      const input=document.querySelector('[name=message]');
      input.value='切回这个会话时应保留的草稿';
      input.dispatchEvent(new Event('input'));
    });
    await click(room(rooms[1]));
    assert.equal(await run(()=>document.querySelector('[name=message]').value),'');
    await click(room(rooms[0]));
    assert.equal(await run(()=>document.querySelector('[name=message]').value),'切回这个会话时应保留的草稿');
    await click('#toggle-details');
    assert.equal(await run(()=>document.querySelector('#toggle-details').getAttribute('aria-expanded')),'true');
    await click('#close-details');
    await click('#composer-tools summary');
    await click('[data-emoji="🙂"]');
    assert.match(await run(()=>document.querySelector('[name=message]').value),/🙂/u);
    checks.push('chat draft isolation, detail drawer and emoji insert');

    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    await click('#mobile-back');
    assert.equal(await run(()=>document.querySelector('#chat-panel').classList.contains('conversation-open')),false);
    await click(room(rooms[0]));
    assert.equal(await run(()=>document.querySelector('#chat-panel').classList.contains('conversation-open')),true);
    checks.push('mobile conversation list return');

    const before = await rpc('GET','/api/tree/ranking?category='+category,null,200);
    await navigate('/phase11/tree/?category='+category+'#rank');
    await wait(()=>!document.querySelector('#ranking').textContent.includes('正在读取榜单'),'Category rank loading');
    if (before.entries.length) {
      const id=before.entries[0].postId;
      await wait(id=>document.querySelector('#ranking .rank-row button')?.dataset.postId===id,'Rank order differs from API',id);
      await click('#ranking .rank-row button');
      await wait(()=>document.querySelector('#post-dialog').open,'Rank does not open story');
      await click('#post-dialog [data-close]');
      assert.equal(await run(()=>location.hash),'#rank');
      checks.push('real category ranking order and detail return');
    }
    await navigate('/phase11/tree/#feed');
    const first = '[data-story-id="'+publicPosts[0]+'"] .story-cover';
    await wait(selector=>document.querySelector(selector+' img')?.naturalWidth>0,'Missing real story image',first);
    await click(first);
    await wait(()=>document.querySelectorAll('.post-gallery-item').length===2,'Gallery media not retained');
    await click('.post-gallery-controls button:last-child');
    await wait(()=>document.querySelector('.post-gallery-controls span').textContent==='2 / 2','Gallery index does not advance');
    await click('#post-dialog [data-close]');
    assert.equal(await run(()=>location.hash),'#feed');
    checks.push('real image proportions, gallery and story-feed return');

    const peer = await login(1);
    await navigate('/phase11/profile/?user='+main.id);
    await wait(()=>!document.querySelector('#profile-follow').hidden && !document.querySelector('#profile-message').hidden,
      'Relationship actions do not reflect server permission');
    assert.equal(await run(text=>document.body.textContent.includes(text),privateText),false);
    assert.equal(await run(()=>document.querySelector('#profile-edit').hidden),true);
    await click('#profile-follow');
    await wait(()=>document.querySelector('#profile-follow').getAttribute('aria-pressed')==='true','Follow write not reflected');
    await click('#profile-message');
    await wait(()=>Boolean(document.querySelector('.conversation-item[aria-current=true]')),'Profile message did not open conversation');
    assert.equal(String((await rpc('GET','/api/me',null,200)).user.id),peer.id);
    checks.push('profile privacy, real follow and direct-chat handoff');

    assert.deepEqual(errors,[]);
    const result={version:await version(),browser:'Windows Edge',checks,measurements};
    await fs.writeFile(path.join(base,'result.json'),JSON.stringify(result,null,2));
    process.stdout.write(JSON.stringify({version:result.version,checks,screenshots:measurements.length})+'\n');
  } finally { socket?.close(); child.kill(); }
}

browserSession().catch(error => { console.error(error.message); process.exitCode = 1; });
