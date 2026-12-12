import { studyGroups } from './StudyNavigation.js?v=e1e72cb8b0c27f60';
import { icon } from './Icon.js?v=e1e72cb8b0c27f60';
/** The v5 reference applies only to the explicitly designed workspaces. */
const pages = new Set(['chat','contacts','profile','tree','interest','wishes','study','jobs','tools','tasks','settings','assistant']);
export function mountReferenceUi(page) {
  if (!pages.has(page)) return;
  const update=()=>{document.body.dataset.ui='v5';};
  update();addEventListener('popstate',update);addEventListener('nebula:secondary-state',update);
  if (!document.querySelector('[data-reference-ui]')) {
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = '/phase11/shared/DesignSystem/reference-v5.css?v=e1e72cb8b0c27f60';
    sheet.dataset.referenceUi = '';
    document.head.append(sheet);
  }
}
export function mountReferenceNavigation(header,page) {
  if(page !== 'study') return;
  const nav = document.createElement('nav');
  nav.className='v5-study-navigation';nav.setAttribute('aria-label','研途备考');
  nav.innerHTML='<a href="/community" class="v5-back">‹ 升学</a><strong class="v5-study-brand">研途备考</strong>'+
    studyGroups.map(([title,items])=>'<section><h2>'+title+'</h2>'+items.map(([id,label,name])=>'<a href="/study?view='+id+'" data-study-shortcut="'+id+'">'+icon(name)+'<span>'+label+'</span></a>').join('')+'</section>').join('');
  header.querySelector('.workspace-sidebar').append(nav);
  const update=()=>{
    const active=new URLSearchParams(location.search).get('view')||'overview';
    for(const link of nav.querySelectorAll('[data-study-shortcut]')) {
      if(link.dataset.studyShortcut===active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
    }
  };
  nav.addEventListener('click',event=>{
    const link=event.target.closest('a[data-study-shortcut]');
    if(!link||event.button!==0||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
    event.preventDefault();history.pushState(history.state,'',link.href);update();dispatchEvent(new Event('nebula:study-view'));
  });
  addEventListener('popstate',update);addEventListener('nebula:secondary-state',update);update();
}
