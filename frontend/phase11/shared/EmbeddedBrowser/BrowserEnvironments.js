/* Names and notes are configuration, never browser authentication data. */
(() => {
  function mount(root,request,layout=()=>{}){
    const box=document.createElement('dialog');box.className='browser-environments';const summary=document.createElement('h2');summary.textContent='浏览器环境 · 默认';
    const status=document.createElement('p');status.setAttribute('role','status');const list=document.createElement('div'),form=document.createElement('form');let current=null,editing='';
    const node=(tag,text)=>{const item=document.createElement(tag);if(text!==undefined)item.textContent=text;return item;};
    const fields={};for(const [id,label,limit]of [['name','环境名称',64],['notes','备注',256],['tags','标签（空格分隔）',128],['startUrl','启动网址',4096]]){const row=node('label',label),input=node('input');input.maxLength=limit;input.name=id;input.setAttribute('aria-label',label);fields[id]=input;row.append(input);form.append(row);}
    fields.startUrl.value='https://www.zhipin.com/';const save=node('button','创建环境');save.type='submit';const cancel=node('button','取消编辑');cancel.type='button';cancel.hidden=true;form.append(save,cancel);
    function reset(){editing='';fields.name.value='';fields.notes.value='';fields.tags.value='';fields.startUrl.value='https://www.zhipin.com/';save.textContent='创建环境';cancel.hidden=true;}
    cancel.onclick=reset;
    form.onsubmit=event=>{event.preventDefault();const values=Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.value.trim()]));if(!values.name){status.textContent='请填写环境名称';return;}values.tags=values.tags.split(/\s+/).filter(Boolean);if(values.tags.length>6||values.tags.some(tag=>Array.from(tag).length>32)){status.textContent='最多6个标签，每个不超过32字';return;}try{const url=new URL(values.startUrl);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error();values.startUrl=url.href;}catch{status.textContent='请输入不含账号密码的HTTP或HTTPS网址';return;}
      save.disabled=true;request(editing?'environment_update':'environment_add',{...(editing?{id:editing}:{}),fields:values});};
    const trigger=node('button','浏览器环境');trigger.type='button';trigger.dataset.browserEnvironments='';trigger.onclick=()=>{box.showModal();request('environment_list');layout();};const toolbar=root.querySelector('.embedded-browser-actions');toolbar.insertBefore(trigger,toolbar.querySelector('.embedded-browser-more'));
    const dismiss=node('button','返回浏览器');dismiss.type='button';dismiss.onclick=()=>box.close();
    box.append(summary,node('p','最多保存8个环境，同时保留2个已打开环境。切换会保留网页；关闭只结束窗口，登录与插件资料保留。'),status,list,form,dismiss);document.body.append(box);box.addEventListener('close',layout);
    return {receive(value){
      if(value?.nativeBrowserEnvironments!==true||!/^[a-f0-9]{64}$/.test(value.ownerKey||'')||!Array.isArray(value.environments)||value.environments.length>8)return;
      current=value;save.disabled=false;status.textContent='';reset();list.replaceChildren();const active=value.environments.find(row=>row.id===value.activeId);summary.textContent='浏览器环境 · '+(active?.name||'默认');if(value.event==='selected')box.close();
      for(const row of value.environments){const item=node('article');item.className='browser-environment-row';item.append(node('strong',row.name),node('p',[row.notes,...row.tags].filter(Boolean).join(' · ')),node('small',(row.active?'当前 · ':'')+(row.opened?'已打开':'未打开')+' · 预装 '+row.plugin));
        const choose=node('button',row.active&&row.opened?'当前环境':'打开 / 切换');choose.type='button';choose.disabled=row.active&&row.opened;choose.onclick=()=>request('environment_activate',{id:row.id});
        const close=node('button','关闭窗口（保留资料）');close.type='button';close.disabled=!row.opened;close.onclick=()=>request('environment_close',{id:row.id});
        const edit=node('button','编辑');edit.type='button';edit.onclick=()=>{editing=row.id;fields.name.value=row.name;fields.notes.value=row.notes;fields.tags.value=row.tags.join(' ');fields.startUrl.value=row.startUrl;save.textContent='保存环境';cancel.hidden=false;};item.append(choose,close,edit);list.append(item);
      }layout();
    },error(message){status.textContent=message;save.disabled=false;if(!box.open)box.showModal();layout();},dispose(){box.close();box.remove();trigger.remove();},get activeId(){return current?.activeId||'default';}};
  }
  globalThis.NebulaBrowserEnvironments={mount};
})();
