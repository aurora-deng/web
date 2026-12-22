import { sharedApi } from '../SharedApi/SharedApi.js?v=a57629ead48a5ad2';
import { readAdminRole } from '../../admin/AdminAccess/AdminAccess.js?v=a57629ead48a5ad2';
import { BusinessApi } from '../BusinessApi/BusinessApi.js?v=a57629ead48a5ad2';
import { accountEntry, protectRestoredWorkspace } from '../AccountSession/AccountSession.js?v=a57629ead48a5ad2';
import { mountTheme } from '../Theme/Theme.js?v=a57629ead48a5ad2';
import { companionSession } from '../ClientBootstrap/ClientBootstrap.js?v=a57629ead48a5ad2';
import { mountGlobalAssistant } from '../AssistantLauncher/AssistantLauncher.js?v=a57629ead48a5ad2';
import { mountChatBackdrop } from '../../chat/ChatBackdrop/ChatBackdrop.js?v=a57629ead48a5ad2';
import { icon } from '../DesignSystem/Icon.js?v=a57629ead48a5ad2';
import { mountSharedDropdowns } from '../DesignSystem/Dropdown.js?v=a57629ead48a5ad2';
import { registerDialog } from '../DesignSystem/DialogHistory.js?v=a57629ead48a5ad2';
import { mountMessagePrivacy } from '../../contacts/MessagePrivacy/MessagePrivacy.js?v=a57629ead48a5ad2';
import { mountQuickSearchTopics } from '../../search/QuickSearchTopics.js?v=a57629ead48a5ad2';
import { mountReferenceUi, mountReferenceNavigation } from '../DesignSystem/ReferenceUi.js?v=a57629ead48a5ad2';

const sections = [
  { page:'study', title:'升学', icon:'study', href:'/study' },
  { page:'jobs', title:'求职', icon:'briefcase', href:'/career' },
  { page:'interest', title:'兴趣', icon:'compass', href:'/interest' },
  { page:'tools', title:'工具', icon:'tools', href:'/tools' },
];
const mobileSections = [sections[3], sections[2], sections[0], sections[1]];
const community = { page:'tree', title:'广场', icon:'grid', href:'/community' };
const contacts = { page:'contacts', title:'好友关注', icon:'users', href:'/social/friends?panel=friends' };
const profile = { page:'profile', title:'我的', icon:'user', href:'/me' };
const messages = { page:'chat', title:'消息', icon:'chat', href:'/chat' };
const home = { page:'study', title:'主页', icon:'home', href:sections[0].href };

const secondaryBranches = {
  study: [
    ['概览', 'overview'], ['时间线', 'timeline'], ['院校', 'schools'],
    ['分数线', 'scores'], ['试卷', 'papers'], ['资料', 'resources'],
    ['错题', 'mistakes'],
  ],
  jobs: [['推荐', 'recommend'], ['已投', 'submitted'], ['收藏', 'saved'], ['公司', 'companies'], ['简历', 'resume'], ['浏览器', 'browser']],
  interest: [['广场', 'plaza']],
  tree: [['全部', 'all'], ['学习', 'study'], ['求职', 'career'], ['兴趣', 'interest'], ['树洞', 'tree-hole'], ['同校', 'campus']],
  tools: [['全部', 'all'], ['最近使用', 'recent'], ['学习', 'study'], ['求职', 'career'], ['数据', 'data'], ['系统', 'system']],
  search: [['热搜', 'hot'], ['帖子', 'posts'], ['话题', 'topics'], ['同学', 'users']],
  read: [['在读', 'reading'], ['想读', 'want'], ['读完', 'finished']],
  settings: [['模型管理', 'models'], ['技能管理', 'skills'], ['MCP 管理', 'mcp']],
};
const studyMore = [['复习','review'],['导图','mindmaps'],['心情','mood'],['考试','exams'],['通知','notifications'],['助手','assistant'],['连接','connection']];

function secondaryLinks(active) {
  const section = activePage(active);
  const entries = secondaryBranches[section] || [];
  const params = new URLSearchParams(location.search);
  const current = section === 'settings' ? location.pathname.split('/').at(-1)
    : params.get(section === 'study' ? 'view' : 'tab') || entries[0]?.[1];
  return entries.map(([title, value]) => {
    const url = new URL(location.href);
    if (section === 'settings') url.pathname = '/settings/' + value;
    else url.searchParams.set(section === 'study' ? 'view' : 'tab', value);
    if (section === 'tree') {
      if (value === 'all') url.searchParams.delete('topic');
      else url.searchParams.set('topic', title);
      url.hash = 'feed';
    }
    return `<a class="workspace-secondary-chip${current === value ? ' is-active' : ''}" href="${url.pathname}${url.search}${url.hash}" data-secondary-tab="${value}" aria-current="${current === value ? 'page' : 'false'}">${title}</a>`;
  }).join('');
}

function link(entry) {
  return `<a href="${entry.href}" data-nav-page="${entry.page}" title="${entry.title}">${icon(entry.icon)}<span>${entry.title}</span></a>`;
}

function button(semanticIcon, label, name) {
  return `<button class="ds-button ds-icon-button" type="button" data-action="${name}" title="${label}" aria-label="${label}">${icon(semanticIcon)}</button>`;
}

function activePage(active) {
  if (active === 'tree') return location.pathname === '/interest' ? 'interest' : 'tree';
  if (active === 'chat' && (location.pathname.startsWith('/social/') || new URLSearchParams(location.search).get('panel') === 'friends')) return 'contacts';
  return active;
}

function updateSecondaryChips(header, active) {
  const secondary = header.querySelector('.workspace-secondary');
  if (!secondary) return;
  secondary.querySelector('.workspace-secondary-scroll').innerHTML = secondaryLinks(active);
  if (activePage(active) === 'study') {
    const current = new URLSearchParams(location.search).get('view');
    const more = studyMore.map(([title, value]) => `<a href="/study?view=${value}" data-secondary-tab="${value}"${current === value ? ' aria-current="page"' : ''}>${title}</a>`).join('');
    secondary.querySelector('.workspace-secondary-scroll').insertAdjacentHTML('afterend', `<div class="workspace-secondary-more"><button type="button" data-study-more aria-expanded="false">更多 ${icon('chevron')}</button><div class="workspace-secondary-more-menu" hidden>${more}</div></div>`);
  }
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
  const showCommandPalette = async () => {
    if (document.querySelector('.command-palette[open]')) return;
    const {openCommandPalette} = await import('../CommandPalette/CommandPalette.js?v=a57629ead48a5ad2');
    if (!document.querySelector('.command-palette[open]')) openCommandPalette();
  };
  let jumpUntil = 0;
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      showCommandPalette().catch(() => location.assign('/tools?tab=study'));
      return;
    }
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

// A desktop bootstrap must complete before page modules can restore the account.
// Ordinary web navigation can mount its shell while the local capability probe runs.
const bootstrapping=new URLSearchParams(location.hash.slice(1)).has('companion');
const probingCompanion=companionSession();
if (bootstrapping) await probingCompanion;

export function mountNavigation(active, { api = new BusinessApi() } = {}) {
  if(globalThis.chrome?.webview&&!document.documentElement.dataset.nativeCareerLinks){
    document.documentElement.dataset.nativeCareerLinks='true';
    document.addEventListener('click',event=>{
      if(document.body.dataset.careerPage||event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
      const link=event.target.closest('a[href]');if(!link||link.target==='_blank')return;
      const url=new URL(link.href);if(url.origin!==location.origin||!['/career','/career/'].includes(url.pathname))return;
      event.preventDefault();globalThis.chrome.webview.postMessage({type:'nebula-workspace-activate',href:url.href});
    });
  }
  mountSharedDropdowns();
  if (document.getElementById('nebula-navigation')) return;
  protectRestoredWorkspace();
  const styles=['/phase11/shared/DesignSystem/components.css?v=a57629ead48a5ad2', '/phase11/shared/AppNavigation/AppNavigation.css?v=a57629ead48a5ad2'];
  for (const href of styles) {
    if (document.querySelector(`link[href="${href}"],link[href^="/phase11/shared/DesignSystem/workspaces.css?v=a57629ead48a5ad2"]`)) continue;
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = href;
    document.head.append(sheet);
  }
  document.body.dataset.workspace = active;
  mountReferenceUi(active);
  mountChatBackdrop(document.body);

  const header = document.createElement('header');
  header.id = 'nebula-navigation';
  header.innerHTML = `
    <aside class="workspace-sidebar" id="workspace-sidebar" aria-label="工作区">
      <a class="workspace-brand" href="/study" title="NEBULA 主页">
        <span class="workspace-mark">N</span><span class="workspace-brand-name">NEBULA</span>
      </a>
      <nav class="workspace-desktop" aria-label="桌面工作区">
        <div class="workspace-nav-group">${sections.map(link).join('')}</div>
        <div class="workspace-nav-group">${[community, contacts].map(link).join('')}</div>
        <div class="workspace-privileged workspace-nav-group" aria-label="管理入口" hidden></div>
        <div class="workspace-nav-footer"><a class="workspace-download-card" href="/download" hidden>
          <span class="workspace-download-thumb">${icon('download')}</span>
          <span class="workspace-download-copy"><strong>下载桌面客户端</strong><small>消息免打扰 · 开机自启</small></span>
          <span class="workspace-download-cta">立即下载</span>
        </a>${link(profile)}</div>
      </nav>
    </aside>
    <div class="workspace-topbar">
      ${button('menu', '收起侧栏', 'sidebar')}
      <form class="workspace-search" action="/search" role="search">
        ${icon('search')}
        <input type="search" name="q" maxlength="64" placeholder="搜索故事、话题或同学" aria-label="搜索故事、话题或同学">
        <kbd aria-hidden="true">Ctrl K</kbd>
      </form>
      <div class="workspace-tools">
        <a class="ds-button ds-icon-button workspace-top-messages" href="/chat" title="消息" aria-label="消息">${icon('chat')}</a>
        <a class="workspace-account" aria-busy="true" title="正在恢复账号">
          <span class="account-dot"></span><span data-nav-user>登录</span>
        </a>
        <a class="ds-button ds-icon-button workspace-reader" href="/read/shelf" title="书架" aria-label="书架">${icon('book')}</a>
        <a class="ds-button ds-icon-button workspace-mobile-bell" href="/chat?panel=notifications" title="通知" aria-label="通知">${icon('bell')}</a>
        <a class="ds-button workspace-publish" data-variant="primary" href="/community?compose=1" title="发布话题" hidden>${icon('plus')}<span>发布</span></a>
        <a class="ds-button workspace-download" href="/download" title="下载客户端" hidden>${icon('download')}<span>下载</span></a>
        ${button('settings', '设置', 'settings')}
        <button class="ds-button ds-icon-button workspace-theme" type="button" title="切换主题" aria-label="切换主题"></button>
      </div>
    </div>
    <nav class="workspace-secondary" aria-label="当前页面分支"${secondaryBranches[activePage(active)]?.length ? '' : ' hidden'}>
      <div class="workspace-secondary-scroll">${secondaryLinks(active)}</div>
      <button class="ds-button workspace-secondary-filter" type="button" data-action="secondary-filter" aria-label="筛选">${icon('filter')}<span>筛选</span></button>
    </nav>
    <div class="continue-reading" hidden>
      <a class="continue-reading-link"></a>
      <a class="ds-button ds-icon-button continue-reading-listen" title="继续听书" aria-label="继续听书">${icon('play')}</a>
      ${button('close', '隐藏继续阅读', 'close-reader-banner')}
    </div>
    <nav class="workspace-mobile-sections" aria-label="功能分区">${mobileSections.map(link).join('')}</nav>
    <nav class="workspace-mobile-tabs" aria-label="页面导航">${[home, community, messages, profile].map(link).join('')}</nav>
    <dialog class="workspace-drawer" aria-labelledby="workspace-settings-title">
      <div class="workspace-drawer-content">
        <div class="workspace-drawer-header">
          <h2 id="workspace-settings-title">设置</h2>
          ${button('close', '关闭设置', 'close-settings')}
        </div>
        <div class="workspace-drawer-pills" aria-label="快捷入口">
          <button class="ds-button workspace-drawer-pill" type="button" data-action="settings-shortcut">${icon('settings')}<span>设置</span></button>
          <button class="ds-button workspace-drawer-pill" type="button" data-action="scan-shortcut" disabled title="扫一扫尚未接入二维码识别">${icon('scan')}<span>扫一扫</span></button>
        </div>
        <div class="workspace-settings-group workspace-drawer-card">
          <a data-personal-settings href="/me/settings" hidden>${icon('user')}<span>个人设置</span>${icon('chevron')}</a>
        </div>
        <div class="workspace-settings-group workspace-drawer-card">
          <div class="workspace-setting-row">${icon('bell')}<span>声音与通知</span>${icon('chevron')}</div>
          <div id="global-audio-panel"><p class="audio-placeholder">登录后可设置公告声音</p></div>
        </div>
        <details class="workspace-settings-group workspace-drawer-card" data-message-privacy hidden>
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
        <div class="workspace-settings-group workspace-drawer-card workspace-drawer-privileged" aria-label="管理入口" hidden></div>
        <button class="ds-button workspace-more-functions" type="button">${icon('grid')}<span>更多功能</span>${icon('chevron')}</button>
      </div>
    </dialog>`;
  document.body.prepend(header);
  mountReferenceNavigation(header,active);
  // Local runtime identity is independent of the cloud login state. Keep both
  // promotions hidden until the same-origin handshake finishes to avoid a flash.
  const displayDownloads = companion => {
    const installed = companion?.available === true && companion.authenticated === true && companion.runtime === 'desktop';
    for (const entry of header.querySelectorAll('.workspace-download-card, .workspace-download')) entry.hidden = installed;
  };
  void probingCompanion.then(displayDownloads, () => displayDownloads(null));
  const tools = header.querySelector('.workspace-tools');
  mountGlobalAssistant(tools, { fullPage:active === 'assistant' });
  tools.insertBefore(tools.querySelector('.workspace-assistant'), tools.querySelector('.workspace-publish'));
  tools.insertBefore(header.querySelector('.continue-reading'), tools.firstChild);
  mountTheme(header.querySelector('.workspace-theme'));
  bindShell(header, active);
  header.querySelector('[data-action=settings-shortcut]').onclick = () => { location.href = '/me/settings'; };
  header.querySelector('.workspace-more-functions').onclick = () => { location.href = '/tools'; };

  const secondary = header.querySelector('.workspace-secondary');
  updateSecondaryChips(header, active);
  if (active === 'study') {
    const moreButton = secondary.querySelector('[data-study-more]');
    const moreMenu = secondary.querySelector('.workspace-secondary-more-menu');
    moreButton.onclick = () => { moreMenu.hidden = !moreMenu.hidden; moreButton.setAttribute('aria-expanded', String(!moreMenu.hidden)); };
    moreMenu.onkeydown = event => {
      if (event.key === 'Escape') { event.preventDefault(); moreMenu.hidden = true; moreButton.setAttribute('aria-expanded', 'false'); moreButton.focus(); }
    };
    document.addEventListener('click', event => {
      if (!secondary.querySelector('.workspace-secondary-more')?.contains(event.target)) {
        moreMenu.hidden = true; moreButton.setAttribute('aria-expanded', 'false');
      }
    });
    secondary.addEventListener('click', event => {
      const chip = event.target.closest('[data-secondary-tab]');
      if (!chip || chip.origin !== location.origin) return;
      event.preventDefault();
      if (chip.href !== location.href) history.pushState(history.state, '', chip.href);
      moreMenu.hidden = true; moreButton.setAttribute('aria-expanded', 'false');
      window.dispatchEvent(new Event('nebula:study-view'));
      window.dispatchEvent(new Event('nebula:secondary-state'));
    });
  }
  if (active === 'tools') secondary.addEventListener('click',event=>{
    const chip=event.target.closest('a[data-secondary-tab]');
    if (!chip || chip.pathname!==location.pathname || event.button!==0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (chip.href===location.href) return;
    history.pushState(history.state,'',chip.href);
    window.dispatchEvent(new PopStateEvent('popstate',{state:history.state}));
  });
  const filterButton = header.querySelector('[data-action=secondary-filter]');
  const filterTarget = active === 'jobs' ? '#jobs-filter' : active === 'tree' ? '#open-filter' : null;
  filterButton.disabled = !filterTarget;
  if (!filterTarget) filterButton.title = '当前分支没有可用筛选条件';
  filterButton.onclick = () => {
    const target = document.querySelector(filterTarget);
    if (!target) return;
    if (target.tagName === 'BUTTON') target.click();
    else { target.scrollIntoView({ block:'center', behavior:'smooth' }); target.focus(); }
  };
  const syncSecondary = () => {
    const current = active === 'settings' ? location.pathname.split('/').at(-1)
      : new URLSearchParams(location.search).get(active === 'study' ? 'view' : 'tab') || secondary.querySelector('[data-secondary-tab]')?.dataset.secondaryTab;
    for (const chip of secondary.querySelectorAll('[data-secondary-tab]')) {
      const selected = chip.dataset.secondaryTab === current;
      chip.classList.toggle('is-active', selected);
      chip.setAttribute('aria-current', selected ? 'page' : 'false');
    }
    const moreButton = secondary.querySelector('[data-study-more]');
    if (moreButton) moreButton.classList.toggle('is-active', studyMore.some(([, value]) => value === current));
  };
  window.addEventListener('popstate', syncSecondary);
  window.addEventListener('nebula:secondary-state', syncSecondary);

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
    account.href = user?.id ? '/me' : accountEntry(currentWorkspace);
    settings.hidden = !user?.id;
    updatePrivacyAccount(user?.id);
    publish.hidden = !user?.id;
    continuation.hidden = true;
    dismissReading = undefined;
    if (!user?.id) return { user: null, role: null };

    if (active !== 'read' && 'indexedDB' in window) {
      import('../Reading/ContinueReading.js?v=a57629ead48a5ad2').then(module => module.continueReading(user.id)).then(book => {
        if (!book || current !== generation) return;
        const url = '/read/' + encodeURIComponent(book.id);
        continueLink.href = url;
        const point = book.progress[book.lastMode];
        continueLink.textContent = `继续《${book.title}》第 ${point.chapter + 1} 章`;
        continueLink.title = continueLink.textContent;
        continueAudio.href = url + '?mode=listen';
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
