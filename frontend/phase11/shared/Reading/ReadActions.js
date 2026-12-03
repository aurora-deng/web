import { extractReadableBlocks } from './ReadableContent.js?v=8d89f246b703d393';
import { createSentenceMarker, readingFrames } from './SentenceMarker.js?v=8d89f246b703d393';
import { createLocalSpeech } from './LocalSpeech.js?v=8d89f246b703d393';
import { openShelf } from './ShelfStore.js?v=8d89f246b703d393';

export function readActions(scope, { title, source, owner, allowSave = false }) {
  const panel = document.createElement('div');
  panel.className = 'read-actions';
  const notice = document.createElement('p');
  notice.setAttribute('role', 'status');
  const speak = document.createElement('button');
  speak.type = 'button';
  speak.textContent = '听书';
  const local = createLocalSpeech();
  const marker = createSentenceMarker();
  let active = false;
  let disposed = false;

  function stop() {
    local.stop();
    marker.clear();
    active = false;
    speak.textContent = '听书';
    speak.removeAttribute('aria-pressed');
  }

  speak.onclick = () => {
    if (active) { stop(); notice.textContent = '已停止。'; return; }
    try {
      const frames = readingFrames(scope);
      if (!frames.length) { notice.textContent = '当前没有可听的正文。'; return; }
      local.start(frames.map(frame => frame.text), {
        onSentence: index => marker.show(frames[index]),
        onFinish() { stop(); notice.textContent = '正文播放结束。'; },
        onError(message) { stop(); notice.textContent = message; },
      });
      active = true;
      speak.textContent = '停止听书';
      speak.setAttribute('aria-pressed', 'true');
      notice.textContent = '正在播放此篇正文。';
    } catch (error) { stop(); notice.textContent = error.message; }
  };
  panel.append(speak);
  if (allowSave) {
    const save = document.createElement('button');
    save.type = 'button';
    save.textContent = '保存到本机书架';
    save.onclick = async () => {
      save.disabled = true;
      let shelf;
      try {
        const text = extractReadableBlocks(scope).map(block => block.text).join('\n\n');
        if (!text) throw new Error('当前没有可保存的正文。');
        shelf = await openShelf(owner);
        if (disposed) return;
        const book = await shelf.save({ title, text, source, kind:'post' });
        if (disposed) return;
        const link = document.createElement('a');
        link.href = '/phase11/read/?doc=' + book.id;
        link.textContent = '在书架打开';
        notice.replaceChildren(document.createTextNode('已保存当前正文的本机副本。 '), link);
      } catch (error) {
        if (!disposed) notice.textContent = error.message || '书架暂时不可用。';
      } finally { shelf?.close(); save.disabled = false; }
    };
    panel.append(save);
  }
  panel.append(notice);
  return { panel, dispose() { disposed = true; stop(); } };
}
