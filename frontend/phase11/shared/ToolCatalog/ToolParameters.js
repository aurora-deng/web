import '../../agent-control/SchemaForm/SchemaForm.js?v=43914d5e2e64ea2c';

function valid(schema,value,path='参数'){
  if(Object.hasOwn(schema,'const')&&value!==schema.const)throw new Error(path+'须使用登记值。');
  if(Array.isArray(schema.enum)&&!schema.enum.includes(value))throw new Error(path+'须从登记选项中选择。');
  if(schema.type==='object'){
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(path+'需要对象。');
    for(const key of schema.required||[])if(!Object.hasOwn(value,key))throw new Error(path+'.'+key+'为必填项。');
    for(const [key,item] of Object.entries(value)){
      if(!Object.hasOwn(schema.properties||{},key)){if(schema.additionalProperties===false)throw new Error('存在未登记参数。');continue;}
      valid(schema.properties[key],item,path+'.'+key);
    }
  }else if(schema.type==='array'){
    if(!Array.isArray(value)||value.length<(schema.minItems||0)||value.length>(schema.maxItems??100))throw new Error(path+'数量不符合登记范围。');
    if(schema.uniqueItems&&new Set(value.map(item=>JSON.stringify(item))).size!==value.length)throw new Error(path+'不能重复。');
    for(const item of value)if(schema.items)valid(schema.items,item,path);
  }else if(schema.type==='string'){
    if(typeof value!=='string'||value.length<(schema.minLength??0)||value.length>(schema.maxLength??32768))throw new Error(path+'长度不符合登记范围。');
    // Schema patterns remain server-validated. Do not execute arbitrary remote regular expressions in the UI.
  }else if(schema.type==='number'||schema.type==='integer'){
    if(typeof value!=='number'||!Number.isFinite(value)||(schema.type==='integer'&&!Number.isSafeInteger(value))||
      value<(schema.minimum??-Infinity)||value>(schema.maximum??Infinity))throw new Error(path+'数值不符合登记范围。');
  }else if(schema.type==='boolean'&&typeof value!=='boolean')throw new Error(path+'需要开关值。');
  return value;
}
export {valid as validateToolParameters};

export function toolParameters(schema,initial={}){
  const form=document.createElement('form');
  const fields=document.createElement('div');
  const advanced=document.createElement('details');
  const title=document.createElement('summary');title.textContent='编辑 JSON';
  const json=document.createElement('textarea');json.maxLength=32768;json.rows=5;json.setAttribute('aria-label','工具参数 JSON');
  let value=initial,editing=false;
  const update=next=>{value=next;if(!editing)json.value=JSON.stringify(next,null,2);};
  const mount=()=>globalThis.nebulaAgentSchemaForm.mount(fields,schema,value,update);
  mount();value=fields.nebulaSchemaRead?.()||value;json.value=JSON.stringify(value,null,2);
  json.addEventListener('input',()=>{editing=true;});
  form.addEventListener('submit',event=>event.preventDefault());
  advanced.append(title,json);form.append(fields,advanced);
  const read=(report=true)=>{
    if(report&&!form.reportValidity())return null;
    if(!report&&form.checkValidity&&!form.checkValidity())throw new Error('请补齐符合范围的必填参数。');
    if(editing){try{value=JSON.parse(json.value);}catch{throw new Error('参数不是有效 JSON。');}}
    else if(fields.nebulaSchemaRead)value=fields.nebulaSchemaRead();
    return valid(schema,value);
  };
  return {form,read:()=>read(),issue(){try{read(false);return '';}catch(error){return error.message;}}};
}
