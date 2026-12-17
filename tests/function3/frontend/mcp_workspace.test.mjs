import test from 'node:test';
import assert from 'node:assert/strict';

// Exercise the real page mount and click handlers with a synthetic local transport.
// No native process, account, model or external MCP is contacted.
class Element extends EventTarget {
  constructor(tag='div'){super();this.tagName=tag;this.children=[];this.dataset={};this.attributes={};
    this.classList={add(){}};this.disabled=false;this.hidden=false;this.value='';this.textContent='';}
  append(...items){this.children.push(...items);}
  prepend(...items){this.children.unshift(...items);}
  insertBefore(item,before){this.children.splice(this.children.indexOf(before),0,item);}
  replaceChildren(...items){this.children=[...items];this.textContent='';}
  setAttribute(name,value){this.attributes[name]=value;}
  get childElementCount(){return this.children.length;}
  get elements(){return this.children.flatMap(item=>item.tagName==='input'||item.tagName==='textarea'?[item]:item.elements);}
  reportValidity(){return true;}
  showModal(){this.open=true;}
  close(){this.open=false;this.dispatchEvent(new Event('close'));}
  remove(){this.removed=true;}
}
const walk=root=>[root,...root.children.flatMap(walk)];
const button=(root,text)=>walk(root).find(item=>item.tagName==='button'&&item.textContent===text);
const words=root=>walk(root).map(item=>item.textContent).join('\n');

function fixture(){
  const saved=Object.fromEntries(['location','document','window','confirm','history'].map(key=>[key,globalThis[key]]));
  const document={head:new Element('head'),body:new Element('body'),
    createElement:tag=>new Element(tag),querySelector:()=>true};
  globalThis.document=document;globalThis.window=new EventTarget();
  globalThis.location=new URL('http://127.0.0.1:18091/tools/matlab');
  globalThis.history={state:null,replaceState(){}};
  globalThis.confirm=()=>true;
  const life=new AbortController();
  return {document,life,root:new Element(),reload:new Element('button'),
    dispose(){life.abort();for(const [key,value] of Object.entries(saved)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}}};
}

test('tool detail never discovers or executes on entry and filters unrelated services and receipts',async()=>{
  const f=fixture();
  try{
    const calls=[];
    const api={account:'synthetic',async start(){return {available:true};},async request(path,options){
      calls.push([path,options]);assert.equal(options.method,undefined);
      if(path==='/mcp')return {available:true,servers:[{id:'matlab',label:'MATLAB',connected:true,tools:[]},
        {id:'other',label:'OTHER SERVICE',connected:true,tools:[]}]};
      if(path==='/mcp/tasks')return {items:[{id:'unrelated',server:'other',tool:'OTHER TOOL',state:'completed'}]};
      throw new Error('unexpected path');
    }};
    const {mountMcpWorkspace}=await import('../../../frontend/phase11/settings/McpWorkspace/McpWorkspace.js');
    await mountMcpWorkspace(f.root,f.reload,{api,signal:f.life.signal,serverId:'matlab'});
    assert.match(words(f.root),/MATLAB/);assert.doesNotMatch(words(f.root),/OTHER SERVICE|OTHER TOOL/);
    assert.deepEqual(calls.map(([path])=>path).sort(),['/mcp','/mcp/tasks']);
  }finally{f.dispose();}
});

test('inline MATLAB preview and explicit confirmation use the same receipt and display structured output',async()=>{
  const f=fixture();
  try{
    const writes=[];let completed=false;
    const receipt={id:'synthetic-receipt',server:'matlab',tool:'polynomial',state:'completed',updatedAt:2,
      result:{content:[{type:'text',text:'SYNTHETIC ROOTS: 1, 2'}],structuredContent:{roots:[1,2],script:'% synthetic'}}};
    const api={account:'synthetic',async start(){return {available:true};},async request(path,options){
      if(options.method==='POST'){
        writes.push([path,options.data]);
        if(path==='/mcp/preview')return {id:receipt.id,digest:'fixed-synthetic-digest',tool:'polynomial',effect:'read',arguments:options.data.arguments};
        if(path==='/mcp/confirm'){completed=true;return receipt;}
        throw new Error('unexpected mutation');
      }
      if(path==='/mcp')return {available:true,servers:[{id:'matlab',label:'MATLAB',connected:true,tools:[
        {name:'polynomial',title:'多项式',effect:'read',authorized:true,inputSchema:{type:'object'}}]}]};
      if(path==='/mcp/tasks')return {items:completed?[receipt]:[]};
      if(path==='/mcp/tasks/'+receipt.id)return receipt;
      throw new Error('unexpected read');
    }};
    const {mountMcpWorkspace}=await import('../../../frontend/phase11/settings/McpWorkspace/McpWorkspace.js');
    await mountMcpWorkspace(f.root,f.reload,{api,signal:f.life.signal,serverId:'matlab'});
    assert.equal(writes.length,0);
    for(const input of f.root.elements)if(input.type==='number')input.valueAsNumber=Number(input.value);
    await button(f.root,'预览参数').onclick();
    assert.equal(completed,false);assert.equal(writes.length,1);
    assert.deepEqual(writes[0][1].arguments,{coefficients:[1,-3,2],x_min:-5,x_max:5,samples:101,plot:true});
    const dialog=f.document.body.children.find(item=>item.tagName==='dialog');
    await button(dialog,'确认执行').onclick();
    assert.deepEqual(writes[1],['/mcp/confirm',{id:receipt.id,digest:'fixed-synthetic-digest'}]);
    assert.equal(writes.length,2);assert.match(words(f.root),/SYNTHETIC ROOTS: 1, 2/);
    assert.ok(button(f.root,'下载 MATLAB 脚本'));
    await f.reload.onclick();assert.equal(writes.length,2);
  }finally{f.dispose();}
});

test('unavailable local handshake stops before reading any MCP metadata or invoking a tool',async()=>{
  const f=fixture();
  try{
    const api={async start(){return {available:false};},async request(){assert.fail('no authenticated local transport');}};
    const {mountMcpWorkspace}=await import('../../../frontend/phase11/settings/McpWorkspace/McpWorkspace.js');
    await mountMcpWorkspace(f.root,f.reload,{api,signal:f.life.signal,serverId:'matlab'});
    assert.match(words(f.root),/已登录/);assert.equal(button(f.root,'停止全部 MCP 操作').hidden,true);
  }finally{f.dispose();}
});

test('missing MATLAB dependency disables inputs and execution before any preview request',async()=>{
  const f=fixture();
  try{
    const api={account:'synthetic',async start(){return {available:true};},async request(path,options){
      assert.equal(options.method,undefined);
      if(path==='/mcp/tasks')return {items:[]};
      return {available:true,servers:[{id:'matlab',label:'MATLAB',connected:true,tools:[{name:'polynomial',effect:'read',
        authorized:true,available:false,unavailableReason:'missing synthetic engine',inputSchema:{type:'object'}}]}]};
    }};
    const {mountMcpWorkspace}=await import('../../../frontend/phase11/settings/McpWorkspace/McpWorkspace.js');
    await mountMcpWorkspace(f.root,f.reload,{api,signal:f.life.signal,serverId:'matlab'});
    assert.equal(button(f.root,'预览参数').disabled,true);assert.match(words(f.root),/missing synthetic engine/);
    assert.ok(f.root.elements.every(input=>input.disabled));
  }finally{f.dispose();}
});

test('missing desktop Python shows startup guidance without discovering or invoking any service',async()=>{
  const f=fixture();
  try{
    const calls=[];
    const api={account:'synthetic',async start(){return {available:true};},async request(path,options){
      assert.equal(options.method,undefined);calls.push(path);
      if(path==='/mcp/tasks')return {items:[]};
      return {available:false,configurationStatus:'python-not-configured',servers:[],
        configurationWarning:'本次桌面启动未配置 Python，MCP 尚未启用。请使用配套的 run_desktop.py。'};
    }};
    const {mountMcpWorkspace}=await import('../../../frontend/phase11/settings/McpWorkspace/McpWorkspace.js');
    await mountMcpWorkspace(f.root,f.reload,{api,signal:f.life.signal});
    assert.match(words(f.root),/未配置 Python/);assert.match(words(f.root),/run_desktop\.py/);
    assert.equal(button(f.root,'连接并读取工具'),undefined);
    assert.deepEqual(calls.sort(),['/mcp','/mcp/tasks']);
  }finally{f.dispose();}
});
