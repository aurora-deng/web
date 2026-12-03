import { sharedApi } from '../SharedApi/SharedApi.js?v=1fc8b9d200d79382';
import { readAdminRole } from '../../admin/AdminAccess/AdminAccess.js?v=1fc8b9d200d79382';
import { BusinessApi } from '../BusinessApi/BusinessApi.js?v=1fc8b9d200d79382';
import { accountEntry, protectRestoredWorkspace } from '../AccountSession/AccountSession.js?v=1fc8b9d200d79382';
import { mountTheme } from '../Theme/Theme.js?v=1fc8b9d200d79382';
import { companionSession } from '../ClientBootstrap/ClientBootstrap.js?v=1fc8b9d200d79382';
import { mountGlobalAssistant } from '../AssistantLauncher/AssistantLauncher.js?v=1fc8b9d200d79382';
import { mountChatBackdrop } from '../../chat/ChatBackdrop/ChatBackdrop.js?v=1fc8b9d200d79382';
import { icon } from '../DesignSystem/Icon.js?v=1fc8b9d200d79382';
import { registerDialog } from '../DesignSystem/DialogHistory.js?v=1fc8b9d200d79382';
import { mountMessagePrivacy } from '../../contacts/MessagePrivacy/MessagePrivacy.js?v=1fc8b9d200d79382';
import { mountQuickSearchTopics } from '../../search/QuickSearchTopics.js?v=1fc8b9d200d79382';

const sections = [
  { page:'study', title:'升学', icon:'study', href:'/phase11/study/' },
  { page:'jobs', title:'求职', icon:'briefcase', href:'/phase11/jobs/' },
  { page:'interest', title:'兴趣', icon:'compass', href:'/phase11/tree/#tree' },
  { page:'tools', title:'工具', icon:'tools', href:'/phase11/tools/' },
];
const community = { page:'tree', title:'广场', icon:'grid', href:'/phase11/tree/#feed' };
const contacts = { page:'contacts', title:'好友关注', icon:'users', href:'/phase11/?panel=friends' };
const profile = { page:'profile', title:'我的', icon:'user', href:'/phase11/profile/' };
const messages = { page:'chat', title:'消息', icon:'chat', href:'/phase11/' };
const home = { page:'study', title:'主页', icon:'home', href:sections[0].href };

function link(entry) {
  return `<a href="${entry.href}" data-nav-page="${entry.page}" title="${entry.title}">${icon(entry.icon)}<span>${entry.title}</span></a>`;
}

function button(semanticIcon, label, name) {
  return `<button class="ds-button ds-icon-button" type="button" data-action="${name}" title="${label}" aria-label="${label}">${icon(semanticIcon)}</button>`;
}

function activePage(active) {
  if (active === 'tree') return location.hash === '#feed' ? 'tree' : 'interest';
  if (active === 'chat' && new URLSearchParams(location.search).get('panel') === 'friends') return 'contacts';
  return active;
}

function bindShell(header, active) {
  const sidebar = header.querySelector('.workspace-sidebar');
  const toggle = header.querySelector('[data-action=sidebar]');
  const wide = matchMedia('(min-width:1200px)');
  const updateSidebar = () => {
    const collapsed = !wide.matches || toggle.getAttribute('aria-expanded') === 'false';
    sidebar.toggleAttribute('data-collapsed', collapsed);
    document.body.classList.toggle('workspace-sidebar-collapsed', collapsed);
  };
  toggle.setAttribute('aria-controls', sidebar.id);
  toggle.setAttribute('aria-expanded', 'true');
  toggle.onclick = () => {
    const expanded = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', String(!expanded));
    toggle.setAttribute('aria-label', expanded ? '展开侧栏' : '收起侧栏');
    updateSidebar();
  };
  wide.addEventListener('change', updateSidebar);
  window.addEventListener('pagehide', () => wide.removeEventListener('change', updateSidebar), { once:true });
  updateSidebar();

  const updateActive = () => {
    const page = activePage(active);
    for (const anchor of header.querySelectorAll('[data-nav-page]')) {
      const current = anchor.dataset.navPage === page;
      if (current) anchor.setAttribute('aria-current', 'page');
      else anchor.removeAttribute('aria-current');
    }
  };
  window.addEventListener('hashchange', updateActive);
  window.addEventListener('nebula:tree-view', updateActive);
  updateActive();

  const search = header.querySelector('.workspace-search input');
  const shortcuts = new Map([['s', sections[0].href], ['c', community.href], ['i', sections[2].href], ['t', sections[3].href]]);
  let jumpUntil = 0;
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      search.focus();
      search.dispatchEvent(new Event('nebula:search-open'));
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        event.target.closest?.('input, textarea, select, [contenteditable=true]')) return;
    const key = event.key.toLowerCase();
    const next = shortcuts.get(key);
    if (next && performance.now() < jumpUntil) { event.preventDefault(); location.assign(next); }
    jumpUntil = key === 'g' ? performance.now() + 850 : 0;
  });
  const drawer = header.querySelector('.workspace-drawer');
  registerDialog(drawer, { key:'settings', kind:'drawer', restore:true });
  header.querySelector('[data-action=settings]').onclick = () => drawer.showModal();
  header.querySelector('[data-action=close-settings]').onclick = () => drawer.close();
  drawer.addEventListener('click', event => { if (event.target === drawer) drawer.close(); });
  if (new URLSearchParams(location.search).get('drawer') === 'settings') drawer.showModal();
}

// Wait for the scoped Companion session before sending account and realtime requests.
await companionSession();

export function mountNavigation(active, { api = new BusinessApi() } = {}) {
  if (document.getElementById('nebula-navigation')) return;
  protectRestoredWorkspace();
  for (const href of ['/phase11/shared/DesignSystem/components.css?v=1fc8b9d200d79382', '/phase11/shared/AppNavigation/AppNavigation.css?v=1fc8b9d200d79382']) {
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = href;
    document.head.append(sheet);
  }
  document.body.dataset.workspace = active;
  mountChatBackdrop(document.body);

  const header = document.createElement('header');
  header.id = 'nebula-navigation';
  header.innerHTML = `
    <aside class="workspace-sidebar" id="workspace-sidebar" aria-label="工作区">
      <a class="workspace-brand" href="/phase11/study/" title="NEBULA 主页">
        <span class="workspace-mark">N</span><span class="workspace-brand-name">NEBULA</span>
      </a>
      <nav class="workspace-desktop" aria-label="桌面工作区">
        <div class="workspace-nav-group">${sections.map(link).join('')}</div>
        <div class="workspace-nav-group">${[community, contacts].map(link).join('')}</div>
        <div class="workspace-privileged workspace-nav-group" aria-label="管理入口" hidden></div>
        <div class="workspace-nav-footer">${link(profile)}</div>
      </nav>
    </aside>
    <div class="workspace-topbar">
      ${button('menu', '收起侧栏', 'sidebar')}
      <form class="workspace-search" action="/phase11/search/" role="search">
        ${icon('search')}
        <input type="search" name="q" maxlength="64" placeholder="搜索故事、话题或同学" aria-label="搜索故事、话题或同学">
        <kbd aria-hidden="true">Ctrl K</kbd>
      </form>
      <div class="workspace-tools">
        <a class="ds-button ds-icon-button workspace-top-messages" href="/phase11/" title="消息" aria-label="消息">${icon('chat')}</a>
        <a class="workspace-account" aria-busy="true" title="正在恢复账号">
          <span class="account-dot"></span><span data-nav-user>登录</span>
        </a>
        <a class="ds-button ds-icon-button workspace-reader" href="/phase11/read/" title="书架" aria-label="书架">${icon('book')}</a>
        <a class="ds-button workspace-publish" data-variant="primary" href="/phase11/tree/?compose=1#feed" title="发布话题" hidden>${icon('plus')}<span>发布</span></a>
        ${button('settings', '设置', 'settings')}
      </div>
    </div>
    <div class="continue-reading" hidden>
      <a class="continue-reading-link"></a>
      <a class="ds-button ds-icon-button continue-reading-listen" title="继续听书" aria-label="继续听书">${icon('play')}</a>
      ${button('close', '隐藏继续阅读', 'close-reader-banner')}
    </div>
    <nav class="workspace-mobile-sections" aria-label="功能分区">${sections.map(link).join('')}</nav>
    <nav class="workspace-mobile-tabs" aria-label="页面导航">${[home, community, messages, profile].map(link).join('')}</nav>
    <dialog class="workspace-drawer" aria-labelledby="workspace-settings-title">
      <div class="workspace-drawer-content">
        <div class="workspace-drawer-header">
          <h2 id="workspace-settings-title">设置</h2>
          ${button('close', '关闭设置', 'close-settings')}
        </div>
        <div class="workspace-settings-group">
          <div class="workspace-setting-row"><span>主题</span><button class="ds-button ds-icon-button workspace-theme" type="button"></button></div>
          <a data-personal-settings href="/phase11/profile/#settings" hidden>${icon('user')}<span>个人设置</span>${icon('chevron')}</a>
        </div>
        <div class="workspace-settings-group">
          <div class="workspace-setting-row">${icon('bell')}<span>声音与通知</span></div>
          <div id="global-audio-panel"><p class="audio-placeholder">登录后可设置公告声音</p></div>
        </div>
        <details class="workspace-settings-group" data-message-privacy hidden>
          <summary>私信权限</summary>
          <form class="stack-form compact">
            <label>允许谁给我发私信
              <select name="audience" aria-label="允许谁给我发私信" disabled>
                <option value="friends">仅好友</option>
                <option value="followers">关注我的人</option>
                <option value="everyone">所有人</option>
              </select>
            </label>
            <button type="submit" class="ds-button" disabled>保存私信权限</button>
          </form>
          <p role="status"></p>
        </details>
        <div class="workspace-settings-group workspace-drawer-privileged" aria-label="管理入口" hidden></div>
      </div>
    </dialog>`;
  document.body.prepend(header);
  const tools = header.querySelector('.workspace-tools');
  mountGlobalAssistant(tools, { fullPage:active === 'assistant' });
  tools.insertBefore(tools.querySelector('.workspace-assistant'), tools.querySelector('[data-action=settings]'));
  mountTheme(header.querySelector('.workspace-theme'));
  bindShell(header, active);

  const nav = header.querySelector('.workspace-privileged');
  const drawerNav = header.querySelector('.workspace-drawer-privileged');

  const account = header.querySelector('.workspace-account');
  const accountName = header.querySelector('[data-nav-user]');
  const settings = header.querySelector('[data-personal-settings]');
  const updatePrivacyAccount = mountMessagePrivacy(header.querySelector('[data-message-privacy]'), api);
  const publish = header.querySelector('.workspace-publish');
  const continuation = header.querySelector('.continue-reading');
  const continueLink = continuation.querySelector('.continue-reading-link');
  const continueAudio = continuation.querySelector('.continue-reading-listen');
  let dismissReading;
  continuation.querySelector('[data-action=close-reader-banner]').onclick = () => {
    dismissReading?.();
    continuation.hidden = true;
  };
  const currentWorkspace = location.pathname + location.search + location.hash;
  let generation = 0;
  let userId;
  const updateQuickSearch = active !== 'search'
    ? mountQuickSearchTopics(header.querySelector('.workspace-search'), api, () => userId) : () => {};
  let roleRequest;
  let adminLink, permissionsLink, controlLink;
  async function showUser(user) {
    const current = ++generation;
    roleRequest?.abort();
    adminLink?.remove(); permissionsLink?.remove(); controlLink?.remove();
    nav.hidden = true;
    drawerNav.hidden = true;
    drawerNav.replaceChildren();
    userId = user?.id;
    updateQuickSearch();
    account.removeAttribute('aria-busy');
    accountName.textContent = user?.displayName || '登录';
    account.title = user?.id ? '个人主页' : '登录 NEBULA';
    account.href = user?.id ? '/phase11/profile/' : active === 'chat' ? '/phase11/' : accountEntry(currentWorkspace);
    settings.hidden = !user?.id;
    updatePrivacyAccount(user?.id);
    publish.hidden = !user?.id;
    continuation.hidden = true;
    dismissReading = undefined;
    if (!user?.id) return { user: null, role: null };

    if (active !== 'read' && 'indexedDB' in window) {
      import('../Reading/ContinueReading.js?v=1fc8b9d200d79382').then(module => module.continueReading(user.id)).then(book => {
        if (!book || current !== generation) return;
        const url = '/phase11/read/?doc=' + book.id;
        continueLink.href = url;
        const point = book.progress[book.lastMode];
        continueLink.textContent = `继续《${book.title}》第 ${point.chapter + 1} 章`;
        continueLink.title = continueLink.textContent;
        continueAudio.href = url + '&mode=listen';
        dismissReading = book.dismiss;
        continuation.hidden = false;
      }).catch(() => {});
    }

    roleRequest = new AbortController();
    try {
      const role = await readAdminRole(api, user.id, roleRequest.signal);
      if (current !== generation) return null;
      if (role) {
        adminLink = document.createElement('a');
        adminLink.href = '/phase11/admin/';
        adminLink.dataset.adminLink = '';
        adminLink.innerHTML = `${icon('admin')}<span>管理中心</span>`;
        if (active === 'admin') adminLink.setAttribute('aria-current', 'page');
        nav.append(adminLink);
      }
      if (role === 'administrator') {
        permissionsLink = document.createElement('a');
        permissionsLink.href = '/phase11/admin/permissions/';
        permissionsLink.dataset.permissionsLink = '';
        permissionsLink.textContent = '人员与权限';
        nav.append(permissionsLink);
      }
      // Administrator status alone never grants access to the Agent console.
      try {
        const access = await api.request(sharedApi.getPrivateAgentControlAccess({}), { signal: roleRequest.signal });
        if (current !== generation) return null;
        if (String(access?.id) === String(user.id)) {
          controlLink = document.createElement('a');
          controlLink.href = '/phase11/agent-control/';
          controlLink.dataset.controlLink = '';
          controlLink.textContent = 'Agent 控制台';
          nav.append(controlLink);
        }
      } catch (error) { if (current !== generation) return null; }
      if (current === generation) {
        const links = [...nav.children];
        nav.hidden = links.length === 0;
        drawerNav.replaceChildren(...links.map(entry => entry.cloneNode(true)));
        drawerNav.hidden = links.length === 0;
      }
      return { user, role };
    } catch (error) {
      return current === generation ? { user, role: null, error } : null;
    }
  }
  window.addEventListener('nebula:user', event => showUser(event.detail));
  window.addEventListener('nebula:profile-updated', event => {
    const profile = event.detail;
    if (userId && String(profile?.id) === String(userId)) accountName.textContent = profile.displayName;
  });
  const initial = generation;
  return api.restore().then(
    user => initial === generation ? showUser(user) : null,
    error => {
      if (initial !== generation) return null;
      if (error.status === 401) return showUser(null);
      account.removeAttribute('aria-busy');
      account.title = '账号状态暂不可用';
      return { user: null, role: null, error };
    },
  );
}
