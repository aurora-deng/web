// Local-only reader. Input is text, never rendered as HTML or sent to a server.
const clean = value => String(value ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();

export function splitChapters(source) {
  const content = clean(source);
  if (!content) throw new Error('文档没有可阅读文字');
  if (content.length > 1_000_000) throw new Error('文档文字超过 100 万字符，请拆分后导入。');
  const lines = content.split('\n'), chapters = [];
  let title = '正文', body = [];
  const append = () => { if (body.some(line => line.trim())) chapters.push({title, text:body.join('\n').trim()}); };
  for (const line of lines) {
    const heading = /^\s*(?:#{1,3}\s+(.+)|((?:第[一二三四五六七八九十百千0-9]+[章节篇回])[^\n]{0,60}))\s*$/.exec(line);
    if (heading) { append(); title = (heading[1] || heading[2]).trim().slice(0, 80); body = []; }
    else body.push(line);
  }
  append();
  if (!chapters.length) chapters.push({title:'正文',text:content});
  if (chapters.length > 300) throw new Error('章节超过 300 章，请拆分后导入。');
  return chapters;
}

export function speechChunks(source, max = 180) {
  const text = clean(source).replace(/\s+/g, ' ');
  if (!text) return [];
  const chunks = [];
  let rest = text;
  while (rest.length && chunks.length < 6000) {
    if (rest.length <= max) { chunks.push(rest); break; }
    const segment = rest.slice(0, max);
    const stop = Math.max(segment.lastIndexOf('。'), segment.lastIndexOf('！'), segment.lastIndexOf('？'),
      segment.lastIndexOf('.'), segment.lastIndexOf('!'), segment.lastIndexOf('?'), segment.lastIndexOf(' '));
    const cut = stop >= Math.floor(max / 2) ? stop + 1 : max;
    chunks.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trimStart();
  }
  return chunks.filter(Boolean);
}

const byId = id => document.getElementById(id);
export function mountLocalReader({speech = globalThis.speechSynthesis} = {}) {
  const input = byId('reader-file'), list = byId('reader-chapters'), paper = byId('reader-paper');
  const status = byId('reader-status'), play = byId('reader-play'), stop = byId('reader-stop');
  const rate = byId('reader-rate');
  const wavInput = byId('reader-wav-file'), wavPreview = byId('reader-wav-player');
  const wavStatus = byId('reader-wav-status');
  let chapters = [], current = 0, generation = 0;
  let wavUrl = '', wavSelection = 0;
  const halt = () => { generation++; speech?.cancel(); play.disabled = !chapters.length; stop.disabled = true; };
  const notice = message => { status.textContent = message; };
  const view = index => {
    halt(); wavPreview.pause(); current = index;
    paper.textContent = chapters[index].text;
    for (const button of list.querySelectorAll('button')) button.setAttribute('aria-current',
      Number(button.dataset.chapter) === index ? 'true' : 'false');
    notice(`正在阅读：${chapters[index].title}。文字仅在当前页面内。`);
  };
  function loadText(text) {
    const loaded = splitChapters(text);
    chapters = loaded; list.replaceChildren();
    chapters.forEach((chapter, index) => {
      const button = document.createElement('button'); button.type = 'button';
      button.dataset.chapter = String(index); button.textContent = chapter.title;
      button.addEventListener('click', () => view(index)); list.append(button);
    });
    view(0); notice(`已在本页读取 ${chapters.length} 章；不上传、不持久保存。`);
  }
  input.addEventListener('change', async () => {
    halt(); const request = generation; chapters = []; list.replaceChildren(); paper.textContent = ''; play.disabled = true;
    const file = input.files?.[0]; input.value = '';
    if (!file) return;
    if (file.size > 1_000_000 || !/\.(?:txt|md)$/i.test(file.name)) { notice('只接受不超过 1 MB 的 TXT 或 Markdown 文件。'); return; }
    try {
      const text = await file.text();
      if (request !== generation) return;
      loadText(text);
    } catch (error) { if (request === generation) notice(error.message); }
  });
  play.addEventListener('click', () => {
    if (!speech || typeof SpeechSynthesisUtterance === 'undefined') { notice('当前浏览器没有可用的系统朗读能力。'); return; }
    if (!chapters.length) return;
    const localVoices = speech.getVoices().filter(voice => voice.localService);
    const language = /[\u3400-\u9fff]/.test(chapters[current].text) ? 'zh' : 'en';
    const voice = localVoices.find(item => item.lang.toLowerCase().startsWith(language)) || localVoices[0];
    if (!voice) { notice('浏览器暂未提供本地语音。可继续阅读文字。'); return; }
    wavPreview.pause();
    halt(); const token = generation, chunks = speechChunks(chapters[current].text);
    if (!chunks.length) { notice('当前章节没有可朗读的文字。'); return; }
    let index = 0; play.disabled = true; stop.disabled = false;
    const next = () => {
      if (token !== generation) return;
      if (index >= chunks.length) { play.disabled = false; stop.disabled = true; notice('本章朗读结束。'); return; }
      const utterance = new SpeechSynthesisUtterance(chunks[index++]);
      utterance.voice = voice; utterance.lang = voice.lang; utterance.rate = Number(rate.value) || 1;
      utterance.onend = next;
      utterance.onerror = () => { if (token === generation) { halt(); notice('系统朗读失败，可继续阅读文字。'); } };
      speech.speak(utterance);
    };
    next(); notice(`正在使用系统本地语音朗读：${chapters[current].title}。`);
  });
  stop.addEventListener('click', () => { halt(); notice('已停止朗读。'); });

  function clearWav() {
    wavPreview.pause();
    wavPreview.removeAttribute('src');
    wavPreview.load();
    if (wavUrl) URL.revokeObjectURL(wavUrl);
    wavUrl = '';
    wavPreview.hidden = true;
    wavStatus.textContent = '';
  }
  wavInput.addEventListener('change', async () => {
    const file = wavInput.files?.[0], selection = ++wavSelection;
    wavInput.value = '';
    clearWav();
    if (!file) return;
    if (file.size > 48 * 1024 * 1024) { wavStatus.textContent = 'WAV 须在 48 MiB 以内。'; return; }
    try {
      const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      const header = String.fromCharCode(...signature);
      if (header.length !== 12 || !header.startsWith('RIFF') || !header.endsWith('WAVE')) throw new Error('Invalid WAV');
      if (selection !== wavSelection) return;
      wavUrl = URL.createObjectURL(file.slice(0, file.size, 'audio/wav'));
      wavPreview.src = wavUrl;
      wavPreview.hidden = false;
      wavStatus.textContent = '已载入本机 WAV。';
    } catch { if (selection === wavSelection) wavStatus.textContent = '无法读取所选文件，请选择 PCM WAV。'; }
  });
  wavPreview.addEventListener('play', halt);
  wavPreview.addEventListener('error', () => { if (wavUrl) wavStatus.textContent = '浏览器无法播放这份 WAV。'; });
  window.addEventListener('pagehide', () => { halt(); wavSelection++; clearWav(); });
  return {loadText};
}
