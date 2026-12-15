/* Account/site scoped plugin manifests and data. A bad record is never replaced by defaults. */
const bytes=value=>new TextEncoder().encode(typeof value==='string'?value:JSON.stringify(value)).byteLength;
const object=value=>!!value&&Object.getPrototypeOf(value)===Object.prototype;
const text=(value,n)=>typeof value==='string'&&value.trim().length>0&&Array.from(value).length<=n;
export function checkedData(value,depth=0){
  if(depth>10)throw Error('插件数据层级超过上限');
  if(value===null||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value)||typeof value==='string'&&bytes(value)<=32768)return value;
  if(Array.isArray(value)&&value.length<=200)return value.map(item=>checkedData(item,depth+1));
  if(object(value)&&Object.keys(value).length<=64){const result={};for(const [key,item]of Object.entries(value)){if(['__proto__','prototype','constructor'].includes(key)||key.length>100)throw Error('插件数据字段无效');result[key]=checkedData(item,depth+1);}return result;}
  throw Error('插件数据只能包含有界的 JSON 值');
}
export function validateInterestManifest(input){
  if(!object(input)||bytes(input)>98304||Object.keys(input).some(key=>!['schema','id','name','version','description','permissions','code','config'].includes(key)))throw Error('插件清单字段或大小无效');
  if(input.schema!==1||!/^user\.[a-z][a-z0-9.-]{0,47}$/.test(input.id||'')||!text(input.name,40)||!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(input.version||'')||typeof input.description!=='string'||input.description.length>240)throw Error('请填写插件标识、名称、版本和说明');
  if(!Array.isArray(input.permissions)||input.permissions.length>1||input.permissions.some(value=>value!=='local-storage'))throw Error('当前插件只支持自己的本机存储权限');
  if(typeof input.code!=='string'||!input.code.trim()||bytes(input.code)>65536)throw Error('插件代码须为1至65536字节');
  const config=checkedData(input.config??{});if(!object(config)||bytes(config)>8192)throw Error('插件配置超过上限');
  return {schema:1,id:input.id,name:input.name.trim(),version:input.version,description:input.description.trim(),permissions:[...input.permissions],code:input.code,config};
}
export function interestScope(account,site='origin'){
  if(!/^\d{1,20}$/.test(String(account))||site!=='origin'&&!/^[a-f0-9]{64}$/.test(site))throw Error('兴趣插件账号尚未核验');return site+':'+account;
}
export function createInterestRegistry(storage,scope,{lock=globalThis.navigator?.locks}={}){
  if(!/^(origin|[a-f0-9]{64}):\d{1,20}$/.test(scope))throw Error('兴趣插件空间无效');
  const key='nebula.interest.plugins.v1:'+scope;
  function read(){
    const raw=storage.getItem(key);if(raw===null)return {schema:1,plugins:[]};let state;try{state=JSON.parse(raw);}catch{throw Error('本机插件记录损坏，原数据已保留');}
    if(!object(state)||state.schema!==1||!Array.isArray(state.plugins)||state.plugins.length>20)throw Error('本机插件记录异常，原数据已保留');
    const ids=new Set();for(const row of state.plugins){validateInterestManifest(row.manifest);if(ids.has(row.manifest.id)||typeof row.enabled!=='boolean'||!Number.isSafeInteger(row.revision)||row.revision<1||!Number.isSafeInteger(row.dataVersion??0)||bytes(row.data)>65536)throw Error('本机插件记录异常，原数据已保留');checkedData(row.data);ids.add(row.manifest.id);}
    return state;
  }
  async function change(work){
    if(!lock?.request)throw Error('当前环境无法安全保存插件，请使用新版桌面或 HTTPS 网页');
    return lock.request(key,async()=>{const state=read(),result=await work(state);const encoded=JSON.stringify(state);if(bytes(encoded)>3*1024*1024)throw Error('本机插件总容量超过3 MiB，原数据未更改');storage.setItem(key,encoded);return result;});
  }
  return Object.freeze({key,read,
    install:async(input,{replace=false}={})=>{const manifest=validateInterestManifest(input);return change(state=>{const row=state.plugins.find(item=>item.manifest.id===manifest.id);if(row&&!replace)throw Error('已有同名标识，请使用编辑更新入口');if(row){row.manifest=manifest;row.revision++;row.enabled=true;}else{if(state.plugins.length>=20)throw Error('最多保留20个兴趣插件');state.plugins.push({manifest,enabled:true,data:{},revision:1});}return manifest;});},
    enable:(id,enabled)=>change(state=>{const row=state.plugins.find(item=>item.manifest.id===id);if(!row)throw Error('插件不存在');row.enabled=!!enabled;row.revision++;}),
    move:(id,offset)=>change(state=>{if(![-1,1].includes(offset))throw Error('排序方向无效');const index=state.plugins.findIndex(row=>row.manifest.id===id),next=index+offset;if(index<0||next<0||next>=state.plugins.length)return;[state.plugins[index],state.plugins[next]]=[state.plugins[next],state.plugins[index]];}),
    write:(id,revision,value,expectedDataVersion)=>change(state=>{const row=state.plugins.find(item=>item.manifest.id===id);if(!row||!row.enabled||row.revision!==revision||!row.manifest.permissions.includes('local-storage'))throw Error('插件已停用、版本变化或未授权保存');if(expectedDataVersion!==(row.dataVersion??0))throw Error('插件数据已在其他窗口变化，请重新打开；未覆盖原记录');const data=checkedData(value);if(bytes(data)>65536)throw Error('单插件数据超过64 KiB');row.data=data;row.dataVersion=(row.dataVersion??0)+1;return row.dataVersion;}),
  });
}
export const interestTemplates={
  cards:{name:'兴趣卡片',description:'用自己的内容创建一个兴趣入口。',code:`nebula.render({title:nebula.config.title||'我的兴趣',body:'在编辑窗口修改代码和配置，就能定义自己的兴趣板块。',cards:[{title:'想做的事',body:'记录一个小目标。'},{title:'正在探索',body:'把新发现写在这里。'}],actions:[]});`},
  reading:{name:'阅读清单',description:'保存自己的书单和阅读进度。',code:`const data=nebula.data;\ndata.books=Array.isArray(data.books)?data.books:[];\nif(nebula.action.id==='add'&&nebula.action.values.book?.trim()){data.books.push(nebula.action.values.book.trim().slice(0,120));await nebula.save(data);}\nnebula.render({title:'我的阅读清单',body:'书单只保存在这个插件的本机空间。',cards:data.books.slice(-50).map(book=>({title:book,body:''})),fields:[{id:'book',label:'书名',type:'text'}],actions:[{id:'add',label:'加入书单'}]});`},
  notes:{name:'兴趣随记',description:'适用于摄影、编程或机器人学习笔记。',code:`const data=nebula.data;\nif(nebula.action.id==='save'){data.note=nebula.action.values.note||'';await nebula.save(data);}\nnebula.render({title:nebula.config.title||'兴趣随记',body:'编辑后点击保存。',fields:[{id:'note',label:'我的记录',type:'textarea',value:data.note||''}],actions:[{id:'save',label:'保存记录'}]});`}
};
