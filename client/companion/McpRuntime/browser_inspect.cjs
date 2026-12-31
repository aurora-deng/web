'use strict';

const fs = require('node:fs');
const path = require('node:path');

const allowedPage = /^(?:\/phase11\/(?:[A-Za-z0-9_-]+\/)*(?:[A-Za-z0-9_-]+\.html)?|\/(?:chat|study|career|community|search|read|tools|tasks|agent|me|settings\/mcp))$/;
const allowedAsset = /^\/phase11\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:js|css|png|svg|jpe?g|woff2?)$/;

function inspectionOrigin(value) {
  const match=typeof value==='string' && /^http:\/\/localhost:([1-9][0-9]{3,4})$/.exec(value);
  return Boolean(match && Number(match[1])>=1024 && Number(match[1])<=65535);
}

function approvedRequest(origin, pathname, request) {
  if (!inspectionOrigin(origin) || typeof pathname!=='string' || !allowedPage.test(pathname) || request.method()!=='GET') return false;
  let url;try{url=new URL(request.url());}catch{return false;}
  const isPage=request.resourceType()==='document' && url.pathname===pathname && !url.search && !url.hash;
  const isAsset=['stylesheet','script','image','font'].includes(request.resourceType()) && allowedAsset.test(url.pathname);
  return url.origin===origin && !url.username && !url.password && (isPage||isAsset);
}

function boundedText(value,limit){
  let result='',count=0;
  // Iterate only the bounded prefix. Do not split astral characters or copy a
  // whole hostile title into an intermediate array; replace orphan surrogates.
  for(const point of String(value)){
    if(count++>=limit)break;
    const code=point.codePointAt(0);
    result+=code>=0xd800&&code<=0xdfff?'\ufffd':point;
  }
  return result;
}

async function inspect(library, executable, pathname, origin) {
  if (!inspectionOrigin(origin) || typeof pathname!=='string' || pathname.length>200 || !allowedPage.test(pathname))
    throw new Error('Current client inspection target is not bound');
  if (!path.isAbsolute(library) || !path.isAbsolute(executable) || !/\.exe$/i.test(executable) ||
      [library,executable].some(value=>value.startsWith('\\\\') || value.startsWith('//') || value.includes('\0')) ||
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
        if (!approvedRequest(origin,pathname,request)) {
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
        .slice(0,40).map(node=>({role:boundedText(node.role?.value||'',40),label:boundedText(node.name.value,160)}));
      return {path:pathname,status:response.status(),title:boundedText(await page.title(),160),items};
    } finally { await cdp.detach(); }
  } finally { await browser.close(); }
}

if (require.main===module) inspect(...process.argv.slice(2)).then(result=>process.stdout.write(JSON.stringify(result))).catch(()=>{
  // The return channel carries only bounded page metadata, never browser logs.
  process.exitCode=1;
});
module.exports={inspect,inspectionOrigin,approvedRequest,boundedText};
