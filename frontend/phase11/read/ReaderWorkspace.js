import { connectReadingProgress } from './ReadingProgress/ReadingProgress.js?v=43914d5e2e64ea2c';
import { mountBookGenerator } from './BookGenerator/BookGenerator.js?v=43914d5e2e64ea2c';
import { mountNavigation } from '../shared/AppNavigation/AppNavigation.js?v=43914d5e2e64ea2c';
import { accountEntry } from '../shared/AccountSession/AccountSession.js?v=43914d5e2e64ea2c';
import { BusinessApi } from '../shared/BusinessApi/BusinessApi.js?v=43914d5e2e64ea2c';
import { enhanceSelect } from '../shared/DesignSystem/Dropdown.js?v=43914d5e2e64ea2c';
import { splitChapters } from '../tools/LocalReader.js?v=43914d5e2e64ea2c';
import { openShelf, bookId } from '../shared/Reading/ShelfStore.js?v=43914d5e2e64ea2c';
import { createSentenceMarker, readingFrames } from '../shared/Reading/SentenceMarker.js?v=43914d5e2e64ea2c';
import { createLocalSpeech } from '../shared/Reading/LocalSpeech.js?v=43914d5e2e64ea2c';

const byId = name => document.getElementById(name);
const status = byId('reader-state');
const message = byId('reader-progress');
const article = byId('reader-article');
const directory = byId('reader-contents');
const list = byId('reader-books');
const play = byId('reader-listen');
const stop = byId('reader-stop');
const stateFilter = byId('reader-state-filter');
const input = byId('reader-import');
const shelfView = byId('reader-content');
const surface = byId('reader-document');
const localSpeech = createLocalSpeech();
const marker = createSentenceMarker();
const stateNames = { planned:'想读', reading:'在读', finished:'读完' };

let shelf, book, countdown, progressSync;
let chapterIndex = 0, paragraphIndex = 0, chapters = [];
let revision = 0, importSequence = 0, ended = false;
function notice(text) { status.textContent = text; }

function button(text, activate) {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'ds-button';
  item.textContent = text;
  item.addEventListener('click', activate);
  return item;
}

async function guarded(task) {
  try { await task(); }
  catch (error) { if (!ended) notice(error.message || '书架暂时不可用，请重试。'); }
}

function stopAudio() {
  localSpeech.stop();
  clearTimeout(countdown);
  marker.clear();
  play.disabled = false;
  stop.disabled = true;
}

function progress(bookState, mode, point) {
  bookState.progress[mode] = point;
  bookState.lastMode = mode;
  if (bookState.state === 'planned') bookState.state = 'reading';
}

async function savePoint(mode, chapter, offset) {
  if (!book || ended) return;
  const id = book.id;
  const record = await shelf.update(id, row => {
    const updatedAt = Math.max(Date.now(), (row.progress[mode]?.updatedAt || 0) + 1);
    progress(row, mode, {chapter,offset,updatedAt});
  });
  if (record) {
    if (book?.id === id) book = record;
    progressSync?.schedule(id,mode,record.progress[mode]);
  }
}

async function displayShelf() {
  const rows = await shelf.list();
  if (ended) return;
  const filtered = rows.filter(row => !stateFilter.value || row.state === stateFilter.value);
  list.replaceChildren(...filtered.map(row => {
    const li = document.createElement('li');
    const item = button(row.title, () => guarded(() => select(row.id, { navigate:true })));
    item.setAttribute('aria-current', String(row.id === book?.id));
    const label = document.createElement('small');
    label.textContent = stateNames[row.state] || stateNames.planned;
    item.append(label);
    li.append(item);
    return li;
  }));
  if (!filtered.length) {
    const empty = document.createElement('li');
    empty.textContent = rows.length ? '所选状态下还没有文档。' : '导入 TXT 或 Markdown 开始阅读。';
    list.append(empty);
  }
}

function showNotes() {
  byId('reader-notes').replaceChildren(...book.marks.map(mark => {
    const row = document.createElement('li');
    row.append(button(`${chapters[mark.chapter]?.title || '正文'} · 第 ${mark.offset + 1} 段`, () => showChapter(mark.chapter, mark.offset)));
    if (mark.note) {
      const note = document.createElement('p');
      note.textContent = mark.note;
      row.append(note);
    }
    return row;
  }));
}

function showChapter(index, paragraph = 0, scroll = false) {
  stopAudio();
  chapterIndex = Math.max(0, Math.min(chapters.length - 1, index));
  const chapter = chapters[chapterIndex];
  const title = document.createElement('h3');
  title.textContent = chapter.title;
  const blocks = chapter.text.split(/\n\s*\n/g).filter(part => part.trim());
  article.replaceChildren(title, ...blocks.map((text, number) => {
    const node = document.createElement('p');
    node.dataset.readBlock = String(number);
    node.textContent = text;
    return node;
  }));
  paragraphIndex = Math.max(0, Math.min(blocks.length - 1, paragraph));
  for (const control of directory.querySelectorAll('button')) {
    control.setAttribute('aria-current', String(Number(control.dataset.chapter) === chapterIndex));
  }
  byId('reader-previous').disabled = chapterIndex === 0;
  byId('reader-next').disabled = chapterIndex === chapters.length - 1;
  message.textContent = `第 ${chapterIndex + 1} / ${chapters.length} 章`;
  if (scroll) article.querySelector(`[data-read-block="${paragraphIndex}"]`)?.scrollIntoView({ block:'nearest' });
}

function updateLink(id, mode = 'read') {
  const url = new URL(location.href);
  if (id) url.searchParams.set('doc', id);
  else url.searchParams.delete('doc');
  if (id && mode === 'listen') url.searchParams.set('mode', mode);
  else url.searchParams.delete('mode');
  if (url.href !== location.href) history.pushState(history.state, '', url);
}

async function select(id, { navigate = false, mode = 'read' } = {}) {
  const current = ++revision;
  stopAudio();
  if (!bookId.test(id)) {
    book = undefined;
    surface.hidden = true;
    if (navigate) updateLink('');
    await displayShelf();
    return;
  }
  let found = await shelf.get(id);
  if (ended || current !== revision) return;
  if (!found) { notice('这份文档不在当前账号的本机书架。'); return; }
  found = await progressSync?.restore(found) ?? found;
  if (ended || current !== revision) return;
  chapters = splitChapters(found.text);
  book = found;
  byId('reader-title').textContent = found.title;
  directory.replaceChildren(...chapters.map((chapter, index) => {
    const row = document.createElement('li');
    const control = button(chapter.title, () => {
      showChapter(index);
      guarded(() => savePoint('read', chapterIndex, 0));
    });
    control.dataset.chapter = String(index);
    row.append(control);
    return row;
  }));
  surface.hidden = false;
  const point = found.progress[mode] || { chapter:0, offset:0 };
  showChapter(point.chapter, mode === 'read' ? point.offset : 0, mode === 'read' && point.offset > 0);
  if (mode === 'listen') message.textContent += ' · 点「听书」继续';
  showNotes();
  notice('');
  if (navigate) updateLink(id, mode);
  await displayShelf();
}

function goTo(index) {
  showChapter(index);
  guarded(() => savePoint('read', chapterIndex, 0));
}
byId('reader-previous').onclick = () => goTo(chapterIndex - 1);
byId('reader-next').onclick = () => goTo(chapterIndex + 1);
article.addEventListener('click', event => {
  const target = event.target.closest('[data-read-block]');
  if (!target || !book) return;
  paragraphIndex = Number(target.dataset.readBlock);
  guarded(() => savePoint('read', chapterIndex, paragraphIndex));
});

play.onclick = () => {
  if (!book) return;
  const frames = readingFrames(article);
  if (!frames.length) { message.textContent = '本章没有可听的正文。'; return; }
  const chapter = chapterIndex;
  const saved = book.progress.listen;
  const from = saved?.chapter === chapter && saved.offset < frames.length ? saved.offset : 0;
  try {
    localSpeech.start(frames.map(frame => frame.text), {
      from, rate:byId('reader-speed').value,
      onSentence(index) {
        marker.show(frames[index], { scroll:true });
        message.textContent = `第 ${chapter + 1} 章 · 第 ${index + 1} / ${frames.length} 句`;
      },
      onAdvance: index => guarded(() => savePoint('listen', chapter, index)),
      onFinish() { stopAudio(); message.textContent = '本章听书结束。'; },
      onError(error) { stopAudio(); message.textContent = error; },
    });
    play.disabled = true;
    stop.disabled = false;
    const minutes = Number(byId('reader-timer').value);
    if (minutes) countdown = setTimeout(() => { stopAudio(); message.textContent = '已按定时设置停止。'; }, minutes * 60_000);
  } catch (error) {
    stopAudio();
    message.textContent = error.message;
  }
};
stop.onclick = () => { stopAudio(); message.textContent = '已停止，可继续听书。'; };
byId('reader-font').oninput = event => article.style.setProperty('--reader-font', event.currentTarget.value + 'px');
byId('reader-night').onclick = event => {
  const night = article.toggleAttribute('data-night');
  event.currentTarget.setAttribute('aria-pressed', String(night));
};
byId('reader-mark-form').onsubmit = event => {
  event.preventDefault();
  if (!book) return;
  const note = byId('reader-note').value.trim();
  const chapter = chapterIndex, offset = paragraphIndex, id = book.id;
  guarded(async () => {
    const updated = await shelf.update(id, row => {
      const previous = row.marks.find(mark => mark.chapter === chapter && mark.offset === offset);
      if (previous) previous.note = note;
      else {
        if (row.marks.length >= 200) throw new Error('单本文档最多保存 200 条书签。');
        row.marks.push({ chapter, offset, note });
      }
    });
    if (updated && book?.id === id) { book = updated; byId('reader-note').value = ''; showNotes(); }
  });
};
byId('reader-finish').onclick = () => guarded(async () => {
  if (!book) return;
  const id = book.id;
  const updated = await shelf.update(id, row => { row.state = 'finished'; });
  if (updated && book?.id === id) { book = updated; notice('已标为读完。'); }
  await displayShelf();
});
const uploadShelf=byId('reader-content');
uploadShelf.addEventListener('dragover',event=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();});
uploadShelf.addEventListener('drop',event=>{
  if(!event.dataTransfer.files.length)return;
  event.preventDefault();
  const file=event.dataTransfer.files[0];
  const selection=++importSequence;
  guarded(()=>importBook(file,selection));
});
byId('reader-remove').onclick = () => guarded(async () => {
  if (!book || !confirm('从本机书架移出这份文档和它的阅读进度？')) return;
  const id = book.id;
  await shelf.remove(id);
  if (book?.id === id) await select('', { navigate:true });
});

input.onchange = () => {
  const file = input.files?.[0], selection = ++importSequence;
  input.value = '';
  if (!file) return;
  guarded(()=>importBook(file,selection));
};
async function importBook(file,selection) {
  if (file.size > 1_000_000 || !/\.(md|txt)$/i.test(file.name)) throw new Error('请选择不超过 1 MB 的 TXT 或 Markdown。');
  const text=await file.text();
  splitChapters(text);
  if(ended || selection!==importSequence) return;
  const title=text.match(/^---\s*\n(?:[^\n]*\n)*?title:\s*([^\n]+)/i)?.[1]?.trim() || file.name.replace(/\.[^.]+$/,'');
  const imported=await shelf.save({title,text});
  if(!ended && selection===importSequence) await select(imported.id,{navigate:true});
}
const shelfTabs = {reading:'reading',want:'planned',finished:'finished'};
function syncShelfTab() {
  const tab = new URLSearchParams(location.search).get('tab') || 'reading';
  stateFilter.value = shelfTabs[tab] || 'reading';
  guarded(displayShelf);
}
stateFilter.onchange = () => {
  const tab = Object.keys(shelfTabs).find(key => shelfTabs[key] === stateFilter.value) || 'reading';
  const url = new URL(location.href); url.searchParams.set('tab', tab);
  history.replaceState(history.state, '', url);
  window.dispatchEvent(new Event('nebula:secondary-state'));
  guarded(displayShelf);
};
document.querySelector('.workspace-secondary')?.addEventListener('click', event => {
  const chip = event.target.closest('[data-secondary-tab]');
  if (!chip || chip.origin !== location.origin) return;
  event.preventDefault(); history.pushState(history.state, '', chip.href);
  window.dispatchEvent(new Event('nebula:secondary-state'));
  syncShelfTab();
});
for (const [id,label] of [['reader-state-filter','阅读状态'],['reader-speed','倍速'],['reader-timer','定时停止']]) {
  enhanceSelect(byId(id), label);
}
function openFromUrl() {
  const url = new URL(location.href);
  const routeId = url.pathname.startsWith('/read/') && url.pathname !== '/read/shelf'
    ? decodeURIComponent(url.pathname.slice('/read/'.length)) : '';
  return select(routeId || url.searchParams.get('doc') || '', { mode:url.searchParams.get('mode') === 'listen' ? 'listen' : 'read' });
}
const api = new BusinessApi();
mountNavigation('read', { api });
window.addEventListener('pagehide', () => { ended = true; stopAudio(); progressSync?.stop(); shelf?.close(); }, { once:true });
guarded(async () => {
  try {
    const user = await api.restore();
    if (ended) return;
    shelf = await openShelf(user.id);
    if (ended) { shelf.close(); return; }
    const checkbox = byId('reader-sync');
    progressSync = connectReadingProgress(api, String(user.id), shelf, {checkbox, status:byId('reader-sync-status')});
    checkbox.closest('label').hidden = false;
    checkbox.addEventListener('change', () => { if (checkbox.checked && book) guarded(openFromUrl); });
    window.addEventListener('nebula:user', event => {
      if (!ended && String(event.detail?.id || '') !== String(user.id)) {
        ended = true;
        stopAudio();
        progressSync.stop();
        shelf.close();
        location.reload();
      }
    });
    shelfView.hidden = false;
    input.closest('label').hidden = false;
    const generation=byId('reader-generate');
    generation.hidden=false;
    generation.open=location.hash==='#generate';
    mountBookGenerator(async (title,text)=>{
      splitChapters(text);
      if(ended) throw new Error('书架已关闭。');
      const imported=await shelf.save({title,text});
      if(!ended) await select(imported.id,{navigate:true});
    });
    notice('选择电子书导入，再打开目录开始阅读。');
    window.addEventListener('popstate', () => { syncShelfTab(); guarded(openFromUrl); });
    syncShelfTab();
    await openFromUrl();
  } catch (error) {
    if (error.status !== 401) throw error;
    const login = byId('reader-login');
    login.hidden = false;
    login.href = accountEntry(location.pathname + location.search);
    notice('登录后可打开当前账号的本机书架。');
  }
});

