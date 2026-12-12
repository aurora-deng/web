import {bookFormat,bookPrompt,renderBookDraft} from '../../tools/BookDraft.js?v=aaa21dfee9a5e099';
import {requestOwnModel} from '../../shared/ModelConnection/ModelConnection.js?v=aaa21dfee9a5e099';
import {enhanceSelect} from '../../shared/DesignSystem/Dropdown.js?v=aaa21dfee9a5e099';

export function mountBookGenerator(saveBook) {
  const bookForm = document.getElementById('book-form');
  const bookStatus = document.getElementById('book-status');
  const bookGenerate = document.getElementById('book-generate');
  const bookCancel = document.getElementById('book-cancel');
  const bookExport = document.getElementById('book-export');
  let bookRequest, bookText = '';

  bookForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (bookRequest) return;
    const fields = bookForm.elements;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
    bookRequest = controller; bookGenerate.disabled = true; bookCancel.disabled = false;
    bookText = ''; bookExport.disabled = true;
    try {
      const messages = bookPrompt(fields.topic.value, fields.audience.value, fields.major.value);
      const model = fields.model.value.trim();
      if (!model) throw new Error('请填写本机 Ollama 中已有的模型 ID');
      bookStatus.textContent = '正在等待本机 Ollama 生成读物草稿…';
      let finishReason;
      const reply = await requestOwnModel({provider:'ollama', endpoint:'http://127.0.0.1:11434', model, key:''},
        messages, {signal, maxTokens:2048, ollamaFormat:bookFormat, onFinish:reason => { finishReason = reason; }});
      signal.throwIfAborted();
      if (finishReason === 'length') throw new Error('草稿达到输出长度上限，请缩小主题后重试。');
      bookText = renderBookDraft(reply);
      await saveBook(fields.topic.value.trim(),bookText);
      signal.throwIfAborted();
      bookExport.disabled = false;
      bookStatus.textContent = '草稿已添加到书架。请核对事实后导出或听书。';
    } catch (error) {
      bookStatus.textContent = signal.aborted ? '生成已取消或超时。'
        : error instanceof TypeError ? '无法连接本机 Ollama，请核对服务和浏览器来源许可。' : error.message;
    } finally {
      bookRequest = undefined; bookGenerate.disabled = false; bookCancel.disabled = true;
    }
  });
  bookCancel.addEventListener('click', () => bookRequest?.abort());
  bookForm.addEventListener('input', () => { bookRequest?.abort(); bookText = ''; bookExport.disabled = true; });
  window.addEventListener('pagehide', () => bookRequest?.abort());
  bookExport.addEventListener('click', () => {
    if (!bookText) return;
    const url = URL.createObjectURL(new Blob([bookText], {type:'text/markdown;charset=utf-8'}));
    const link = document.createElement('a'); link.href = url; link.download = 'topic-book-draft.md';
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  bookGenerate.disabled = false;
  enhanceSelect(bookForm.elements.audience,'面向读者');
}
