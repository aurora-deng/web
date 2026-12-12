/* Synthetic isolated-world storage and packaging checks; no browser/profile/network. */
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),STORE='cpp-helper-v1';
const clone=value=>value===undefined?undefined:structuredClone(value);
function profile(){return {values:{},changes:[],locks:new Map()};}
async function world(disk){
  const marker=[];
  const chrome={storage:{local:{
    async get(key){return Object.fromEntries((Array.isArray(key)?key:[key]).filter(name=>Object.hasOwn(disk.values,name)).map(name=>[name,clone(disk.values[name])]))},
    async set(value){await new Promise(setImmediate);const changes={};for(const [key,item]of Object.entries(value)){changes[key]={oldValue:clone(disk.values[key]),newValue:clone(item)};disk.values[key]=clone(item);}for(const callback of disk.changes)queueMicrotask(()=>callback(changes,'local'));}
  },onChanged:{addListener:callback=>disk.changes.push(callback)}},runtime:{getURL:name=>'chrome-extension://synthetic/'+name}};
  const navigator={locks:{request(name,options,callback){const work=typeof options==='function'?options:callback;const next=(disk.locks.get(name)||Promise.resolve()).then(()=>work({name}));disk.locks.set(name,next.catch(()=>{}));return next;}}};
  const context=vm.createContext({chrome,navigator,structuredClone,TextEncoder,queueMicrotask,document:{createElement:()=>({dataset:{},setAttribute(){},textContent:''}),body:{append:element=>marker.push(element)}},__loadLegacy:async()=>{}});
  const source=await fs.readFile(path.join(root,'client/companion/RecruitmentExtension/bootstrap.js'),'utf8');
  assert.equal(source.split("await import(chrome.runtime.getURL('legacy.js'))").length,2);
  await vm.runInContext(source.replace("await import(chrome.runtime.getURL('legacy.js'))",'await __loadLegacy()'),context);
  return {context,marker};
}
(async()=>{
  const checks=[],disk=profile(),a=await world(disk),b=await world(disk);
  assert.equal(a.marker[0].dataset.ready,'true');assert.equal(a.context.GM_getValue(STORE,null),null);
  await a.context.GM_setValue(STORE,{counter:0});await a.context.NebulaManagedRecruitment.flush();
  const copy=a.context.GM_getValue(STORE);copy.counter=99;assert.equal(a.context.GM_getValue(STORE).counter,0);checks.push('GM reads and writes clone data');
  let remote=0;const listener=b.context.GM_addValueChangeListener(STORE,(_key,_old,_next,isRemote)=>{if(isRemote)remote++;});
  await a.context.GM_setValue(STORE,{counter:1});await new Promise(setImmediate);assert.equal(b.context.GM_getValue(STORE).counter,1);assert.equal(remote,1);b.context.GM_removeValueChangeListener(listener);checks.push('cross-world changes update cache and listeners');
  await Promise.all(Array.from({length:20},(_,i)=>{const context=i%2?a.context:b.context;return context.navigator.locks.request('cpp-helper-data',()=>{const value=context.GM_getValue(STORE);value.counter++;context.GM_setValue(STORE,value);});}));
  assert.equal(disk.values[STORE].counter,21);checks.push('shared locks persist mutations before releasing ownership');
  const reloaded=await world(disk);assert.equal(reloaded.context.GM_getValue(STORE).counter,21);const separate=await world(profile());assert.equal(separate.context.GM_getValue(STORE,null),null);checks.push('reload keeps records and separate profiles do not share data');
  assert.throws(()=>a.context.GM_setValue('cpp-helper-ai-secret','synthetic-only'),/NEBULA/);
  assert.throws(()=>a.context.GM_setValue(STORE,{text:'😀'.repeat(600000)}),/上限/);assert.equal(disk.values[STORE].counter,21);checks.push('credentials and oversized UTF-8 records are rejected without overwriting data');
  let blocked=0;a.context.GM_xmlhttpRequest({onerror:()=>blocked++});await new Promise(setImmediate);assert.equal(blocked,1);checks.push('direct external requests are unavailable');
  for(const action of ['send_message','send_resume','account_setting','contact','site_confirmation','legacy_automation'])assert.throws(()=>a.context.NebulaManagedRecruitment.beforeAction(action),/尚未开放/);checks.push('all packaged external effects require the later client approval path');
  const folder=path.join(root,'build-client/recruitment-contract');await fs.mkdir(folder,{recursive:true});const output=await fs.mkdtemp(path.join(folder,'package-'));
  execFileSync('python',['scripts/client/package_recruitment_extension.py','--output',output],{cwd:root,stdio:'pipe'});
  const manifest=JSON.parse(await fs.readFile(path.join(output,'manifest.json'),'utf8')),record=JSON.parse(await fs.readFile(path.join(output,'package.json'),'utf8'));
  assert.deepEqual(manifest.permissions,['storage']);assert.deepEqual(manifest.host_permissions,['https://www.zhipin.com/*']);assert.deepEqual(manifest.content_scripts[0].matches,manifest.host_permissions);assert.equal(manifest.content_scripts[0].all_frames,false);
  const packaged=await fs.readFile(path.join(output,'legacy.js'),'utf8');assert.equal((packaged.match(/NebulaManagedRecruitment\.beforeAction/g)||[]).length,6);assert.equal(record.mode,'confirmed-only');assert.equal(/@(?:connect|require)\s/.test(packaged),false);execFileSync(process.execPath,['--check',path.join(output,'legacy.js')],{stdio:'pipe'});checks.push('local package is BOSS-only with six explicit legacy write boundaries and valid JavaScript');
  const transition=packaged.slice(packaged.indexOf('async function nextPhase(r) {'),packaged.indexOf('async function tick() {'));
  let stopped=0,published=0;const pipeline=vm.createContext({stop:async()=>stopped++,globalThis:{NebulaManagedRecruitment:{hooks:{publishPreview:()=>published++}}}});
  vm.runInContext(transition,pipeline);await vm.runInContext("nextPhase({pipeline:true,mode:'review'})",pipeline);assert.equal(stopped,1);assert.equal(published,1);checks.push('the original search/review pipeline stops and publishes a preview before its apply transition');
  const background=vm.createContext({});
  vm.runInContext(packaged.slice(packaged.indexOf('async function maybeStartDailyStatusSync('),packaged.indexOf('function cleanupStaleRecords(')),background);
  vm.runInContext(packaged.slice(packaged.indexOf('async function maybeStartAiPatrol()'),packaged.indexOf('async function sendResumeOnce(')),background);
  assert.equal(await vm.runInContext('maybeStartDailyStatusSync(true)',background),false);assert.equal(await vm.runInContext('maybeStartAiPatrol()',background),false);checks.push('legacy daily patrol and AI takeover remain inactive throughout managed previews');
  console.log(JSON.stringify({passed:true,checks,externalNetwork:false,installedDependencies:false}));
})().catch(error=>{console.error(error.message);process.exitCode=1;});
