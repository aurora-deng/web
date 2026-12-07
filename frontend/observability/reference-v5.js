export const observerRoot=new URL('./',import.meta.url).pathname;
export const observerApi=path=>observerRoot+'api/v1/'+path;
export const sampleStates=Object.freeze({
  zero:{icon:'✓',label:'有效采样 · 值为零'},empty:{icon:'○',label:'尚无样本'},disabled:{icon:'⊘',label:'未启用采集'},
  failed:{icon:'×',label:'连接失败'},stale:{icon:'◷',label:'数据过期'},partial:{icon:'◐',label:'覆盖不足'},
  unsupported:{icon:'—',label:'当前模式不支持'},simulated:{icon:'◇',label:'模拟数据'},mixed:{icon:'◒',label:'部分成功'},
});
const inherited=['from','to','range','interval','bc','app','instance'];
export function observerHref(query) {
  const url=new URL(observerRoot,location.origin),current=new URL(location.href);
  for(const name of inherited)if(current.searchParams.has(name))url.searchParams.set(name,current.searchParams.get(name));
  for(const [name,value]of new URLSearchParams(query))url.searchParams.set(name,value);
  return url.pathname+url.search;
}
function rewriteLinks(root=document) {
  for(const link of root.querySelectorAll('a[href]')) {
    const url=new URL(link.href,location.href);
    if(url.origin!==location.origin||url.pathname!=='/'||!url.searchParams.has('view'))continue;
    link.href=observerHref(url.searchParams)+url.hash;
  }
}
function mount(){
  document.body.dataset.ui='v5';
  const button=document.createElement('button');button.type='button';button.id='observer-theme';button.setAttribute('aria-label','切换深浅主题');
  let theme;try{theme=localStorage.getItem('nebula:observer-theme');}catch{}
  const apply=value=>{document.documentElement.dataset.observerTheme=value;button.textContent=value==='light'?'☾ 深色':'☼ 浅色';button.setAttribute('aria-pressed',String(value==='light'));};
  apply(theme==='light'?'light':'dark');button.onclick=()=>{const next=document.documentElement.dataset.observerTheme==='light'?'dark':'light';apply(next);try{localStorage.setItem('nebula:observer-theme',next);}catch{}};
  document.querySelector('.controls')?.append(button);
  const legend=document.createElement('details');legend.className='observer-state-guide';
  const summary=document.createElement('summary');summary.textContent='采样状态说明';legend.append(summary);
  const list=document.createElement('div');for(const {icon,label}of Object.values(sampleStates)){const row=document.createElement('span');row.textContent=icon+' '+label;list.append(row);}legend.append(list);
  document.querySelector('.toolbar')?.after(legend);
  document.querySelector('.brand').href=observerRoot;
  rewriteLinks();
  let queued=false;const observer=new MutationObserver(()=>{if(queued)return;queued=true;queueMicrotask(()=>{queued=false;rewriteLinks(document.getElementById('body'));});});
  observer.observe(document.getElementById('body'),{childList:true,subtree:true});addEventListener('pagehide',()=>observer.disconnect(),{once:true});
}
if(document.readyState==='loading')addEventListener('DOMContentLoaded',mount,{once:true});else mount();
