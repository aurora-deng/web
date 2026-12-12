import {mountMatlabResult} from './MatlabResult/MatlabResult.js?v=aaa21dfee9a5e099';
import {mountNavigation} from '../shared/AppNavigation/AppNavigation.js?v=aaa21dfee9a5e099';
import {mountLocalReader} from './LocalReader.js?v=aaa21dfee9a5e099';
import {loadToolCatalog,toolHref} from '../shared/ToolCatalog/ToolCatalog.js?v=aaa21dfee9a5e099';
import {mountToolDetail} from '../shared/ToolCatalog/ToolDetail.js?v=aaa21dfee9a5e099';

mountNavigation('tools');
mountMatlabResult();
mountLocalReader();
const workspace = document.querySelector('.tools-workspace');
const cards = [...workspace.querySelectorAll('[data-tool-id]')];
const directory = document.getElementById('tools-directory');
const directoryStatus = document.getElementById('tools-directory-status');
const localHost = document.getElementById('tools-local');
const recentKey = 'nebula:tool-recent';
let registered = [];
let localError = '';
let nativeDetail;
let catalog,ready=false;
const builtins=[
  {id:'jobs',label:'求职工作台',description:'岗位、简历、JD 对照与投递记录。',group:'career',available:true},
  {id:'reader',label:'本地阅读与听书',description:'导入 TXT 或 Markdown，分章阅读并使用浏览器朗读。',group:'study',available:true},
  {id:'matlab',label:'MATLAB 结果工作区',description:'查看计算回执、导入已有曲线与 JSON。计算需桌面端依赖。',group:'study',available:true},
  {id:'crawler',label:'单页采集工作区',description:'核对采集范围、管理连接与查看采集回执。',group:'data',available:true},
].map(item=>({...item,key:'workspace:'+item.id,channel:'workspace',href:'/tools/'+item.id}));
const page=new AbortController();
const directoryControls=document.createElement('div');directoryControls.className='v5-tool-controls';
const toolSearch=document.createElement('input');toolSearch.type='search';toolSearch.placeholder='找一个工具';toolSearch.setAttribute('aria-label','搜索工具目录');directoryControls.append(toolSearch);
const toolSources=document.createElement('select');toolSources.setAttribute('aria-label','工具运行位置');
for(const [value,title]of [['','全部来源'],['workspace','网页工作区'],['local','本机'],['mcp','MCP'],['server','服务器']])toolSources.append(new Option(title,value));directoryControls.append(toolSources);directory.before(directoryControls);
toolSearch.oninput=()=>render();toolSources.onchange=()=>render();

function toolLink(id, label) {
  const item = document.createElement('a');
  item.className = 'ds-button';
  item.href = toolHref(id);
  item.textContent = label;
  const spec=registered.find(spec=>spec.key===id);
  if(spec){
    if(spec.href)item.href=spec.href;
    item.classList.add('v5-tool-directory-card');item.replaceChildren();
    const channel=document.createElement('small');channel.textContent={workspace:'网页工作区',local:'本机',mcp:'MCP',server:'服务器'}[spec.channel]||'运行位置未提供';
    const title=document.createElement('strong');title.textContent=spec.label;
    const description=document.createElement('p');description.textContent=spec.description||'打开详情查看参数、所需权限与执行范围。';
    const availability=document.createElement('span');availability.textContent=spec.available===true?'● 可用':spec.available===false?'○ 暂不可用':'◷ 状态未确认';availability.dataset.available=String(spec.available);
    item.append(channel,title,description,availability);
    if(spec.available===false){const reason=document.createElement('small');reason.textContent=spec.reason||spec.requires?.find(item=>!item.available)?.reason||'依赖尚未配置';item.append(reason);}
  }
  return item;
}

function recordTool(id) {
  try {
    const current = JSON.parse(sessionStorage.getItem(recentKey) || '[]');
    sessionStorage.setItem(recentKey, JSON.stringify([id,...current.filter(item => item !== id)].slice(0,8)));
  } catch { /* Optional visit history. */ }
}

function render() {
  directoryStatus.textContent=ready?registered.length+' 个入口 · '+localError:'正在读取工具登记与当前账号权限…';
  const tab = new URLSearchParams(location.search).get('tab') || 'all';
  const id = /^\/tools\/([a-z0-9_-]+)\/?$/.exec(location.pathname)?.[1];
  const key=new URLSearchParams(location.search).get('tool')||registered.find(item=>item.channel==='local'&&item.id===id)?.key;
  if(key){
    directoryControls.hidden=true;
    for(const card of cards)card.hidden=true;
    directory.replaceChildren(Object.assign(document.createElement('a'),{href:'/tools',textContent:'返回工具目录'}));
    localHost.hidden=false;
    const spec=registered.find(item=>item.key===key);
    if(!spec){nativeDetail?.life.abort();nativeDetail=null;localHost.textContent=ready?'此工具未登记、不可见或依赖未连接，请返回目录重新读取。':'正在读取工具定义…';return;}
    if(nativeDetail?.id!==key){
      nativeDetail?.life.abort();const life=new AbortController();nativeDetail={id:key,life};
      mountToolDetail(localHost,spec,{catalog,signal:life.signal}).catch(error=>{if(!life.signal.aborted)localHost.textContent=error.message;});
    }
    recordTool(key);return;
  }
  for (const card of cards) card.hidden = card.dataset.toolId !== id;
  const service={matlab:'matlab',crawler:'public-page'}[id];
  if(nativeDetail?.id!==service){
    nativeDetail?.life.abort();nativeDetail=null;
    if(service){
      const card=cards.find(card=>card.dataset.toolId===id);
      const host=card.querySelector('[data-mcp-detail]');
      const reload=card.querySelector('[data-mcp-reload]');
      const life=new AbortController();nativeDetail={id:service,life};
      import('../settings/McpWorkspace/McpWorkspace.js?v=aaa21dfee9a5e099').then(({mountMcpWorkspace})=>{
        if(!life.signal.aborted)return mountMcpWorkspace(host,reload,{signal:life.signal,serverId:service});
      }).catch(error=>{if(!life.signal.aborted)host.textContent=error.message;});
    }
  }
  directory.replaceChildren();
  localHost.hidden = true;
  if (id) {
    directoryControls.hidden=true;
    const back = document.createElement('a');
    back.href = '/tools';
    back.textContent = '返回工具目录';
    directory.append(back);
    if (!cards.some(card => card.dataset.toolId === id)) {
      directory.append(Object.assign(document.createElement('p'), {
        textContent: ready?'此工具未登记或不属于当前账号的可见目录。':localError || '正在读取已登记的本机工具…',
      }));
    }
    return;
  }
  let recent = [];
  try { recent = JSON.parse(sessionStorage.getItem(recentKey) || '[]'); } catch { /* Optional history. */ }
  const items=tab==='all'?registered:tab==='recent'?(recent.some(key=>registered.some(item=>item.key===key))?
    recent.map(key=>registered.find(item=>item.key===key)).filter(Boolean):registered):registered.filter(item=>item.group===tab);
  directoryControls.hidden=false;
  const term=toolSearch.value.trim().toLocaleLowerCase();
  for (const item of items.filter(item=>(!toolSources.value||item.channel===toolSources.value)&&(!term||[item.label,item.description,item.id].filter(Boolean).join(' ').toLocaleLowerCase().includes(term))))directory.append(toolLink(item.key,item.label+(item.available?'':' · 需配置')));
  if (!directory.childElementCount) {
    const note = document.createElement('p');
    note.textContent = ready ? localError||'当前分组没有可读取的已登记工具。' : '正在读取工具目录…';
    directory.append(note);
    if (tab === 'recent') {
      const link = document.createElement('a');
      link.href = '/tools?tab=study';
      link.textContent = '浏览学习工具';
      directory.append(link);
    }
  }
}

window.addEventListener('popstate', render);
render();
loadToolCatalog({signal:page.signal}).then(result=>{catalog=result;registered=[...builtins,...result.items];ready=true;localError=result.errors.join(' ');render();})
  .catch(error=>{if(!page.signal.aborted){ready=true;localError=error.message;render();}});

window.addEventListener('pagehide',()=>{page.abort();nativeDetail?.life.abort();},{once:true});
window.addEventListener('nebula:user',()=>{page.abort();nativeDetail?.life.abort();directory.textContent='账号已改变，请刷新工具目录。';localHost.replaceChildren();for(const card of cards)card.hidden=true;},{signal:page.signal});
