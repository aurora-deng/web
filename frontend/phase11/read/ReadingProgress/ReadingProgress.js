import { readingApi } from '../ReadingApi/ReadingApi.js?v=edf5e0c46f95b509';

const modes = ['read','listen'];

export function connectReadingProgress(api, owner, shelf, {checkbox, status}) {
  const key = 'nebula:reading-sync:' + owner;
  const queued = new Map();
  let requests = new AbortController();
  let stopped = false;

  try { checkbox.checked = localStorage.getItem(key) === 'on'; } catch { /* Optional local preference. */ }
  const enabled = () => checkbox.checked && !stopped;
  const cancelQueued = () => {
    requests.abort();
    requests = new AbortController();
    for (const timer of queued.values()) clearTimeout(timer);
    queued.clear();
  };

  function changed() {
    try { localStorage.setItem(key, enabled() ? 'on' : 'off'); } catch { /* Controls still work for this visit. */ }
    if (!enabled()) cancelQueued();
    status.textContent = enabled() ? '进度同步已开启。' : '已暂停同步。';
  }
  checkbox.addEventListener('change', changed);

  function accept(book, point) {
    const {mode, chapter, offset, updatedAt} = point;
    if (!modes.includes(mode) || ![chapter,offset,updatedAt].every(Number.isSafeInteger) ||
        (book.progress[mode]?.updatedAt || 0) > updatedAt) return;
    book.progress[mode] = {chapter,offset,updatedAt};
  }

  async function send(id, mode, point) {
    return api.request(readingApi.patchReadingProgressDocId({docId:id}), {
      signal:requests.signal, data:{mode,chapter:String(point.chapter),offset:String(point.offset),updatedAt:String(point.updatedAt)},
    });
  }

  async function restore(book) {
    if (!enabled()) return book;
    const signal = requests.signal;
    try {
      const points = await api.request(readingApi.getReadingProgressDocId({docId:book.id}), {signal});
      for (const mode of modes) {
        const point = book.progress[mode];
        const remote = points.find(candidate => candidate.mode === mode);
        if (!signal.aborted && point?.updatedAt && point.updatedAt > (remote?.updatedAt || 0))
          points.push(await send(book.id,mode,point));
      }
      if (signal.aborted || !points.length) return book;
      status.textContent = '进度已同步。';
      return await shelf.update(book.id,row => { for (const point of points) accept(row,point); }) ?? book;
    } catch (error) {
      if (!signal.aborted) status.textContent = error.status === 401 ? '登录已过期，当前进度仍保存在本机。'
        : '暂时无法同步，进度已保存在本机。';
      return book;
    }
  }

  function schedule(id, mode, point) {
    if (!enabled()) return;
    const item = id + ':' + mode;
    clearTimeout(queued.get(item));
    const signal = requests.signal;
    queued.set(item,setTimeout(async () => {
      queued.delete(item);
      if (signal.aborted) return;
      try {
        const remote = await send(id,mode,point);
        if (!signal.aborted) {
          await shelf.update(id,row => accept(row,remote));
          status.textContent = '进度已同步。';
        }
      } catch {
        if (!signal.aborted) status.textContent = '暂时无法同步，进度已保存在本机。';
      }
    },1800));
  }

  function stop() {
    stopped = true;
    cancelQueued();
    checkbox.removeEventListener('change',changed);
  }

  return {restore,schedule,stop};
}
