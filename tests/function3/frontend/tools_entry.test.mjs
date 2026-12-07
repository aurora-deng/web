import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const moduleUrl=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const source=await readFile(new URL('../../../frontend/phase11/tools/ToolsWorkspace.js',import.meta.url),'utf8');
class Element extends EventTarget{
  constructor(){super();this.children=[];this.dataset={};this.hidden=false;this._text='';this.value='';this.classList={add(){}};}
  setAttribute(name,value){this[name]=value;}
  before(){}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;this._text='';}
  set textContent(value){this._text=value;this.children=[];}
  get textContent(){return this._text+this.children.map(item=>item.textContent).join('');}
  get childElementCount(){return this.children.length;}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const items=[{key:'local:query',id:'query',label:'Local synthetic',channel:'local',group:'study',available:true},
  {key:'mcp:adapter/query',id:'adapter/query',label:'MCP synthetic',channel:'mcp',group:'data',available:false},
  {key:'server:query',id:'query',label:'Server synthetic',channel:'server',group:'system',available:true}];
let sequence=0;
async function fixture({errors=[]}={}){
  const saved=Object.fromEntries(['document','window','location','sessionStorage','Option','__toolEntry'].map(key=>[key,globalThis[key]]));
  const directory=new Element(),host=new Element(),status=new Element();
  const cards=['matlab','crawler','reader','jobs'].map(id=>{const card=new Element();card.dataset.toolId=id;return card;});
  const workspace={querySelectorAll:()=>cards};
  const document={querySelector:()=>workspace,createElement:()=>new Element(),
    getElementById:id=>id==='tools-directory'?directory:id==='tools-directory-status'?status:host};
  const window=new EventTarget(),storage=new Map(),details=[];
  globalThis.Option=class extends Element {constructor(label,value){super();this.textContent=label;this.value=value;}};
  globalThis.document=document;globalThis.window=window;globalThis.location=new URL('http://127.0.0.1:18091/tools');
  globalThis.sessionStorage={getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)};
  globalThis.__toolEntry={details,async load(options){this.signal=options.signal;return {items,errors,native:{account:'42'}};}};
  const stub=moduleUrl(`export const mountMatlabResult=()=>{};export const mountNavigation=()=>{};export const mountLocalReader=()=>{};
    export const loadToolCatalog=options=>globalThis.__toolEntry.load(options);
    export const toolHref=key=>'/tools/detail?tool='+encodeURIComponent(key);
    export const mountToolDetail=async(host,spec,options)=>globalThis.__toolEntry.details.push({host,spec,options});`);
  const patched=source.replace(/^import .+? from '[^']+';/gm,line=>line.replace(/'[^']+'/,"'"+stub+"'"));
  await import(moduleUrl(patched+'\n// isolated entry '+sequence++));await tick();
  return {directory,host,cards,details,window,status,entry:globalThis.__toolEntry,
    navigate(path){globalThis.location=new URL(path,'http://127.0.0.1:18091');window.dispatchEvent(new Event('popstate'));},
    dispose(){window.dispatchEvent(new Event('pagehide'));for(const [key,value] of Object.entries(saved)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}}};
}

test('real tools page entry restores existing workspaces alongside registry items and uses registry groups without executing on entry',async()=>{
  const f=await fixture();
  try{
    assert.equal(f.directory.children.length,items.length+4);assert.equal(f.details.length,0);
    assert.ok(f.cards.every(card=>card.hidden));
    assert.deepEqual(f.directory.children.slice(4).map(link=>link.href),items.map(item=>'/tools/detail?tool='+encodeURIComponent(item.key)));
    f.navigate('/tools?tab=data');assert.equal(f.directory.children.length,2);assert.match(f.directory.textContent,/MCP synthetic/);
    assert.equal(f.details.length,0);
  }finally{f.dispose();}
});

test('one unavailable source stays visible while other registry items remain usable',async()=>{
  const f=await fixture({errors:['Synthetic source unavailable']});
  try{
    assert.equal(f.directory.children.length,items.length+4);assert.match(f.status.textContent,/Synthetic source unavailable/);
    assert.equal(f.details.length,0);
  }finally{f.dispose();}
});

test('page entry opens the selected detail once and aborts stale details and changed-account work',async()=>{
  const f=await fixture();
  try{
    f.navigate('/tools/detail?tool=local%3Aquery');assert.equal(f.details.length,1);assert.equal(f.details[0].spec.key,'local:query');
    f.navigate('/tools/detail?tool=local%3Aquery');assert.equal(f.details.length,1);
    f.navigate('/tools/detail?tool=local%3Aunknown');assert.equal(f.details[0].options.signal.aborted,true);
    assert.match(f.host.textContent,/未登记/);
    f.window.dispatchEvent(new Event('nebula:user'));assert.equal(f.entry.signal.aborted,true);
    assert.match(f.directory.textContent,/账号已改变/);assert.equal(f.host.children.length,0);
  }finally{f.dispose();}
});
