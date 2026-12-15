/* Trusted mouse clicks on the original packaged buttons; synthetic business ports only. */
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),{execFileSync}=require('node:child_process');
const {launch,until}=require('../project/edge_loopback.cjs');
const root=path.resolve(__dirname,'../..'),checks=[];
(async()=>{
  const parent=path.join(root,'build-client/recruitment-contract');await fs.mkdir(parent,{recursive:true});
  const run=await fs.mkdtemp(path.join(parent,'automation-ui-')),extension=path.join(run,'extension');
  execFileSync('python',['scripts/client/package_recruitment_extension.py','--output',extension],{cwd:root,stdio:'pipe'});
  const source=(await fs.readFile(path.join(extension,'legacy.js'),'utf8')).replaceAll('\r\n','\n');
  const section=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a+start.length);assert(a>=0&&b>a);return source.slice(a,b);};
  const helpers=section('  function node(', '  function openPanelSection(');
  const primary=section("const actions=node('div',{class:'actions'},[button('一键自动投递",'    actions.firstElementChild');
  const constants=['PRIMARY_ACTIONS','QUEUE_START_ACTIONS','PAUSE_LOCKED_ACTIONS'].map(name=>source.match(new RegExp('  const '+name+'=.+;'))[0]).join('\n');
  const automation=await fs.readFile(path.join(root,'client/companion/RecruitmentExtension/automation.js'),'utf8');
  const legacy=`let workbench=null;${constants}
    let state={profile:{synthetic:true},pauseState:{active:false}};
    const read=()=>structuredClone(state),notice=message=>fixture.errors.push(message),E={queries:()=>['synthetic']};
    async function saveProfileForm(){if(fixture.fail)throw Error('synthetic invalid profile');}
    async function runPrimaryAction(label,action){state.pauseState={active:false};return action(()=>true);}
    async function begin(mode,queries,pipeline){if(mode==='watch')NebulaManagedRecruitment.beforeAction('legacy_automation');fixture.calls.push({mode,queries,pipeline});state.runner={mode,nebulaExecutionMode:'automation'};}
    async function applyReady(){NebulaManagedRecruitment.beforeAction('contact');fixture.calls.push({mode:'filtered'});}
    async function sendResume(options={}){NebulaManagedRecruitment.beforeAction('send_resume');fixture.calls.push({mode:'attachment',replyOnly:options.replyOnly===true});}
    async function startTrackingQueues(){NebulaManagedRecruitment.beforeAction('legacy_automation');fixture.calls.push({mode:'tracking'});}
    async function sendReply(){NebulaManagedRecruitment.beforeAction('send_message');fixture.calls.push({mode:'reply'});}
    async function hold(){await NebulaManagedRecruitment.revokeAutomation();state.pauseState.active=true;fixture.calls.push({mode:'pause'});}
    ${helpers}\n${automation}\ninstallOriginalAutomation();${primary}
    document.body.append(actions,button('开始附件/进度巡检',startTrackingQueues),button('发送指定附件简历',sendResume),button('发送此回复',sendReply),button('暂停',hold));
    window.fixtureReset=async()=>{await NebulaManagedRecruitment.revokeAutomation();state={profile:{synthetic:true},pauseState:{active:false}};fixture.calls=[];fixture.errors=[];fixture.fail=false;};`;
  const mock=`window.fixture={calls:[],errors:[],fail:false};const disk={},listeners=[];window.chrome={runtime:{getURL:name=>location.origin+'/'+name},storage:{onChanged:{addListener:fn=>listeners.push(fn),removeListener:fn=>{const i=listeners.indexOf(fn);if(i>=0)listeners.splice(i,1);}},local:{async get(keys){return Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(key=>Object.hasOwn(disk,key)).map(key=>[key,structuredClone(disk[key])]))},async set(value){const changes={};for(const[key,next]of Object.entries(value)){disk[key]=structuredClone(next);changes[key]={newValue:structuredClone(next)}}for(const fn of listeners)fn(changes,'local');},async remove(keys){for(const key of Array.isArray(keys)?keys:[keys]){delete disk[key];for(const fn of listeners)fn({[key]:{newValue:undefined}},'local');}}}}};`;
  const bootstrap=(await fs.readFile(path.join(extension,'bootstrap.js'),'utf8')).replace("}catch{marker.dataset.ready='false'","}catch(error){fixture.bootstrapError=error.stack;marker.dataset.ready='false'");
  await fs.writeFile(path.join(run,'fixture-legacy.mjs'),legacy);
  const pages={'/':'<!doctype html><meta charset=utf-8><style>body{display:flex;flex-direction:column;gap:8px}button{min-height:32px}</style><body><script src=/mock.js></script><script src=/bootstrap.js></script>','/mock.js':mock,'/bootstrap.js':bootstrap,'/legacy.js':legacy};
  const server=http.createServer((req,res)=>{const body=pages[req.url];res.writeHead(body?200:404,{'Content-Type':req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});res.end(body||'');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
  try{
    browser=await launch(path.join(run,'profile'),'http://127.0.0.1:'+server.address().port+'/');
    await until(()=>browser.evaluate("document.getElementById('nebula-recruitment-state')?.dataset.ready==='true'"),'packaged button fixture');
    await browser.evaluate(`NebulaManagedRecruitment.nativeDispatch('bind',{id:'a'.repeat(64),epoch:'b'.repeat(64)})`);
    const labels=['一键自动投递（从搜索开始）','开启回复巡检与自动发简历','一键投递已筛选岗位','当前回复一键发附件','开始附件/进度巡检','发送指定附件简历','发送此回复'];
    const click=async label=>{const point=await browser.evaluate(`(()=>{const el=[...document.querySelectorAll('button')].find(el=>el.textContent===${JSON.stringify(label)});el.scrollIntoView();const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);await browser.command('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await browser.command('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});};
    await browser.evaluate(`document.querySelector('button').click()`);assert.equal(await browser.evaluate('fixture.calls.length'),0);checks.push('opening or programmatically clicking cannot start a background task');
    const expected=['search','watch','filtered','attachment','tracking','attachment','reply'];
    for(let i=0;i<labels.length;i++){
      await browser.evaluate('fixtureReset()');await click(labels[i]);
      await until(()=>browser.evaluate('fixture.calls.length>0||fixture.errors.length>0'),'trusted original action');
      const actual=await browser.evaluate('fixture');assert.deepEqual(actual.errors,[]);assert.equal(actual.calls[0].mode,expected[i]);
      if(i===0){assert.equal(actual.calls[0].pipeline,true);assert.deepEqual(actual.calls[0].queries,['synthetic']);}
      if(i===3)assert.equal(actual.calls[0].replyOnly,true);
      checks.push('trusted original button routes correctly: '+expected[i]+(i===3?' reply-only':i===5?' manual':''));
    }
    await click('暂停');await until(()=>browser.evaluate('fixture.calls.at(-1)?.mode==="pause"'),'pause');assert.equal(await browser.evaluate('NebulaManagedRecruitment.automationAllowed()'),false);checks.push('pause revokes the one-click grant without changing business callbacks');
    await browser.evaluate('(async()=>{await fixtureReset();fixture.fail=true})()');await click(labels[0]);await until(()=>browser.evaluate('fixture.errors.length>0'),'profile validation');assert.equal(await browser.evaluate('NebulaManagedRecruitment.automationAllowed()'),false);assert.equal(await browser.evaluate('fixture.calls.length'),0);checks.push('validation failure reports the original error and leaves no running authorization');
    assert.deepEqual(browser.exceptions,[]);checks.push('the generated real click closures have no browser exceptions');
    console.log(JSON.stringify({passed:true,checks,realSends:0,externalNetwork:false}));
  }catch(error){if(browser)console.error(JSON.stringify(await browser.evaluate('({stage:document.getElementById("nebula-recruitment-state")?.dataset.stage,error:fixture.bootstrapError})')));throw error;
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
