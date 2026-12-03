'use strict';

const fs = require('node:fs');
const path = require('node:path');

const origin = 'http://127.0.0.1:18090';
const allowedPage = /^(?:\/phase11\/(?:[A-Za-z0-9_-]+\/)*(?:[A-Za-z0-9_-]+\.html)?|\/(?:chat|study|career|community|search|read|tools|tasks|agent|me|settings\/mcp))$/;
const allowedAsset = /^\/phase11\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:js|css|png|svg|jpe?g|woff2?)$/;

async function inspect(library, executable, pathname) {
  if (!path.isAbsolute(library) || !path.isAbsolute(executable) || !/\.exe$/i.test(executable) ||
      !fs.statSync(library).isFile() || !fs.statSync(executable).isFile() ||
      pathname.length > 200 || !allowedPage.test(pathname) || pathname.startsWith('//')) {
    throw new Error('Invalid browser inspection configuration');
  }
  const { chromium } = require(library);
  const browser = await chromium.launch({ executablePath:executable, headless:true, chromiumSandbox:true, timeout:12_000 });
  try {
    const context = await browser.newContext({ acceptDownloads:false, serviceWorkers:'block' });
    await context.routeWebSocket('**/*', socket=>socket.close());
    await context.route('**/*', async route=>{
      try {
        const request=route.request();
        const url=new URL(request.url());
        const isPage=request.resourceType()==='document' && url.pathname===pathname;
        const isAsset=['stylesheet','script','image','font'].includes(request.resourceType()) && allowedAsset.test(url.pathname);
        if (url.origin!==origin || request.method()!=='GET' || (!isPage&&!isAsset)) {
          await route.abort();
          return;
        }
        const response=await route.fetch({maxRedirects:0, timeout:5_000});
        if (response.status()>=300&&response.status()<400) await route.abort();
        else await route.fulfill({response});
      } catch {
        await route.abort().catch(()=>{});
      }
    });
    const page=await context.newPage();
    const response=await page.goto(origin+pathname,{waitUntil:'domcontentloaded',timeout:12_000});
    if (!response || !response.ok() || new URL(page.url()).origin!==origin) {
      throw new Error('Approved page unavailable');
    }
    const cdp=await context.newCDPSession(page);
    try {
      await cdp.send('Accessibility.enable');
      const {nodes}=await cdp.send('Accessibility.getFullAXTree',{depth:5});
      const items=nodes.filter(node=>!node.ignored&&typeof node.name?.value==='string'&&node.name.value.trim())
        .slice(0,40).map(node=>({role:String(node.role?.value||'').slice(0,40),label:node.name.value.slice(0,160)}));
      return {path:pathname,status:response.status(),title:(await page.title()).slice(0,160),items};
    } finally { await cdp.detach(); }
  } finally { await browser.close(); }
}

inspect(...process.argv.slice(2)).then(result=>process.stdout.write(JSON.stringify(result))).catch(()=>{
  // The return channel carries only bounded page metadata, never browser logs.
  process.exitCode=1;
});
