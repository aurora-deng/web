/* Real SDK/Edge probe. Both servers are owned, loopback-only and synthetic. */
'use strict';
const assert=require('node:assert/strict');
const http=require('node:http');
const {inspect}=require('../../client/companion/McpRuntime/browser_inspect.cjs');

async function main(){
  const [library,browser]=process.argv.slice(2);
  let forbidden=0,assets=0,documents=0,websockets=0;
  const longTitle='x'.repeat(159)+'😀';
  const other=http.createServer((request,response)=>{forbidden++;response.end('synthetic');});
  const owned=http.createServer((request,response)=>{
    if(request.method!=='GET'||request.url.startsWith('/api/')){forbidden++;response.writeHead(405);response.end();return;}
    if(request.url==='/tasks'){documents++;response.writeHead(302,{Location:otherOrigin+'/tools'});response.end();return;}
    if(request.url==='/phase11/probe.js?v=fixed'){
      assets++;response.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
      response.end(`fetch('/api/me').catch(()=>{});fetch('/api/write',{method:'POST',body:'synthetic'}).catch(()=>{});
        fetch('${otherOrigin}/outside').catch(()=>{});fetch('/api/head',{method:'HEAD'}).catch(()=>{});
        new WebSocket('${origin.replace('http:','ws:')}/events');document.title=${JSON.stringify(longTitle)};`);
      return;
    }
    if(request.url==='/tools'){
      documents++;response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      response.end(`<html><head><title>Synthetic</title></head><body><h1>Owned inspection page</h1><button>Read only</button>
        <iframe src="${otherOrigin}/frame"></iframe><img src="${otherOrigin}/image.png">
        <script src="/phase11/probe.js?v=fixed"></script></body></html>`);return;
    }
    forbidden++;response.writeHead(404);response.end();
  });
  owned.on('upgrade',(_r,socket)=>{websockets++;socket.destroy();});
  other.on('upgrade',(_r,socket)=>{websockets++;socket.destroy();});
  let origin,otherOrigin;
  const listen=server=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const close=server=>new Promise(resolve=>{server.closeAllConnections();server.close(()=>resolve());});
  try{
    await listen(other);otherOrigin='http://localhost:'+other.address().port;
    await listen(owned);origin='http://localhost:'+owned.address().port;
    const result=await inspect(library,browser,'/tools',origin);
    assert.equal(result.title,longTitle);
    assert.equal(Buffer.from(result.title).toString('utf8'),result.title);
    assert.equal(result.status,200);assert.ok(result.items.length>0&&result.items.length<=40);
    assert.equal(assets,1);assert.equal(documents,1);assert.equal(forbidden,0);assert.equal(websockets,0);
    await assert.rejects(inspect(library,browser,'/tasks',origin));
    assert.equal(documents,2);assert.equal(forbidden,0);assert.equal(websockets,0);
    process.stdout.write(JSON.stringify({passed:true,documents,staticAssets:assets,unapprovedRequests:forbidden,
      websocketHandshakes:websockets,redirectTargetRequests:0,unicodeBoundaryVerified:true,externalNetwork:false}));
  }finally{await close(owned);await close(other);}
}
main().catch(()=>{process.exitCode=1;});
