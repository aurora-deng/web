import test from 'node:test';
import assert from 'node:assert/strict';
import {mountServerTool} from '../../../frontend/phase11/tools/ServerTool/ServerTool.js';

class Element extends EventTarget{
  constructor(tag='div'){super();this.tagName=tag;this.children=[];this.value='';this.textContent='';this.disabled=false;this.attributes={};}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;this.textContent='';}
  setAttribute(name,value){this.attributes[name]=value;}
  reportValidity(){return true;}
  get childElementCount(){return this.children.length;}
  showModal(){this.open=true;}
  close(){this.open=false;this.dispatchEvent(new Event('close'));}
  remove(){}
}
const all=root=>[root,...root.children.flatMap(all)];
const named=(root,tag,text)=>all(root).find(item=>item.tagName===tag&&item.textContent===text);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const schema={type:'object',properties:{title:{type:'string',minLength:1,maxLength:20},idempotencyKey:{type:'string',minLength:1}},
  required:['title','idempotencyKey'],additionalProperties:false};
function fixture(){
  const saved={document:globalThis.document,window:globalThis.window};
  const document={body:new Element('body'),createElement:tag=>new Element(tag)};
  globalThis.document=document;globalThis.window=new EventTarget();
  const root=new Element(),life=new AbortController();
  return {root,document,life,dispose(){life.abort();globalThis.document=saved.document;globalThis.window=saved.window;}};
}

test('server write detail previews fixed parameters and submits an approval request without executing it',async()=>{
  const f=fixture();
  try{
    const calls=[];
    const spec={id:'synthetic.write',version:1,effect:'write',serverEffect:'external',available:true,inputs:schema};
    mountServerTool(f.root,spec,{access:{id:'42'},signal:f.life.signal,async request(path,payload){
      calls.push([path,payload]);
      if(path==='requests')return payload?{id:'synthetic-request',state:'pending'}:{requests:[]};
      if(path==='proposals')return {proposals:[]};
      assert.fail('detail must not execute or approve requests');
    }});
    const form=all(f.root).find(item=>item.tagName==='form');
    const input=all(form).find(item=>item.tagName==='input'&&item.value==='');input.value='Synthetic';
    form.dispatchEvent(new Event('input'));
    form.dispatchEvent(new Event('submit',{cancelable:true}));await tick();
    assert.equal(calls.filter(([,body])=>body).length,0);
    const dialog=f.document.body.children.find(item=>item.tagName==='dialog');assert.ok(dialog?.open);
    input.value='Changed after preview';
    await named(dialog,'button','确认提交申请').onclick();
    const writes=calls.filter(([,body])=>body);assert.equal(writes.length,1);
    assert.equal(writes[0][0],'requests');assert.equal(writes[0][1].parameters.title,'Synthetic');
    assert.equal(writes[0][1].parameters.idempotencyKey,writes[0][1].idempotencyKey);
    assert.match(all(f.root).map(item=>item.textContent).join('\n'),/尚未执行/);
  }finally{f.dispose();}
});

test('uncertain server writes remain blocked until the user reconciles the receipt',async()=>{
  const f=fixture();
  try{
    let writes=0;
    mountServerTool(f.root,{id:'synthetic.write',version:1,effect:'write',serverEffect:'external',available:true,inputs:schema},
      {access:{id:'42'},signal:f.life.signal,async request(path,payload){
        if(payload){writes++;throw Object.assign(new Error('synthetic interruption'),{uncertain:true});}
        return path==='requests'?{requests:[]}:{proposals:[]};
      }});
    const form=all(f.root).find(item=>item.tagName==='form');all(form).find(item=>item.tagName==='input'&&item.value==='').value='Synthetic';
    form.dispatchEvent(new Event('input'));
    form.dispatchEvent(new Event('submit',{cancelable:true}));await tick();
    const dialog=f.document.body.children.find(item=>item.tagName==='dialog');
    await named(dialog,'button','确认提交申请').onclick();
    assert.equal(named(f.root,'button','预览操作').disabled,true);
    form.dispatchEvent(new Event('submit',{cancelable:true}));await tick();assert.equal(writes,1);
    await named(f.root,'button','刷新此工具回执').onclick();assert.equal(writes,1);
  }finally{f.dispose();}
});
