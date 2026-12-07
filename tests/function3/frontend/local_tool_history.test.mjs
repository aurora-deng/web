import test from 'node:test';
import assert from 'node:assert/strict';
import {showLocalTool} from '../../../frontend/phase11/tools/LocalTools/LocalTools.js';

class Element extends EventTarget{
  constructor(tag='div'){super();this.tagName=tag;this.children=[];this.textContent='';this.value='';this.disabled=false;}
  append(...items){this.children.push(...items);}
  insertBefore(item,before){this.children.splice(this.children.indexOf(before),0,item);}
  replaceChildren(...items){this.children=items;this.textContent='';}
  setAttribute(){}
  reportValidity(){return true;}
  get childElementCount(){return this.children.length;}
}
const all=root=>[root,...root.children.flatMap(all)];
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('opening a local read tool restores its private receipts without executing a new query',async()=>{
  const saved={document:globalThis.document,location:globalThis.location};
  globalThis.document={createElement:tag=>new Element(tag)};globalThis.location={hash:''};
  try{
    const root=new Element(),calls=[];let queries=0;
    const api={async request(path,options){
      calls.push([path,options]);
      if(path==='/tools/queries/query_my_profile')return [{id:'saved',tool:'query_my_profile',state:'completed',result:{name:'Saved synthetic profile'}}];
      assert.equal(path,'/tools/query');assert.equal(options.method,'POST');assert.deepEqual(options.data,{tool:'query_my_profile'});
      queries++;return {name:'Current synthetic profile'};
    }};
    showLocalTool(root,api,{id:'query_my_profile',label:'Synthetic profile',effect:'read',available:true,
      inputs:{type:'object',properties:{},additionalProperties:false}});
    await tick();assert.equal(queries,0);assert.match(all(root).map(item=>item.textContent).join('\n'),/Saved synthetic profile/);
    const form=all(root).find(item=>item.tagName==='form');
    await form.onsubmit({preventDefault(){}});
    assert.equal(queries,1);assert.match(all(root).map(item=>item.textContent).join('\n'),/Current synthetic profile/);
    const refresh=all(root).find(item=>item.tagName==='button'&&item.textContent==='刷新本机历史');
    await refresh.onclick();assert.equal(queries,1);assert.equal(calls.filter(([path])=>path.startsWith('/tools/queries/')).length,3);
  }finally{globalThis.document=saved.document;globalThis.location=saved.location;}
});
