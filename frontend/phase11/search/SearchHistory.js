function keyFor(user) { return 'nebula:community-search:1:' + user; }

export function newSearchHistory(user) {
  const key = keyFor(user);
  function read() {
    try {
      const entries = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(entries) ? entries.filter(entry => typeof entry === 'string').slice(0, 12) : [];
    } catch { return []; }
  }
  function write(entries) {
    try {
      if (entries.length) localStorage.setItem(key, JSON.stringify(entries));
      else localStorage.removeItem(key);
    } catch {}
  }
  return {
    read,
    add(query) { if (query) write([query, ...read().filter(entry => entry !== query)].slice(0, 12)); },
    remove(query) { write(read().filter(entry => entry !== query)); },
    clear() { write([]); },
  };
}
