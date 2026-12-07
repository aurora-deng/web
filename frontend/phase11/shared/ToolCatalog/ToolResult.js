const element=(tag,text)=>{const item=document.createElement(tag);if(text!==undefined)item.textContent=String(text);return item;};

/** Bounded, text-only rendering. Tool output never becomes markup or executable links. */
export function showToolResult(root,value,{logs='',graphic}={}){
  const tabs=element('div');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','工具结果');
  const structured=element('section'),images=element('section'),raw=element('section');
  const pages=[['结构化',structured],['图形',images],['原始日志',raw]];
  const scalar=item=>item==null?'—':typeof item==='object'?JSON.stringify(item).slice(0,2000):String(item).slice(0,2000);
  const rows=Array.isArray(value)?value.slice(0,100):value&&typeof value==='object'?Object.entries(value).slice(0,100).map(([field,item])=>({字段:field,内容:scalar(item)})):null;
  if(rows?.length){
    const keys=[...new Set(rows.flatMap(row=>row&&typeof row==='object'&&!Array.isArray(row)?Object.keys(row):['内容']))].slice(0,16);
    const table=element('table'),head=element('tr');
    for(const key of keys)head.append(element('th',key));table.append(head);
    for(const row of rows){const line=element('tr');for(const key of keys)line.append(element('td',scalar(typeof row==='object'&&row?row[key]:row)));table.append(line);}
    structured.append(table);
    if(Array.isArray(value)&&value.length>100)structured.append(element('p','此处展示前 100 行；完整内容可查看原始结果。'));
  }else structured.append(element('p',scalar(value)));
  if(graphic)graphic(images);
  if(!images.childElementCount)images.append(element('p','此回执没有可显示的图形。'));
  raw.append(element('pre',logs||JSON.stringify(value,null,2)));
  const select=page=>pages.forEach(([label,panel],index)=>{panel.hidden=panel!==page;tabs.children[index].setAttribute('aria-selected',String(panel===page));});
  for(const [label,panel] of pages){const control=element('button',label);control.type='button';control.className='ds-button';
    control.setAttribute('role','tab');control.onclick=()=>select(panel);tabs.append(control);}
  root.replaceChildren(tabs,...pages.map(([,panel])=>panel));select(structured);
}
