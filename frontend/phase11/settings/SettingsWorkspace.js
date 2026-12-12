import { mountNavigation } from '../shared/AppNavigation/AppNavigation.js?v=aaa21dfee9a5e099';
import { BusinessApi } from '../shared/BusinessApi/BusinessApi.js?v=aaa21dfee9a5e099';
import { webAiApi } from '../ai/WebAiApi/WebAiApi.js?v=aaa21dfee9a5e099';
import { LocalAssistantApi } from '../shared/LocalAssistantApi/LocalAssistantApi.js?v=aaa21dfee9a5e099';

mountNavigation('settings');
const byId = id => document.getElementById(id);
const mode = location.pathname.endsWith('/mcp') ? 'mcp' : location.pathname.endsWith('/skills') ? 'skills' : 'models';
const labels = mode === 'models'
  ? { title:'模型管理', description:'查看本站已配置的模型和这台电脑的 Ollama 模型。', list:'已发现的模型' }
  : mode === 'mcp' ? {title:'MCP 管理',description:'连接此电脑已登记的服务，核对授权与执行记录。',list:'服务与工具'}
  : { title:'技能管理', description:'选择要在这台电脑使用的已登记技能。', list:'已登记的技能' };
document.title = `${labels.title} · NEBULA`;
byId('settings-title').textContent = labels.title;
byId('settings-description').textContent = labels.description;
byId('settings-list-title').textContent = labels.list;

function state(message, { action, error } = {}) {
  const box = document.createElement('div'); box.className = 'settings-state';
  const description = document.createElement('p'); description.textContent = message; box.append(description);
  if (action) { const link = document.createElement('a'); link.href = action.href; link.textContent = action.label; box.append(link); }
  if (error) { const detail = document.createElement('details'); const title = document.createElement('summary'); title.textContent = '错误详情'; detail.append(title, document.createTextNode(error)); box.append(detail); }
  byId('settings-list').replaceChildren(box);
}

function listing(items, note, host) {
  const list = document.createElement('ul'); list.className = 'settings-directory';
  for (const item of items) {
    const row = document.createElement('li');
    const title = document.createElement('strong'); title.textContent = item.name;
    const source = document.createElement('span'); source.className = 'settings-source'; source.textContent = item.source;
    const detail = document.createElement('small'); detail.textContent = item.detail;
    row.append(title, source, detail); list.append(row);
  }
  const help = document.createElement('p'); help.className = 'settings-note'; help.textContent = note;
  host.replaceChildren(list, help);
}

let modelPanel;

async function readModels() {
  modelPanel?.abort();
  const life=modelPanel=new AbortController();
  const host=byId('settings-list');
  const site=document.createElement('section');
  const device=document.createElement('section');
  const deviceResults=document.createElement('div');
  const siteTitle=document.createElement('h3');
  const siteResults=document.createElement('div');
  const deviceTitle=document.createElement('h3');
  const deviceStatus=document.createElement('p');
  const button=document.createElement('button');
  siteTitle.textContent='本站模型';
  deviceTitle.textContent='本机 Ollama';
  siteResults.textContent='正在读取本站模型…';
  deviceStatus.textContent='点击探测后，从本机 Ollama 读取已安装模型。';
  deviceStatus.setAttribute('role','status');
  button.type='button';
  button.className='ds-button';
  button.textContent='探测本机 Ollama';
  site.append(siteTitle,siteResults);
  device.append(deviceTitle,button,deviceStatus,deviceResults);
  host.replaceChildren(site,device);
  window.addEventListener('pagehide', event=>{
    if (!event.persisted) life.abort();
  },{once:true,signal:life.signal});

  let probeTimer, probing=false;
  const inventory=new Map();
  life.signal.addEventListener('abort',()=>clearTimeout(probeTimer),{once:true});
  async function probe() {
    if (life.signal.aborted || probing) return;
    clearTimeout(probeTimer);
    probing=true;
    button.disabled=true;
    deviceStatus.textContent='正在读取本机 Ollama…';
    try {
      const {discoverOllamaModels}=await import('../shared/ModelConnection/ModelConnection.js?v=aaa21dfee9a5e099');
      const installed=await discoverOllamaModels({signal:AbortSignal.any([life.signal,AbortSignal.timeout(3500)])});
      if (life.signal.aborted) return;
      inventory.clear();
      for (const name of installed) inventory.set(name,true);
      deviceStatus.textContent=installed.length ? '在当前页面每 45 秒更新一次。' : 'Ollama 已启动，当前没有已安装的模型。';
    } catch {
      if (life.signal.aborted) return;
      for (const name of inventory.keys()) inventory.set(name,false);
      deviceStatus.textContent='无法连接本机 Ollama。可运行 ollama serve，或检查浏览器是否允许本地连接。';
    } finally {
      probing=false;
      button.disabled=false;
    }
    if (life.signal.aborted) return;
    const models=[...inventory].map(([name,available])=>({name,source:'Ollama',detail:available ? '可用' : '不可用'}));
    if (models.length) listing(models,'进入小研对话可选择已探测到的模型。',deviceResults);
    else deviceResults.replaceChildren();
    probeTimer=setTimeout(probe,45_000);
  }
  button.addEventListener('click',probe,{signal:life.signal});

  const api = new BusinessApi();
  const local = new LocalAssistantApi();
  let models;
  // Both entry points read the site's model registry. The local process is only the transport.
  try {
    await api.restore();
    models=await api.request(webAiApi.getAiWebModels({}),{signal:life.signal});
  } catch {
    if (life.signal.aborted) return;
    try {
      const capabilities=await local.start();
      if (capabilities.available) models=await local.request('/models',{signal:life.signal});
    } catch { /* Surface the unavailable state below. */ }
  }
  if (life.signal.aborted) return;
  const listed=(Array.isArray(models) ? models : []).filter(model=>model&&(!model.kind||model.kind==='chat'))
    .map(model=>({name:String(model.display_name || model.name || model.accountId), source:'本站',
      detail:String(model.runtime || '已配置')}));
  if (listed.length) listing(listed,'进入小研对话可选择已配置模型。',siteResults);
  else siteResults.textContent=Array.isArray(models) ? '本站当前没有可用模型。' : '本站模型目录暂不可用，请检查登录后重新读取。';
  if(api.user && !life.signal.aborted){
    const {mountModelRegistry}=await import('./ModelRegistry/ModelRegistry.js?v=aaa21dfee9a5e099');
    if(!life.signal.aborted) await mountModelRegistry(site,api,Array.isArray(models)?models:[],life.signal);
  }
}

async function readSkills() {
  const local = new LocalAssistantApi();
  try {
    const capabilities = await local.start();
    if (capabilities.available === false) { state('当前电脑未连接私人技能服务。请从本机入口打开后重试。', { action:{ href:'/agent', label:'打开小研' } }); return; }
    const skills = await local.request('/skills');
    if (!Array.isArray(skills) || !skills.length) { state('当前还没有已登记的技能。'); return; }
    const list=document.createElement('ul');
    list.className='settings-directory';
    const feedback=document.createElement('p');
    feedback.setAttribute('role','status');
    for (const skill of skills) {
      const row=document.createElement('li');
      const name=document.createElement('strong');
      name.textContent=skill.name;
      const label=document.createElement('small');
      label.textContent=skill.description;
      const options=document.createElement('div');
      options.className='settings-skill-actions';
      row.append(name,label,options);
      function add(text,action) {
        const button=document.createElement('button');
        button.type='button';
        button.className='ds-button';
        button.textContent=text;
        button.onclick=async()=>{
          if(action==='grant'&&!confirm('允许小研使用此技能？' + skill.description)) return;
          for(const control of options.children) control.disabled=true;
          try {
            await local.request('/skills/configure',{method:'POST',data:{id:skill.id,action,confirmed:action==='grant'}});
            await readSkills();
          } catch(error) {
            feedback.textContent=error.message;
            for(const control of options.children) control.disabled=false;
          }
        };
        options.append(button);
      }
      if (!skill.installed) add('安装内置技能','install');
      else {
        if (!skill.authorized) add('授权','grant');
        else {
          add(skill.enabled ? '停用' : '启用',skill.enabled ? 'disable' : 'enable');
          add('撤销授权','revoke');
        }
        add('卸载','remove');
      }
      list.append(row);
    }
    byId('settings-list').replaceChildren(list,feedback);
  } catch (error) { state('读取技能目录失败。请检查本机服务后重试。', { error:error.message }); }
}

async function load() {
  state('正在读取真实目录…');
  try {
    if(mode==='models') await readModels();
    else if(mode==='skills') await readSkills();
    else {
      const {mountMcpWorkspace}=await import('./McpWorkspace/McpWorkspace.js?v=aaa21dfee9a5e099');
      await mountMcpWorkspace(byId('settings-list'),byId('settings-reload'));
    }
  }
  catch (error) { state('目录暂不可用，请稍后重试。', { error:error.message }); }
}
byId('settings-reload').onclick = load;
load();
