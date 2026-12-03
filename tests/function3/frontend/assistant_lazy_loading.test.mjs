import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const moduleUrl=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
let source=await readFile(new URL('../../../frontend/phase11/shared/AssistantLauncher/AssistantLauncher.js',import.meta.url),'utf8');
source=source.replace(/^import \{ xiaoYanAvatar \} from '[^']+';/m,
  `import { xiaoYanAvatar } from '${moduleUrl("export const xiaoYanAvatar=()=>document.createElement('span');")}';`);
source=source.replace(/^import \{ LocalAssistantApi \} from '[^']+';/m,
  `import { LocalAssistantApi } from '${moduleUrl('export class LocalAssistantApi { async start(){return {available:false};} }')}';`);
const {mountGlobalAssistant}=await import(moduleUrl(source));

class Target{
  handlers=new Map();
  addEventListener(name,handler,options={}){const rows=this.handlers.get(name)||[];rows.push({handler,once:options.once});this.handlers.set(name,rows);}
  removeEventListener(name,handler){this.handlers.set(name,(this.handlers.get(name)||[]).filter(row=>row.handler!==handler));}
  emit(name,event={}){return [...(this.handlers.get(name)||[])].map(row=>{if(row.once)this.removeEventListener(name,row.handler);return row.handler(event);});}
}
class Element extends Target{
  children=[];attributes=new Map();hidden=false;
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=[...items];}
  setAttribute(name,value){this.attributes.set(name,value);}
  removeAttribute(name){this.attributes.delete(name);}
  getAttribute(name){return this.attributes.get(name);}
  querySelector(){return null;}
  focus(){}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function fixture({loader,start,fullPage=false}={}){
  const oldDoc=globalThis.document,oldWin=globalThis.window;
  const oldLocation=globalThis.location,oldHistory=globalThis.history;
  const doc=new Target();doc.body=new Element();doc.head=new Element();doc.createElement=()=>new Element();doc.getElementById=id=>doc.head.children.find(node=>node.id===id);
  let focused=0;doc.querySelector=()=>({focus(){focused++;}});
  const win=new Target(),navigation=new Element();globalThis.document=doc;globalThis.window=win;
  const entries=[{url:new URL('https://nebula.example/phase11/chat'),state:null}];
  globalThis.location=entries[0].url;
  globalThis.history={
    get state(){return entries.at(-1).state;},
    pushState(state,_,url){entries.push({url:new URL(url),state});globalThis.location=entries.at(-1).url;},
    replaceState(state,_,url){entries[entries.length-1]={url:new URL(url),state};globalThis.location=entries.at(-1).url;},
    back(){if(entries.length>1){entries.pop();globalThis.location=entries.at(-1).url;win.emit('popstate');}},
  };
  const instances=[];let loads=0;
  class AssistantPanel{
    api={account:'1'};shortcut='Alt+j';starts=0;disposals=0;tabs=[];
    constructor(host){this.host=host;instances.push(this);}
    async start(){this.starts++;if(start)await start(this);}
    dispose(){this.disposals++;}
    tab(name){this.tabs.push(name);}
  }
  const dispose=mountGlobalAssistant(navigation,{fullPage,loadAssistant:()=>{loads++;return loader?loader({AssistantPanel}):{AssistantPanel};}});
  return {doc,win,navigation,button:navigation.children[0],drawer:doc.body.children[0],instances,
    get loads(){return loads;},get focused(){return focused;},
    cleanup(){dispose?.();globalThis.document=oldDoc;globalThis.window=oldWin;globalThis.location=oldLocation;globalThis.history=oldHistory;}};
}

test('未打开小研时不加载功能模块，重复开关复用同一实例',async()=>{
  const f=fixture();try{
    await tick();assert.equal(f.loads,0);assert.equal(f.instances.length,0);
    await f.button.onclick();assert.equal(f.loads,1);assert.equal(f.instances.length,1);assert.equal(f.drawer.hidden,false);
    assert.equal(globalThis.location.search,'?drawer=agent');
    f.button.onclick();assert.equal(f.drawer.hidden,true);
    assert.equal(globalThis.location.search,'');
    await f.button.onclick();assert.equal(f.loads,1);assert.equal(f.instances.length,1);
  }finally{f.cleanup();}
});
test('加载期间关闭或按 Escape，不会在加载完成后重新弹出',async()=>{
  const wait=deferred();let loaded;
  const f=fixture({loader:module=>{loaded=module;return wait.promise;}});try{
    const pending=f.button.onclick();await tick();
    f.doc.emit('keydown',{key:'Escape',preventDefault(){}});wait.resolve(loaded);await pending;
    assert.equal(f.instances.length,0);assert.equal(f.drawer.hidden,true);assert.equal(f.button.getAttribute('aria-expanded'),'false');
    await f.button.onclick();assert.equal(f.instances.length,1);assert.equal(f.loads,1);
  }finally{f.cleanup();}
});
test('并发打开和设置入口只加载一次，只初始化一个侧栏',async()=>{
  const wait=deferred();let loaded;
  const f=fixture({loader:module=>{loaded=module;return wait.promise;}});try{
    const first=f.button.onclick();const [settings]=f.win.emit('nebula:assistant-settings');await tick();
    wait.resolve(loaded);await Promise.all([first,settings]);
    assert.equal(f.loads,1);assert.equal(f.instances.length,1);assert.equal(f.instances[0].starts,1);
    assert.deepEqual(f.instances[0].tabs,['settings']);
  }finally{f.cleanup();}
});
test('模块加载失败给出可重试提示，关闭重开可成功',async()=>{
  let calls=0;const f=fixture({loader:module=>++calls===1?Promise.reject(new Error('private diagnostic')):module});try{
    await f.button.onclick();assert.equal(f.drawer.children[0].getAttribute('role'),'status');
    assert.doesNotMatch(f.drawer.children[0].textContent,/private diagnostic/);
    f.button.onclick();await f.button.onclick();assert.equal(f.loads,2);assert.equal(f.instances.length,1);
  }finally{f.cleanup();}
});
test('初始化期间切换账号会销毁旧实例，迟到结果不能重新显示',async()=>{
  const wait=deferred();const f=fixture({start:()=>wait.promise});try{
    const pending=f.button.onclick();await tick();assert.equal(f.instances.length,1);
    f.win.emit('nebula:user',{detail:{id:'2'}});wait.resolve();await pending;
    assert.equal(f.instances[0].disposals,1);assert.equal(f.drawer.hidden,true);assert.equal(f.button.getAttribute('aria-expanded'),'false');
  }finally{f.cleanup();}
});
test('页面离开时撤销待显示结果并移除快捷键监听',async()=>{
  const wait=deferred();let loaded;
  const f=fixture({loader:module=>{loaded=module;return wait.promise;}});try{
    const pending=f.button.onclick();await tick();f.win.emit('pagehide');wait.resolve(loaded);await pending;
    assert.equal(f.instances.length,0);assert.equal(f.drawer.hidden,true);assert.equal(f.button.onclick,null);
    assert.equal(f.doc.handlers.get('keydown').length,0);
  }finally{f.cleanup();}
});
test('旧账号初始化尚未取得身份时，账号事件也必须丢弃待显示实例',async()=>{
  const wait=deferred();const f=fixture({start:panel=>{panel.api.account='';return wait.promise;}});try{
    const pending=f.button.onclick();await tick();f.win.emit('nebula:user',{detail:{id:'2'}});wait.resolve();await pending;
    assert.equal(f.instances[0].disposals,1);assert.equal(f.drawer.hidden,true);
  }finally{f.cleanup();}
});
test('完整小研页面的导航按钮仅聚焦输入框，不创建侧栏或加载器',async()=>{
  const f=fixture({fullPage:true});try{
    f.button.onclick();await tick();assert.equal(f.focused,1);assert.equal(f.loads,0);assert.equal(f.instances.length,0);assert.equal(f.drawer,undefined);
  }finally{f.cleanup();}
});
