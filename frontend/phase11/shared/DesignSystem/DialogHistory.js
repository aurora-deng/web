const entries = new Map();
const suspended = new Set();
let popBound = false;
const inline = dialog => dialog.dataset.uiLayer === 'inline';

function stack() {
  const saved = history.state?.nebulaUiLayers;
  return Array.isArray(saved) ? saved.filter(id => entries.has(id) && !inline(entries.get(id).dialog)) : [];
}

function write(next, replace = false) {
  const url = new URL(location.href);
  for (const kind of ['drawer','sheet','dialog']) {
    const current = [...next].reverse().find(id => entries.get(id)?.kind === kind);
    if (current) url.searchParams.set(kind, current);
    else if (entries.has(url.searchParams.get(kind))) url.searchParams.delete(kind);
  }
  history[replace ? 'replaceState' : 'pushState']({ ...history.state, nebulaUiLayers:next }, '', url);
}

function syncHistory() {
  const retained = new Set(stack());
  for (const [id, entry] of entries) {
    if (inline(entry.dialog)) continue;
    if (entry.dialog.open && !retained.has(id)) entry.dialog.close();
    else if (!entry.dialog.open && retained.has(id)) {
      if (entry.restore) entry.dialog.showModal();
      else retained.delete(id);
    }
  }
  if (retained.size !== stack().length) write([...retained], true);
}

export function registerDialog(dialog, { kind = 'dialog', key = dialog.id, restore = true } = {}) {
  if (inline(dialog)) return;
  if (!key || entries.has(key) || !['drawer','sheet','dialog'].includes(kind)) return;
  entries.set(key, { dialog, kind, restore });
  dialog.dataset.uiLayer = kind;
  let previous = dialog.open;
  const observer = new MutationObserver(() => {
    if (inline(dialog)) { previous = dialog.open; suspended.delete(key); return; }
    const open = dialog.open;
    if (open === previous) return;
    previous = open;
    if (!open && suspended.delete(key)) return;
    if (open) suspended.delete(key);
    const current = stack();
    if (open && !current.includes(key)) {
      write([...current, key]);
      for (const [otherId, entry] of entries) {
        if (otherId === key || inline(entry.dialog) || !entry.dialog.open) continue;
        suspended.add(otherId);
        entry.dialog.close();
      }
    }
    if (!open && current.at(-1) === key) history.back();
    else if (!open && current.includes(key)) write(current.filter(id => id !== key), true);
  });
  observer.observe(dialog, { attributes:true, attributeFilter:['open'] });
  if (!popBound) {
    window.addEventListener('popstate', syncHistory);
    window.addEventListener('pagehide', () => { window.removeEventListener('popstate', syncHistory); popBound = false; }, { once:true });
    popBound = true;
  }
  window.addEventListener('pagehide', () => { observer.disconnect(); entries.delete(key); }, { once:true });
}

