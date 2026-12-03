import { mountNavigation } from '../shared/AppNavigation/AppNavigation.js?v=1fc8b9d200d79382';
import { accountEntry } from '../shared/AccountSession/AccountSession.js?v=1fc8b9d200d79382';
import { BusinessApi } from '../shared/BusinessApi/BusinessApi.js?v=1fc8b9d200d79382';
import { enhanceSelect } from '../shared/DesignSystem/Dropdown.js?v=1fc8b9d200d79382';
import { splitChapters } from '../tools/LocalReader.js?v=1fc8b9d200d79382';
import { openShelf, bookId } from '../shared/Reading/ShelfStore.js?v=1fc8b9d200d79382';
import { createSentenceMarker, readingFrames } from '../shared/Reading/SentenceMarker.js?v=1fc8b9d200d79382';
import { createLocalSpeech } from '../shared/Reading/LocalSpeech.js?v=1fc8b9d200d79382';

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

let shelf, book, countdown;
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
  const record = await shelf.update(id, row => progress(row, mode, { chapter, offset }));
  if (book?.id === id && record) book = record;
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
  const found = await shelf.get(id);
  if (ended || current !== revision) return;
  if (!found) { notice('这份文档不在当前账号的本机书架。'); return; }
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
  guarded(async () => {
    if (file.size > 1_000_000 || !/\.(md|txt)$/i.test(file.name)) throw new Error('请选择不超过 1 MB 的 TXT 或 Markdown。');
    const text = await file.text();
    splitChapters(text);
    if (ended || selection !== importSequence) return;
    const imported = await shelf.save({ title:file.name.replace(/\.[^.]+$/, ''), text });
    if (!ended && selection === importSequence) await select(imported.id, { navigate:true });
  });
};
stateFilter.onchange = () => guarded(displayShelf);
for (const [id,label] of [['reader-state-filter','阅读状态'],['reader-speed','倍速'],['reader-timer','定时停止']]) {
  enhanceSelect(byId(id), label);
}
function openFromUrl() {
  const url = new URL(location.href);
  return select(url.searchParams.get('doc') || '', { mode:url.searchParams.get('mode') === 'listen' ? 'listen' : 'read' });
}
const api = new BusinessApi();
mountNavigation('read', { api });
window.addEventListener('pagehide', () => { ended = true; stopAudio(); shelf?.close(); }, { once:true });
guarded(async () => {
  try {
    const user = await api.restore();
    if (ended) return;
    shelf = await openShelf(user.id);
    if (ended) { shelf.close(); return; }
    shelfView.hidden = false;
    input.closest('label').hidden = false;
    notice('选择电子书导入，再打开目录开始阅读。');
    window.addEventListener('popstate', () => guarded(openFromUrl));
    await openFromUrl();
  } catch (error) {
    if (error.status !== 401) throw error;
    const login = byId('reader-login');
    login.hidden = false;
    login.href = accountEntry(location.pathname + location.search);
    notice('登录后可打开当前账号的本机书架。');
  }
});

