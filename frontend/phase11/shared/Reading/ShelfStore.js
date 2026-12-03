const collection = 'books';
const maximumBooks = 48;
const validOwner = /^[1-9][0-9]{0,19}$/;
export const bookId = /^[a-f0-9]{64}$/;

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error ?? new Error('书架事务未保存。'));
  });
}

export async function openShelf(owner) {
  if (!validOwner.test(String(owner))) throw new Error('请先登录后打开本机书架。');
  if (!globalThis.indexedDB) throw new Error('当前浏览器无法保存本机书架。');
  const opening = indexedDB.open('nebula-reader-' + owner, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(collection, { keyPath:'id' });
  const database = await result(opening);
  database.onversionchange = () => database.close();

  async function mutate(job) {
    const transaction = database.transaction(collection, 'readwrite');
    const complete = committed(transaction);
    complete.catch(() => {});
    try {
      const value = await job(transaction.objectStore(collection));
      await complete;
      return value;
    } catch (error) {
      try { transaction.abort(); } catch {}
      throw error;
    }
  }

  return {
    close: () => database.close(),
    async list() {
      const rows = await result(database.transaction(collection).objectStore(collection).getAll());
      return rows.sort((a,b) => b.updated - a.updated);
    },
    get: id => result(database.transaction(collection).objectStore(collection).get(id)),
    async save({ title, text, kind = 'md', source = '' }) {
      if (typeof text !== 'string' || !text.trim() || text.length > 1_000_000) throw new Error('文档须含文字且不超过 100 万字符。');
      if (!['md','post','yantu'].includes(kind)) throw new Error('未知阅读来源。');
      const data = new TextEncoder().encode(kind + '\0' + source + '\0' + text);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
      const id = [...digest].map(value => value.toString(16).padStart(2, '0')).join('');
      return mutate(async store => {
        const previous = await result(store.get(id));
        if (previous) return previous;
        if (await result(store.count()) >= maximumBooks) throw new Error('本机书架已满，请先移除不再阅读的文档。');
        const book = { id, title:String(title || '未命名文档').trim().slice(0,120), text, kind, source,
          updated:Date.now(), progress:{}, state:'planned', marks:[] };
        await result(store.add(book));
        return book;
      });
    },
    async update(id, change) {
      if (!bookId.test(id)) throw new Error('无效的文档编号。');
      return mutate(async store => {
        const book = await result(store.get(id));
        if (!book) return null;
        change(book);
        book.updated = Date.now();
        await result(store.put(book));
        return book;
      });
    },
    remove: id => mutate(store => result(store.delete(id))),
  };
}

