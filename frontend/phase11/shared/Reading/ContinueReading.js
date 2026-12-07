import { openShelf, bookId } from './ShelfStore.js?v=edf5e0c46f95b509';

export async function continueReading(owner) {
  const shelf = await openShelf(owner);
  let entries;
  try { entries = await shelf.list(); }
  finally { shelf.close(); }
  const book = entries.find(entry => entry.state === 'reading' && bookId.test(entry.id) && entry.progress[entry.lastMode]);
  if (!book) return null;
  const key = 'nebula:continue-reading:' + owner + ':' + book.id;
  try { if (Number(localStorage.getItem(key)) > Date.now()) return null; } catch {}
  return { ...book, dismiss() {
    try { localStorage.setItem(key, String(Date.now() + 86_400_000)); } catch {}
  } };
}

