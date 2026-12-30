/* Real Edge routing regression. All accounts and HTTP responses are synthetic. */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const {launch, until} = require('../../project/edge_loopback.cjs');
const root = path.resolve(__dirname, '../../..');
const site = path.join(root, 'frontend');

async function main() {
  let writeRequests = 0;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const json = (value, status = 200) => {
      res.writeHead(status, {'Content-Type':'application/json'});
      res.end(JSON.stringify(value));
    };
    try {
      if (req.method !== 'GET') { writeRequests++; return json({}, 405); }
      if (url.pathname === '/events') {
        res.writeHead(200, {'Content-Type':'text/event-stream'});
        return res.write(': synthetic\n\n');
      }
      if (url.pathname === '/api/me') return json({user:{id:'1',username:'fixture',displayName:'合成本人'},csrfToken:'fixture-only'});
      if (url.pathname === '/api/admin/me') return json({role:'user'});
      if (url.pathname === '/api/local/session/info') return json({available:false});
      if (/^\/api\/profiles\/[12]$/.test(url.pathname)) {
        const id = url.pathname.endsWith('/1') ? '1' : '2';
        return json({id,username:'fixture'+id,displayName:id === '1'?'合成本人':'合成访客',self:id === '1',audience:'members'});
      }
      if (url.pathname === '/api/me/notification-settings') return json({sound:false,voice:'zf_001'});
      if (url.pathname === '/api/me/speech/status') return json({enabled:false});
      if (url.pathname === '/api/activities/favorites') return json({items:[],nextCursor:'0'});
      if (url.pathname.startsWith('/api/')) return json([]);
      const route = ['/me','/me/settings'].includes(url.pathname) ? '/phase11/profile/index.html' : url.pathname;
      const file = path.resolve(site, '.'+decodeURIComponent(route));
      if (!file.startsWith(site+path.sep)) return json({}, 404);
      const data = await fs.readFile(file);
      res.writeHead(200, {'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)] || 'application/octet-stream'});
      res.end(data);
    } catch { if (!res.headersSent) json({}, 404); else res.end(); }
  });
  await fs.mkdir(path.join(root, 'build-function3'), {recursive:true});
  const output = await fs.mkdtemp(path.join(root, 'build-function3/profile-routes-'));
  const report = {passed:false,kind:'real Edge with synthetic accounts and loopback HTTP',checks:[]};
  let browser;
  try {
    await new Promise((resolve,reject) => {server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const base = 'http://127.0.0.1:'+server.address().port;
    browser = await launch(path.join(output,'browser'), 'about:blank');
    await browser.command('Network.enable');
    await browser.command('Network.setBlockedURLs', {urls:['https://*']});
    let serial = 0;
    async function visible(selector) {
      return browser.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
    }
    async function navigate(route, section, name='合成本人') {
      const url = new URL(route, base); url.searchParams.set('probeCase',String(++serial));
      await browser.command('Page.navigate', {url:url.href});
      await until(() => browser.evaluate(`location.href===${JSON.stringify(url.href)} && document.querySelector('#public-name')?.textContent===${JSON.stringify(name)} && Boolean(document.querySelector('#${section}-section:not([hidden])')?.getClientRects().length)`).catch(()=>false), 'profile route '+serial);
    }
    await navigate('/me','timeline'); report.checks.push('canonical profile shows timeline');
    await navigate('/me/settings','settings'); report.checks.push('canonical settings shows own settings');
    const point = await browser.evaluate(`(()=>{const n=document.querySelector('[data-section=timeline]');const r=n.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,visible:!!n.getClientRects().length};})()`);
    assert(point.visible);
    for (const type of ['mousePressed','mouseReleased']) await browser.command('Input.dispatchMouseEvent',{type,x:point.x,y:point.y,button:'left',clickCount:1});
    await until(()=>visible('#timeline-section:not([hidden])'),'timeline click');
    assert.deepEqual(await browser.evaluate('({path:location.pathname,hash:location.hash})'),{path:'/me',hash:''});
    const origin = await browser.evaluate('performance.timeOrigin');
    await browser.command('Page.reload');
    await until(()=>browser.evaluate(`performance.timeOrigin!==${origin} && document.querySelector('#public-name')?.textContent==='合成本人' && Boolean(document.querySelector('#timeline-section:not([hidden])')?.getClientRects().length)`).catch(()=>false),'timeline after reload');
    report.checks.push('leaving canonical settings survives reload');
    await navigate('/phase11/profile/index.html#settings','settings');
    await navigate('/phase11/profile/index.html#wish-privacy','settings');
    report.checks.push('legacy settings and wish privacy anchors retained');
    await navigate('/me/settings?user=2','timeline','合成访客');
    for (const selector of ['#settings-section','#settings-tab','#profile-edit-form','#publish-activity','#favorites-tab']) assert.equal(await visible(selector),false,selector+' leaked to visitor');
    report.checks.push('canonical visitor route cannot reveal own settings or editor');
    assert.equal(writeRequests,0); assert.deepEqual(browser.exceptions,[]);
    report.checks.push('no write request or uncaught browser exception');
    report.passed = true;
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections(); if (server.listening) await new Promise(resolve=>server.close(resolve));
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify({...report,report:path.relative(root,path.join(output,'report.json'))}));
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
