import {createInterestRegistry,interestScope,interestTemplates,validateInterestManifest,checkedData} from './InterestRegistry.js?v=a57629ead48a5ad2';
import {createInterestRuntime} from './InterestRuntime.js?v=a57629ead48a5ad2';
const style=document.createElement('link');style.rel='stylesheet';style.href='/phase11/interest/InterestWorkspace.css?v=a57629ead48a5ad2';document.head.append(style);

const element=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
const control=(label,action)=>{const node=element('button',label);node.type='button';node.onclick=()=>Promise.resolve().then(action).catch(error=>{node.closest('dialog')?.querySelector('[role=status]')?.replaceChildren(document.createTextNode(error.message));});return node;};
function renderView(root,view,onAction){
  root.replaceChildren(element('h2',view.title),element('p',view.body));
  const cards=element('div',undefined,'interest-cards');for(const card of view.cards){const row=element('article',undefined,'interest-card');row.append(element('h3',card.title),element('p',card.body));cards.append(row);}root.append(cards);
  const form=element('form'),fields=new Map();
  for(const field of view.fields){const label=element('label',field.label),input=element(field.type==='textarea'?'textarea':'input');if(field.type!=='textarea')input.type=field.type;input.setAttribute('aria-label',field.label);input.name=field.id;if(field.type==='checkbox')input.checked=field.value===true;else input.value=String(field.value);if(field.type==='text'||field.type==='textarea')input.maxLength=8000;fields.set(field.id,input);label.append(input);form.append(label);}
  form.onsubmit=event=>event.preventDefault();const actions=element('div',undefined,'interest-actions');for(const action of view.actions)actions.append(control(action.label,()=>onAction({id:action.id,values:Object.fromEntries([...fields].map(([key,node])=>[key,node.type==='checkbox'?node.checked:node.value]))})));form.append(actions);root.append(form);
}
export function mountInterestWorkspace({account,site,main=document.querySelector('.community-main'),sidebar=document.querySelector('.community-sidebar')}){
  const registry=createInterestRegistry(localStorage,interestScope(account,site));
  const nav=element('nav',undefined,'interest-plugin-nav');nav.setAttribute('aria-label','我的兴趣插件');
  const add=control('＋ 添加兴趣插件',()=>showEditor());add.className='interest-add';sidebar.querySelector('nav').after(add,nav);
  const surface=element('main',undefined,'community-main interest-plugin-surface');surface.hidden=true;main.after(surface);
  const status=element('p','', 'interest-plugin-status');status.setAttribute('role','status');const sidebarStatus=element('p','','interest-sidebar-status');sidebarStatus.setAttribute('role','status');sidebar.append(sidebarStatus);
  const title=element('h1'),view=element('section'),toolbar=element('div',undefined,'interest-actions');let selected='',runtime=null,currentRevision=0,disposed=false;
  toolbar.append(control('返回广场',()=>select('plaza')),control('重新运行',()=>select(selected)),control('编辑插件',()=>showEditor(selected)),control('管理插件',()=>showManager()));surface.append(title,toolbar,status,view);
  const dialog=element('dialog',undefined,'interest-editor'),manager=element('dialog',undefined,'interest-manager');document.body.append(dialog,manager);
  let previewRuntime=null;
  const fail=error=>{status.textContent=error.message||String(error);sidebarStatus.textContent=status.textContent;};add.onclick=()=>{try{showEditor();}catch(error){fail(error);}};
  function rows(){return registry.read().plugins;}
  function navigation(){nav.replaceChildren();for(const row of rows().filter(row=>row.enabled)){const link=element('a',row.manifest.name);link.href='/interest?tab='+encodeURIComponent(row.manifest.id);link.dataset.interestPlugin=row.manifest.id;link.setAttribute('aria-current',selected===row.manifest.id?'page':'false');link.onclick=event=>{event.preventDefault();select(row.manifest.id);};nav.append(link);}
    nav.append(control('管理我的插件',()=>showManager()));}
  function select(id){
    runtime?.dispose();runtime=null;selected=id==='plaza'?'':id;main.hidden=!!selected;surface.hidden=!selected;
    if(selected)document.body.dataset.interestPlugin=selected;else delete document.body.dataset.interestPlugin;
    const url=new URL(location.href);if(selected)url.searchParams.set('tab',selected);else url.searchParams.delete('tab');history.replaceState(history.state,'',url);
    try{
      navigation();if(!selected)return;
      const row=rows().find(row=>row.manifest.id===selected&&row.enabled);if(!row){selected='';select('plaza');return;}
      title.textContent=row.manifest.name;status.textContent='正在启动插件…';view.replaceChildren();currentRevision=row.revision;
      runtime=createInterestRuntime({row,registry,onView:model=>{renderView(view,model,action=>{status.textContent='正在处理…';runtime?.run(action).catch(fail);});status.textContent='';},onError:message=>{status.textContent=message;},onSettled:()=>{status.textContent=status.textContent==='正在处理…'?'已完成':status.textContent;}});
      runtime.run().catch(fail);
    }catch(error){fail(error);}
  }
  function prepareManifest(row,template='cards'){
    if(row)return structuredClone(row.manifest);const model=interestTemplates[template];return {schema:1,id:'user.interest-'+crypto.randomUUID().slice(0,8),name:model.name,version:'1.0.0',description:model.description,permissions:template==='cards'?[]:['local-storage'],config:{},code:model.code};
  }
  function exportManifest(row){const url=URL.createObjectURL(new Blob([JSON.stringify(row.manifest,null,2)+'\n'],{type:'application/json'}));const a=element('a');a.href=url;a.download=row.manifest.id+'.nebula-interest.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  function showManager(){
    manager.replaceChildren(element('h2','管理我的兴趣插件'),element('p','内置广场始终保留。停用仅隐藏入口，代码、配置和插件记录都会保留。'));
    const feedback=element('p');feedback.setAttribute('role','status');
    try{for(const row of rows()){
      const item=element('article',undefined,'interest-card');item.append(element('h3',row.manifest.name+' · '+row.manifest.version),element('p',row.manifest.description),element('small',row.enabled?'已启用':'已停用 · 数据保留'));
      item.append(control(row.enabled?'停用':'启用',async()=>{await registry.enable(row.manifest.id,!row.enabled);if(row.enabled&&selected===row.manifest.id)select('plaza');navigation();showManager();}),control('编辑',()=>{manager.close();showEditor(row.manifest.id);}),control('上移',async()=>{await registry.move(row.manifest.id,-1);navigation();showManager();}),control('下移',async()=>{await registry.move(row.manifest.id,1);navigation();showManager();}),control('导出插件（不含记录）',()=>exportManifest(row)));manager.append(item);
    }}catch(error){feedback.textContent=error.message;}
    manager.append(feedback,control('添加插件',()=>{manager.close();showEditor();}),control('关闭',()=>manager.close()));if(!manager.open)manager.showModal();
  }
  function showEditor(id,imported){
    previewRuntime?.dispose();previewRuntime=null;
    const row=id?rows().find(row=>row.manifest.id===id):null;let manifest=imported||prepareManifest(row);dialog.replaceChildren(element('h2',row?'编辑兴趣插件':'添加兴趣插件'));
    const template=element('select');template.setAttribute('aria-label','插件模板');for(const [id,item]of Object.entries(interestTemplates)){const option=element('option',item.name);option.value=id;template.append(option);}template.disabled=!!row||!!imported;
    const inputs={};for(const [key,label]of [['name','插件名称'],['id','插件标识'],['version','版本'],['description','说明']]){const field=element('label',label),input=element('input');input.setAttribute('aria-label',label);input.value=manifest[key];input.maxLength=key==='description'?240:80;if(key==='id'&&row)input.readOnly=true;inputs[key]=input;field.append(input);dialog.append(field);}
    const permission=element('input');permission.type='checkbox';permission.checked=manifest.permissions.includes('local-storage');const grant=element('label');grant.append(permission,document.createTextNode('允许保存此插件自己的本机记录（最多64 KiB）'));
    const config=element('textarea');config.value=JSON.stringify(manifest.config,null,2);config.rows=3;config.setAttribute('aria-label','插件配置 JSON');
    const code=element('textarea');code.value=manifest.code;code.rows=12;code.spellcheck=false;code.setAttribute('aria-label','插件 JavaScript 代码');
    const preview=element('section',undefined,'interest-plugin-preview'),feedback=element('p');feedback.setAttribute('role','status');
    const get=()=>validateInterestManifest({schema:1,...Object.fromEntries(Object.entries(inputs).map(([name,node])=>[name,node.value.trim()])),permissions:permission.checked?['local-storage']:[],config:JSON.parse(config.value),code:code.value});
    template.onchange=()=>{manifest=prepareManifest(null,template.value);for(const [key,input]of Object.entries(inputs))input.value=manifest[key];permission.checked=manifest.permissions.includes('local-storage');config.value=JSON.stringify(manifest.config,null,2);code.value=manifest.code;};
    const file=element('input');file.type='file';file.accept='.json,application/json';file.hidden=true;file.setAttribute('aria-label','导入本机兴趣插件');
    file.onchange=async()=>{try{const input=file.files?.[0];if(!input)return;if(input.size>98304)throw Error('插件包超过96 KiB');const parsed=validateInterestManifest(JSON.parse(await input.text()));const exists=rows().find(row=>row.manifest.id===parsed.id);showEditor(exists?.manifest.id,parsed);}catch(error){feedback.textContent='导入失败：'+error.message;}};
    const runPreview=control('预览代码（不保存）',async()=>{
      previewRuntime?.dispose();const manifest=get(),testRow={manifest,revision:1,enabled:true,data:{}};let data={};
      const memory={read:()=>({plugins:[{...testRow,data}]}),write:async(id,revision,value)=>{if(!manifest.permissions.includes('local-storage'))throw Error('未授权存储');data=checkedData(value);}};
      preview.replaceChildren();feedback.textContent='预览只使用临时空数据；编辑器关闭后停止。';previewRuntime=createInterestRuntime({row:testRow,registry:memory,onView:model=>renderView(preview,model,action=>previewRuntime?.run(action)),onError:message=>{feedback.textContent=message;}});await previewRuntime.run();
    });
    const save=control(row?'确认更新并启用':'确认安装并启用',async()=>{const manifest=get();await registry.install(manifest,{replace:!!row});dialog.close();navigation();select(manifest.id);});
    dialog.append(element('label','选择模板'),template,control('导入本机插件 JSON',()=>file.click()),file,grant,element('label','配置（JSON）'),config,element('label','代码（使用 nebula.render / nebula.save / nebula.action）'),code,element('p','启用后在打开该板块时运行。插件通过受限组件显示界面，只获得勾选的自身存储权限；模板接口见开发说明。'),feedback,runPreview,save,control('取消',()=>dialog.close()),preview);
    if(!dialog.open)dialog.showModal();
  }
  dialog.addEventListener('close',()=>{previewRuntime?.dispose();previewRuntime=null;});
  const treeView=()=>{if(selected)select('plaza');};addEventListener('nebula:tree-view',treeView);
  const identity=()=>{runtime?.dispose();previewRuntime?.dispose();dialog.close();manager.close();selected='';surface.hidden=true;main.hidden=true;nav.replaceChildren();sidebarStatus.textContent='';add.disabled=true;};addEventListener('nebula:companion-identity',identity);
  const storage=event=>{if(event.key!==registry.key)return;try{navigation();const row=rows().find(row=>row.manifest.id===selected);if(selected&&(!row?.enabled||row.revision!==currentRevision)){runtime?.dispose();runtime=null;status.textContent='插件已在另一窗口变更，返回广场后可重新打开。';}}catch(error){fail(error);}};addEventListener('storage',storage);
  const dispose=()=>{if(disposed)return;disposed=true;runtime?.dispose();previewRuntime?.dispose();removeEventListener('nebula:tree-view',treeView);removeEventListener('nebula:companion-identity',identity);removeEventListener('storage',storage);nav.remove();add.remove();sidebarStatus.remove();surface.remove();dialog.remove();manager.remove();delete document.body.dataset.interestPlugin;};
  addEventListener('pagehide',event=>{if(event.persisted){runtime?.dispose();runtime=null;previewRuntime?.dispose();previewRuntime=null;status.textContent='插件已暂停，点击重新运行可继续；已保存记录保留。';}else dispose();});
  select(new URL(location.href).searchParams.get('tab')||'plaza');
  return {dispose,select,registry};
}
