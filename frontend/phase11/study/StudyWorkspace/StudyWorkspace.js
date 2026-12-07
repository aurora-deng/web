import {mountStudyOcrBridge} from '../StudyOcrBridge/StudyOcrBridge.js?v=7880b04b366674dc';
import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=7880b04b366674dc';
import { BusinessApi } from '../../shared/BusinessApi/BusinessApi.js?v=7880b04b366674dc';
import { accountEntry } from '../../shared/AccountSession/AccountSession.js?v=7880b04b366674dc';
import { studyViews } from '../../shared/DesignSystem/StudyNavigation.js?v=7880b04b366674dc';
import { mountTheme } from '../../shared/Theme/Theme.js?v=7880b04b366674dc';

const api = new BusinessApi();
mountNavigation('study', { api });
if(new URLSearchParams(location.search).get('demo')==='1'){
  const demo=document.createElement('button');demo.type='button';demo.textContent='导入演示数据（仅追加）';demo.dataset.importDemo='';
  document.querySelector('.study-actions').prepend(demo);
  demo.onclick=async()=>{demo.disabled=true;try{const {importStudyDemo}=await import('./StudyDemoData.js?v=7880b04b366674dc');const result=await importStudyDemo();demo.textContent=result.added?'已追加 '+result.added+' 条演示记录，刷新查看':'演示记录已存在';}catch(error){document.getElementById('study-sync-state').textContent=error.message;}finally{demo.disabled=false;}};
}
const themeButton=document.createElement('button');
themeButton.type='button';themeButton.className='icon-button';
document.querySelector('.study-actions').append(themeButton);mountTheme(themeButton);
const element = id => document.getElementById(id);
const status = element('study-sync-state');
const surface = element('study-surface');
const entry = element('study-entry');
const download = element('study-download-settings');
const switchAccount = element('study-switch-account');
const sections = element('study-sections');
const views = new Map(studyViews);
const scopePath = /^\/api\/study\/[a-f0-9]{32}\/$/;
const accountId = /^[1-9][0-9]{0,19}$/;
const current = () => location.pathname + location.search + location.hash;
element('study-login').onclick = event => { event.currentTarget.href = accountEntry(current()); };
switchAccount.onclick = event => { event.currentTarget.href = accountEntry(current(), { change: true }); };
let scope;
let frame;
let stopStudyOcr;
let checking;
let sessionRequest;

function requestedView() {
  const params = new URLSearchParams(location.search);
  const view = params.get('view') || params.get('tab');
  return views.has(view) ? view : 'overview';
}

function markView(view) {
  document.querySelector('.study-toolbar h1').textContent=views.get(view)||'研途备考';
  for (const link of sections.querySelectorAll('a')) {
    if (link.dataset.studyView === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  window.dispatchEvent(new Event('nebula:secondary-state'));
}

function sendShell(view, refreshProgress = false) {
  if (!frame) return;
  const theme = document.documentElement.dataset.theme;
  frame.contentWindow?.postMessage({ type:'nebula-study-shell', theme, view, refreshProgress, refreshNotifications:refreshProgress || view==='notifications' }, location.origin);
}

for (const [view, name] of views) {
  const link = document.createElement('a');
  const url = new URL(location.href);
  url.searchParams.set('view', view);
  link.textContent = name;
  link.dataset.studyView = view;
  link.href = url;
  link.addEventListener('click', event => {
    if (!frame || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (requestedView() !== view) history.pushState(history.state, '', link.href);
    markView(view);
    sendShell(view);
  });
  sections.append(link);
}
window.addEventListener('popstate', () => { const view = requestedView(); markView(view); sendShell(view); });
window.addEventListener('nebula:study-view', () => { const view = requestedView(); markView(view); sendShell(view); });
window.addEventListener('nebula:theme', () => sendShell());

function detach() {
  stopStudyOcr?.();
  stopStudyOcr=undefined;
  frame?.remove();
  frame = undefined;
  scope = undefined;
  download.hidden = true;
  sections.hidden = true;
  element('study-progress').hidden = true;
  element('study-notification-status').textContent='';
}

function requireEntry(title, detail, needsLogin) {
  detach();
  switchAccount.hidden = needsLogin || !api.user;
  status.textContent = needsLogin ? '未登录' : '账号同步暂不可用';
  element('study-entry-title').textContent = title;
  element('study-entry-detail').textContent = detail;
  element('study-login').hidden = !needsLogin;
  element('study-retry').hidden = needsLogin;
  entry.hidden = false;
}

function mountWorkspace(session) {
  if (!scopePath.test(session.url) || session.url !== `/api/study/${session.scope}/`) throw new Error('无效的研途入口');
  if (!accountId.test(session.accountId) || String(api.user?.id) !== session.accountId) throw new Error('研途账号已改变');
  status.textContent = `已绑定 ${api.user.displayName || api.user.username || 'NEBULA 账号'} · 仅本人可见`;
  switchAccount.hidden = false;
  if (scope === session.scope && frame) return;
  detach();
  scope = session.scope;
  frame = document.createElement('iframe');
  frame.title = '研途学习工作区';
  frame.style.visibility='hidden';
  frame.setAttribute('aria-busy','true');
  frame.src = session.url + '?view='+encodeURIComponent(requestedView())+'&embed=v5'+ (location.hash === '#download-settings' ? location.hash : '');
  frame.addEventListener('load', () => {
    const view = requestedView();
    markView(view);
    sendShell(view,true);
  }, { once:true });
  stopStudyOcr=mountStudyOcrBridge(frame,session.accountId);
  frame.setAttribute('allow', 'clipboard-read; clipboard-write');
  surface.replaceChildren(frame);
  download.hidden = false;
  sections.hidden = false;
  entry.hidden = true;
}

async function syncSession() {
  if (checking) return checking;
  const request = new AbortController();
  sessionRequest = request;
  const pending = (async () => {
    try {
      const response = await fetch('/api/study/session', { credentials: 'same-origin', cache: 'no-store',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(5000)]) });
      if (request.signal.aborted) return;
      if (response.status === 401) {
        api.user = null;
        requireEntry('登录后打开研途', '使用同一个 NEBULA 账号，就能在客户端和网页继续学习。', true);
        return;
      }
      if (response.status === 404) {
        requireEntry('当前入口暂不提供研途', '请使用已启用研途的 NEBULA 网关。Windows 客户端应连接该网关的 HTTPS 地址。', false);
        return;
      }
      if (!response.ok) throw new Error('研途账号服务不可用');
      const session = await response.json();
      if (request.signal.aborted) return;
      if (String(api.user?.id) !== session.accountId) {
        detach();
        await api.restore();
      }
      if (!request.signal.aborted) mountWorkspace(session);
    } catch {
      if (request.signal.aborted) return;
      if (frame) status.textContent = '同步暂不可用 · 本机待同步改动已保留';
      else requireEntry('暂时无法打开研途', '请确认当前 NEBULA 地址已启用研途账号服务。', false);
    }
  })().finally(() => { if (checking === pending) checking = undefined; });
  checking = pending;
  return checking;
}

function refreshIdentity() {
  sessionRequest?.abort();
  checking = undefined;
  api.user = null;
  detach();
  entry.hidden = true;
  switchAccount.hidden = true;
  status.textContent = '正在检查账号';
  syncSession();
}

download.onclick = () => frame?.contentWindow.postMessage({ type: 'nebula-study-download-settings' }, location.origin);
element('study-retry').onclick = syncSession;
element('study-progress').addEventListener('click', event => {
  const view = event.target.closest('a[data-study-shortcut]')?.dataset.studyShortcut;
  if (!frame || !view || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  sections.querySelector('[data-study-view="' + view + '"]')?.click();
});
window.addEventListener('message', event => {
  if (!frame || event.origin !== location.origin || event.source !== frame.contentWindow) return;
  if(event.data?.type==='nebula-study-ready'&&views.has(event.data.view)){
    if(event.data.view!==requestedView())return;
    frame.dataset.ready='true';frame.style.visibility='visible';frame.removeAttribute('aria-busy');
  }
  if (event.data?.type === 'nebula-study-session-changed') refreshIdentity();
  if (event.data?.type === 'nebula-study-progress') {
    const {todo,done,streakDays} = event.data;
    if ([todo,done,streakDays].every(value => Number.isSafeInteger(value) && value >= 0)) {
      element('study-today').textContent = '今日完成 ' + done + ' 项，待完成 ' + todo + ' 项';
      element('study-streak').textContent = '连续学习 ' + streakDays + ' 天';
      element('study-progress').hidden = false;
    }
  }
  if(event.data?.type==='nebula-study-notifications') {
    const {enabled,active,devices}=event.data;
    if(typeof enabled==='boolean' && typeof active==='boolean' && Number.isSafeInteger(devices) && devices>=0) {
      element('study-notification-status').textContent=active
        ? ' · 已开启（'+devices+' 台设备）' : enabled?' · 暂停或待开始':' · 已关闭';
    }
  }
  if (event.data?.type === 'nebula-study-view' && views.has(event.data.view)) {
    if(frame.dataset.ready!=='true')return;
    const view = event.data.view;
    if (requestedView() !== view) {
      const url = new URL(location.href);
      url.searchParams.set('view', view);
      history.replaceState(history.state, '', url);
    }
    markView(view);
  }
});
window.addEventListener('nebula:companion-identity', refreshIdentity);
window.addEventListener('focus', syncSession);
window.addEventListener('online', syncSession);
const watcher = setInterval(() => { if (!document.hidden) syncSession(); }, 15000);
window.addEventListener('pagehide', () => { clearInterval(watcher); sessionRequest?.abort(); stopStudyOcr?.(); }, { once: true });
syncSession();
