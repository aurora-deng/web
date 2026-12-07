/* Header-only fixture: actual navigation module, no real accounts or services. */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {mkdir, mkdtemp, writeFile} = require('node:fs/promises');
const {openBrowser} = require('./account_navigation_browser.cjs');
const root = path.resolve(__dirname, '../../..');
const site = path.join(root, 'frontend/phase11');

async function main() {
  let local = null, signedIn = false;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const json = (status, data) => {response.writeHead(status, {'Content-Type':'application/json'});response.end(JSON.stringify(data));};
    if(url.pathname === '/') {
      response.writeHead(200, {'Content-Type':'text/html'});
      return response.end(`<html><head></head><body><main>合成导航验证</main><script type="module">import {mountNavigation} from '/phase11/shared/AppNavigation/AppNavigation.js';mountNavigation('tools');</script></body></html>`);
    }
    if(url.pathname === '/api/local/session/info') return local ? json(200, local) : json(404, {});
    if(url.pathname === '/api/me') return signedIn ? json(200, {user:{id:'7',displayName:'合成账号'},csrfToken:'synthetic'}) : json(401, {});
    if(url.pathname === '/api/search/hot') return json(200, {topics:[]});
    if(url.pathname.startsWith('/phase11/')) {
      const file = path.resolve(site, decodeURIComponent(url.pathname.slice('/phase11/'.length)));
      if(!file.startsWith(site+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(404, {});
      response.writeHead(200, {'Content-Type':({'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png'})[path.extname(file)] || 'application/octet-stream'});
      return response.end(fs.readFileSync(file));
    }
    return json(404, {});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:'+server.address().port;
  await mkdir(path.join(root,'build-function3'), {recursive:true});
  const output = await mkdtemp(path.join(root,'build-function3/navigation-runtime-'));
  const browser = await openBrowser(path.join(output,'browser'));
  const report = {passed:false,checks:[]};
  try {
    await browser.send('Page.enable');
    await browser.send('Network.enable');
    await browser.send('Network.setBlockedURLs',{urls:['https://*']});
    for (const [name, installed, login, verified] of [
      ['web_logged_out',false,false,false], ['web_logged_in',false,true,false],
      ['desktop_logged_out',true,false,true], ['desktop_logged_in',true,true,true],
      ['unverified_local_service',true,false,false],
    ]) {
      signedIn = login;
      local = installed ? {available:true,authenticated:verified,runtime:verified?'desktop':undefined,
        accountId:login?'7':'',sessionVersion:'0'} : null;
      await browser.send('Page.navigate',{url:base+'/?case='+name});
      await browser.until(`document.querySelector('.workspace-account')?.getAttribute('aria-busy') === null && document.querySelectorAll('.workspace-download-card,.workspace-download').length===2 && [...document.querySelectorAll('.workspace-download-card,.workspace-download')].every(x=>x.hidden === ${installed&&verified})`,name);
      assert.equal(await browser.evaluate(`Boolean(document.querySelector('.workspace-theme'))`),true);
      report.checks.push(name);
    }
    report.passed = true;
  } finally {
    browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({report:path.relative(root,path.join(output,'report.json')),...report}));
  }
}
main().catch(error=>{console.error(error.name+': '+error.message);process.exitCode=1;});
