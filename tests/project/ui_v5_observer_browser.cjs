/* Real Observer handlers and 14 views through an isolated /observer/ gateway. */
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path');
const {spawn}=require('node:child_process'),{createInterface}=require('node:readline'),{launch,until}=require('./edge_loopback.cjs');
async function main(){
  const root=path.resolve(__dirname,'../..');await fs.mkdir(path.join(root,'build-client/ui-v5'),{recursive:true});const out=await fs.mkdtemp(path.join(root,'build-client/ui-v5/observer-'));
  const python=spawn('python',['-B','tests/project/ui_v5_observer_fixture.py',path.join(out,'data')],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']});
  let descriptor,browser;createInterface({input:python.stdout}).once('line',line=>{descriptor=JSON.parse(line);});
  let upstream=Promise.resolve();
  // The disposable Python HTTPServer handles one request at a time. Avoid a
  // burst of module fetches overflowing its small Windows accept backlog.
  const forward=async(req,res)=>{
    try{if(!req.url.startsWith('/observer/')){res.writeHead(404);res.end();return;}
      const response=await fetch('http://127.0.0.1:'+descriptor.port+req.url.slice('/observer'.length));
      res.writeHead(response.status,{'Content-Type':response.headers.get('Content-Type')||'application/octet-stream'});res.end(Buffer.from(await response.arrayBuffer()));
    }catch{res.writeHead(502);res.end();}
  };
  const gateway=http.createServer((req,res)=>{upstream=upstream.then(()=>forward(req,res));});
  try{
    await until(()=>{if(python.exitCode!==null)throw Error('Observer fixture stopped');return descriptor;},'disposable Observer');
    await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+gateway.address().port;
    const to=Math.floor(Date.now()/1000),from=to-900;
    browser=await launch(path.join(out,'profile'),'about:blank');
    await browser.command('Network.enable');
    await browser.command('Page.addScriptToEvaluateOnNewDocument',{source:"window.fixtureConsole=[];const previous=console.error;console.error=(...args)=>{fixtureConsole.push(args.map(value=>value?.stack||String(value)).join(' '));previous(...args);};"});
    await browser.command('Page.navigate',{url:base+'/observer/?from='+from+'&to='+to+'&range=900&interval=30&bc=core&app=chat&instance=synthetic'});
    await browser.command('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    const ev=code=>browser.evaluate(code),wait=(code,label)=>until(()=>ev(code),label);
    await until(()=>ev("document.querySelector('#body')?.children.length&&document.querySelector('#observer-theme')"),'Observer prefixed assets',30000);
    await ev("window.bodyPaints=0;new MutationObserver(()=>bodyPaints++).observe(document.querySelector('#body'),{childList:true})");
    const views=await ev("[...document.querySelectorAll('.sidebar button[data-view]')].map(button=>button.dataset.view)");
    for(const view of views){
      const before=await ev('bodyPaints');
      await ev("document.querySelector('.sidebar button[data-view="+view+"]').click()");
      await wait('bodyPaints>'+before,'render '+view);
      assert.equal(await ev("location.pathname"),'/observer/');
      assert.deepEqual(await ev("['from','to','range','interval','bc','app','instance'].map(key=>new URL(location.href).searchParams.get(key))"),[String(from),String(to),'custom','30','core','chat','synthetic']);
      assert.equal(await ev("document.querySelector('#scope').hidden"),false,'scope context hidden in '+view);
      assert.equal(await ev("document.documentElement.scrollWidth>innerWidth"),false,'horizontal overflow in '+view);
      assert.equal(await ev("/\\b(?:NaN|Infinity)\\b/.test(document.querySelector('#body').innerText)"),false);
    }
    await ev("document.querySelector('#observer-theme').click()");assert.equal(await ev('document.documentElement.dataset.observerTheme'),'light');
    const shot=await browser.command('Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(out,'light.png'),Buffer.from(shot.data,'base64'));
    assert.deepEqual(browser.exceptions,[]);
    const report={passed:true,kind:'real Observer HTTP; synthetic sources; no external service',views,timeContextRetained:true,theme:'light'};
    await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,artifact:path.relative(root,out)}));
  }catch(error){if(browser){await fs.writeFile(path.join(out,'failure.json'),JSON.stringify({error:error.message,exceptions:browser.exceptions,console:await browser.evaluate('window.fixtureConsole||[]').catch(()=>[]),bootstrap:await browser.evaluate("import('/observer/workspace.js').then(()=> 'loaded',error=>error.stack||error.message)").catch(()=>''),body:await browser.evaluate('document.body.innerText.slice(0,2000)').catch(()=>''),url:await browser.evaluate('location.pathname+location.search').catch(()=>''),artifact:path.relative(root,out)},null,2));const shot=await browser.command('Page.captureScreenshot',{format:'png'}).catch(()=>null);if(shot)await fs.writeFile(path.join(out,'failure.png'),Buffer.from(shot.data,'base64'));}console.error('Observer evidence:',path.relative(root,out));throw error;
  }finally{await browser?.close();gateway.closeAllConnections();gateway.close();if(python.exitCode===null)python.kill();}
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
