import { treeApi } from '../tree/TreeApi/TreeApi.js?v=74eb42af2b9b3227';

export function mountQuickSearchTopics(form, api, account) {
  const search = form.querySelector('input');
  const panel = document.createElement('section');
  panel.className = 'workspace-search-preview';
  panel.setAttribute('aria-label', '热门搜索入口');
  panel.hidden = true;
  form.append(panel);
  let pending;
  let cached;

  function close() {
    pending?.abort();
    pending = undefined;
    panel.hidden = true;
  }

  function render(items) {
    const heading = document.createElement('strong');
    heading.textContent = items.some(item => item.rank) ? '热搜榜' : '浏览主题';
    const list = document.createElement('ul');
    for (const item of items) {
      const row = document.createElement('li');
      const topic = document.createElement('a');
      topic.textContent = item.rank ? item.rank + ' · ' + item.name : item.name;
      topic.href = '/phase11/tree/?topic=' + encodeURIComponent(item.name) + '#feed';
      topic.onclick = () => {
        void api.request(treeApi.postSearchTopicClick({}), {
          data:{categoryId:item.categoryId}, keepalive:true,
        }).catch(() => {});
      };
      row.append(topic);
      list.append(row);
    }
    const open = document.createElement('a');
    open.href = '/phase11/search/';
    open.textContent = '打开搜索页';
    panel.replaceChildren(heading, list, open);
    panel.hidden = false;
  }

  async function show() {
    const owner = account();
    if (!owner || search.value.trim() || !matchMedia('(min-width: 768px)').matches) {
      close();
      return;
    }
    if (cached?.owner === owner && cached.until > Date.now()) {
      render(cached.items);
      return;
    }
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    try {
      const response = await api.request(treeApi.getSearchHot({}, 'limit=8'), { signal:controller.signal });
      if (controller.signal.aborted || owner !== account() || document.activeElement !== search) return;
      cached = {owner, items:response.items, until:Date.now() + 30_000};
      render(cached.items);
    } catch (error) {
      if (!controller.signal.aborted && owner === account() && document.activeElement === search) render([]);
    } finally { if (pending === controller) pending = undefined; }
  }

  search.addEventListener('focus', show);
  search.addEventListener('click', show);
  search.addEventListener('nebula:search-open', show);
  search.addEventListener('input', show);
  form.addEventListener('focusout', event => { if (!form.contains(event.relatedTarget)) close(); });
  form.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      if (document.activeElement !== search) search.focus();
      close();
    }
  });
  return () => {
    close();
    if (document.activeElement === search) void show();
  };
}
