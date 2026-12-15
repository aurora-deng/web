const pages=Object.freeze({recommend:'推荐岗位',submitted:'已投记录',saved:'收藏岗位',companies:'公司',resume:'简历',browser:'招聘浏览器'});
export function careerPage(search=location.search){const value=new URLSearchParams(search).get('tab');return Object.hasOwn(pages,value)?value:'recommend';}
export function openCareerPage(page){if(!Object.hasOwn(pages,page))return;const url=new URL(location.href);url.searchParams.set('tab',page);history.pushState(history.state,'',url);window.dispatchEvent(new Event('nebula:secondary-state'));}
export function mountJobPages(){
  let current='';const positions=new Map();
  const update=()=>{
    const next=careerPage();if(next===current)return;
    if(current)positions.set(current,scrollY);current=next;document.body.dataset.careerPage=next;
    for(const panel of document.querySelectorAll('[data-career-panels]'))panel.hidden=!panel.dataset.careerPanels.split(' ').includes(next);
    const heading=document.querySelector('.jobs-hero h1');if(heading)heading.textContent=pages[next];
    requestAnimationFrame(()=>{scrollTo({top:positions.get(next)||0,behavior:'instant'});window.dispatchEvent(new Event('resize'));});
  };
  addEventListener('popstate',update);addEventListener('nebula:secondary-state',update);update();
  document.addEventListener('click',event=>{
    const link=event.target.closest('a[href]');if(event.defaultPrevented||!link||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||link.target==='_blank')return;
    const url=new URL(link.href);if(url.origin!==location.origin||!['/career','/career/'].includes(url.pathname))return;
    event.preventDefault();if(url.search||url.hash){history.pushState(history.state,'',url);window.dispatchEvent(new Event('nebula:secondary-state'));}
  });
  globalThis.chrome?.webview?.addEventListener('message',event=>{
    const data=event.data;
    if(data?.type==='nebula-workspace-visible'){window.dispatchEvent(new Event('resize'));window.dispatchEvent(new Event('nebula:career-resumed'));return;}
    if(data?.type==='nebula-career-open-url'&&typeof data.href==='string'){
      try{const url=new URL(data.href);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return;openCareerPage('browser');window.dispatchEvent(new CustomEvent('nebula:browser-navigate',{detail:{url:url.href}}));}catch{}return;
    }
    if(data?.type!=='nebula-career-activate'||typeof data.href!=='string')return;
    try{const url=new URL(data.href);if(url.origin!==location.origin||!['/career','/career/'].includes(url.pathname))return;if(url.search||url.hash){history.pushState(history.state,'',url);window.dispatchEvent(new Event('nebula:secondary-state'));}}catch{}
  });
}
