import { wishesApi } from '../wishes/WishesApi/WishesApi.js?v=edf5e0c46f95b509';
import { mountNavigation } from '../shared/AppNavigation/AppNavigation.js?v=edf5e0c46f95b509';
import { accountEntry } from '../shared/AccountSession/AccountSession.js?v=edf5e0c46f95b509';
import { BusinessApi } from '../shared/BusinessApi/BusinessApi.js?v=edf5e0c46f95b509';
import { contactsApi } from '../contacts/ContactsApi/ContactsApi.js?v=edf5e0c46f95b509';
import { treeApi } from '../tree/TreeApi/TreeApi.js?v=edf5e0c46f95b509';
import { storyText } from '../tree/StoryPreview/StoryPreview.js?v=edf5e0c46f95b509';
import { newSearchHistory } from './SearchHistory.js?v=edf5e0c46f95b509';
import { ServerRefresh } from '../shared/ServerRefresh/ServerRefresh.js?v=edf5e0c46f95b509';

const $ = id => document.getElementById(id);
const api = new BusinessApi();
const status = $('community-search-status');
const input = $('community-search-text');
const form = $('community-search-form');
const hot = $('community-hot');
const historyPanel = $('community-search-history');
const results = $('community-search-results');
const tabs = [...document.querySelectorAll('[data-result]')];
const more = $('community-search-more');
const expand = $('community-hot-expand');
const kinds = new Set(tabs.map(tab => tab.dataset.result));
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
let request;
let historyStore;
let cursor = '';
let limit = 10;

const trimQuery = value => Array.from((value || '').trim()).slice(0, 64).join('');
function urlState() {
  const search = new URLSearchParams(location.search);
  const kind = search.get('type');
  return { q:trimQuery(search.get('q')), kind:kinds.has(kind) ? kind : 'post' };
}
function button(text, click) {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'ds-button';
  item.textContent = text;
  item.onclick = click;
  return item;
}
function label(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}
function link(text, path, search = {}, fragment = '') {
  const node = label('a', text);
  const url = new URL(path, location.origin);
  for (const [field, value] of Object.entries(search)) url.searchParams.set(field, value);
  url.hash = fragment;
  node.href = url.href;
  return node;
}

function choose(q, kind = 'post', remember = false) {
  const url = new URL(location.pathname, location.origin);
  q = trimQuery(q);
  if (q) url.searchParams.set('q', q);
  if (q && kind !== 'post') url.searchParams.set('type', kind);
  if (remember) historyStore.add(q);
  if (url.href !== location.href) history.pushState(null, '', url.href);
  return display();
}

function showHistory() {
  const rows = historyStore.read();
  historyPanel.hidden = rows.length === 0;
  $('community-search-history-list').replaceChildren(...rows.map(query => {
    const item = document.createElement('li');
    const search = button(query, () => choose(query));
    const remove = button('删除', () => { historyStore.remove(query); showHistory(); });
    remove.setAttribute('aria-label', '删除搜索记录 ' + query);
    item.append(search, remove);
    return item;
  }));
}

function topicLink(item) {
  const node = link(item.name, '/phase11/tree/', {topic:item.name}, 'feed');
  node.addEventListener('click', () => {
    void api.request(treeApi.postSearchTopicClick({}), {
      data:{ categoryId:item.categoryId }, keepalive:true,
    }).catch(() => {});
  });
  return node;
}

async function showHot(signal) {
  const wishlist=api.request(wishesApi.getWishes({}),{signal}).catch(()=>null);
  $('community-hot-list').replaceChildren();
  expand.hidden = true;
  hot.hidden = false;
  showHistory();
  const result = await api.request(treeApi.getSearchHot({}, 'limit=' + limit), { signal });
  if (signal.aborted) return;
  const ranked = result.items.some(item => item.rank > 0);
  $('community-hot-title').textContent = ranked ? '热搜榜' : '浏览主题';
  const updated = result.refreshedAt ? '更新于 ' +
      new Date(result.refreshedAt).toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit'}) : '';
  $('community-hot-freshness').textContent = [updated, result.stale && '榜单更新延迟'].filter(Boolean).join(' · ');
  const rows = result.items.map(item => {
    const row = document.createElement('li');
    if (item.rank) row.append(label('span', String(item.rank), 'topic-rank'));
    row.append(topicLink(item));
    if (item.rank) row.append(label('small', '热度 ' + number.format(Number(item.heatTenths) / 10)));
    const hide = button('不感兴趣', async () => {
      hide.disabled = true;
      try {
        await api.request(treeApi.postSearchNegative({}), { data:{ categoryId:item.categoryId }, signal });
        if (!signal.aborted) await display();
      } catch (error) {
        if (!signal.aborted) { status.textContent = error.message; hide.disabled = false; }
      }
    });
    hide.setAttribute('aria-label', '对' + item.name + '不感兴趣');
    row.append(hide);
    return row;
  });
  if (!rows.length) rows.push(label('li', '当前没有可展示的主题。'));
  const wishes=await wishlist;
  if(signal.aborted) return;
  if(wishes?.self) {
    const pinned=label('li',null,'hot-wish-entry');
    pinned.append(label('span','0','topic-rank'),link('我的许愿树','/community/tree'),
      label('small',`我的 ${wishes.count} 块牌 · 今日 +${wishes.today}`));
    rows.unshift(pinned);
  }
  $('community-hot-list').replaceChildren(...rows);
  expand.hidden = limit === 50 || result.items.length < limit;
}

async function showResults({ q, kind }, signal, append) {
  const search = new URLSearchParams({ q, limit:'20', ...(kind==='post'?{publicOnly:'true'}:{}) });
  let items;
  if (kind === 'user') {
    if (append) search.set('after', cursor);
    const page = await api.request(contactsApi.getUsersSearch({}, search), { signal });
    items = page.items.map(user => link(user.displayName || user.username, '/phase11/profile/', {user:user.id}));
    if (!signal.aborted) cursor = page.nextCursor === '0' ? '' : page.nextCursor;
  } else if (kind === 'topic') {
    const topics = await api.request(treeApi.getTreeCategories({}), { signal });
    items = topics.filter(topic => topic.name.toLocaleLowerCase().includes(q.toLocaleLowerCase()))
      .map(topic => topicLink({name:topic.name, categoryId:topic.id}));
    if (!signal.aborted) cursor = '';
  } else {
    if (append) search.set('before', cursor);
    const page = await api.request(treeApi.getTreePosts({}, search), { signal });
    items = page.posts.map(post => link(storyText(post).title, '/phase11/tree/', {post:post.id}, 'feed'));
    if (!signal.aborted) cursor = page.posts.length >= 20 ? page.next : '';
  }
  if (signal.aborted) return;
  const list = $('community-search-result-list');
  if (!items.length && !append) {
    const empty = label('li', '没有匹配的结果。');
    if (kind === 'post') empty.append(link('发布相关帖子', '/phase11/tree/', {compose:'1'}, 'feed'));
    list.append(empty);
  }
  list.append(...items.map(item => { const row = document.createElement('li'); row.append(item); return row; }));
  more.hidden = !cursor;
}

async function display({ append = false } = {}) {
  if (!historyStore) return;
  request?.abort();
  const { signal } = request = new AbortController();
  const parameters = urlState();
  input.value = parameters.q;
  $('community-search-cancel').hidden = !parameters.q;
  status.textContent = '正在读取…';
  try {
    hot.hidden = Boolean(parameters.q);
    historyPanel.hidden = Boolean(parameters.q);
    results.hidden = !parameters.q;
    if (!parameters.q) { await showHot(signal); return; }
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.result === parameters.kind));
    if (!append) {
      cursor = '';
      $('community-search-result-list').replaceChildren();
    }
    more.hidden = true;
    await showResults(parameters, signal, append);
  } catch (error) {
    if (!signal.aborted) status.textContent = error.message;
  } finally {
    if (!signal.aborted && status.textContent === '正在读取…') status.textContent = '';
  }
}

const session = await mountNavigation('search', { api });
if (!session?.user) {
  status.textContent = '请登录后搜索。';
  const login = $('community-search-login');
  login.href = accountEntry(location.pathname + location.search);
  login.hidden = false;
  input.disabled = form.querySelector('button').disabled = true;
} else {
  historyStore = newSearchHistory(String(session.user.id));
  form.onsubmit = event => { event.preventDefault(); void choose(input.value, urlState().kind, true); };
  $('community-search-cancel').onclick = () => { void choose(''); input.focus(); };
  $('community-search-clear').onclick = () => { historyStore.clear(); showHistory(); };
  $('community-hot-reload').onclick = () => display();
  expand.onclick = () => { limit = 50; return display(); };
  more.onclick = () => display({ append:true });
  tabs.forEach(tab => { tab.onclick = () => choose(urlState().q, tab.dataset.result); });
  window.addEventListener('popstate', () => display());
  window.addEventListener('pagehide', () => request?.abort(), { once:true });
  void display();
  new ServerRefresh({events:['tree.post.created','tree.post.updated','tree.post.removed'],
    refresh:()=>{
      // Typed searches and expanded result pages remain under the user's control.
      if(input.value.trim()!==urlState().q||document.activeElement===input)return;
      if(!urlState().q)return display();
    }});
}
