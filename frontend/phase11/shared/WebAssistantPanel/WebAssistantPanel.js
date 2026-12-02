import { webAiApi } from '../../ai/WebAiApi/WebAiApi.js?v=17feb698eaffa78a';
import { BusinessApi } from '../BusinessApi/BusinessApi.js?v=17feb698eaffa78a';
import { modelConnection, openModelConnection, requestOwnModel, resetModelConnection, restoreModelMode } from '../ModelConnection/ModelConnection.js?v=17feb698eaffa78a';
import { xiaoYanAvatar } from '../XiaoYan/XiaoYan.js?v=17feb698eaffa78a';
import { PersonalAgent } from '../PersonalAgent/PersonalAgent.js?v=17feb698eaffa78a';
import { openPreferenceSettings } from '../PersonalAgent/PreferenceSettings.js?v=17feb698eaffa78a';
import { assistantInference } from '../PersonalAgent/AssistantInference.js?v=17feb698eaffa78a';
import { runAgentTurn } from '../PersonalAgent/AgentTurnDag.js?v=17feb698eaffa78a';
import { WebAssistantHistory } from './WebAssistantHistory.js?v=17feb698eaffa78a';
import { delegationTask, openBrowserAiDelegation } from '../BrowserAiDelegation/BrowserAiDelegation.js?v=17feb698eaffa78a';

const make = (tag, content, className) => {
  const element = document.createElement(tag);
  if (content) element.textContent = content;
  if (className) element.className = className;
  return element;
};
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), number => number.toString(16).padStart(2, '0')).join('');

export class WebAssistantPanel {
  constructor(host, { close, hasPrivateSpace = false, site = 'origin' } = {}) {
    this.host = host;
    this.api = new BusinessApi();
    this.models = [];
    this.site = site;
    host.innerHTML = `
      <header class="assistant-heading">
        <div><strong>小研</strong><small>网页对话</small></div>
        <a class="assistant-mode" href="/phase11/assistant/" hidden>私人空间</a>
        <a data-full-view href="/phase11/assistant/?mode=web">展开对话</a>
        <button type="button" data-close aria-label="关闭小研">×</button>
      </header>
      <p class="assistant-status" role="status">正在读取账号与模型…</p>
      <div class="assistant-threadbar">
        <select data-web-thread aria-label="小研网页会话"></select>
        <button type="button" data-new>新对话</button>
        <button type="button" data-connection>模型连接</button>
        <button type="button" data-browser-ai>请其他 AI 协助</button>
        <button type="button" data-personalization>个性化记忆</button>
      </div>
      <details class="web-assistant-notice" open>
        <summary>对话的发送范围</summary>
        <p data-route-summary></p>
        <label><input data-web-consent type="checkbox">我了解发送范围，本站和外部 API 仅用于非保密对话。</label>
      </details>
      <div class="assistant-messages" aria-live="polite"></div>
      <form class="assistant-composer">
        <textarea required maxlength="8000" rows="3" placeholder="和小研聊聊…" aria-label="给小研的消息"></textarea>
        <footer><span data-provider></span><button type="button" data-stop disabled>停止</button><button type="submit">发送</button></footer>
      </form>`;
    host.querySelector('.assistant-heading').prepend(xiaoYanAvatar());
    host.querySelector('[data-close]').hidden = !close;
    host.querySelector('[data-full-view]').hidden = !close;
    host.querySelector('.assistant-mode').hidden = !hasPrivateSpace;
    host.querySelector('[data-close]').onclick = () => close?.();
    this.status = host.querySelector('[role=status]');
    this.list = host.querySelector('.assistant-messages');
    this.input = host.querySelector('textarea');
    this.threads = host.querySelector('[data-web-thread]');
    this.form = host.querySelector('form');
    this.consent = host.querySelector('[data-web-consent]');
    this.consent.onchange = () => { if (!this.consent.checked) this.agent?.cancelAnalysis(); };
    this.threads.onchange = () => { this.history?.select(this.threads.value); this.paint(); };
    host.querySelector('[data-new]').onclick = () => { if (!this.controller && this.history) { this.history.create(id()); this.paint(); this.input.focus(); } };
    host.querySelector('[data-connection]').onclick = () => this.connections();
    host.querySelector('[data-browser-ai]').onclick = () => this.delegate(this.input.value);
    host.querySelector('[data-personalization]').onclick = async () => {
      await this.start();
      if (this.agent && !this.preferenceDialog?.open) this.preferenceDialog = openPreferenceSettings(this.agent);
    };
    host.querySelector('[data-personalization]').hidden = !site;
    host.querySelector('[data-stop]').onclick = () => this.stop();
    this.form.onsubmit = event => { event.preventDefault(); this.send(); };
    this.input.onkeydown = event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); this.form.requestSubmit(); }
    };
    this.provider();
  }

  start() {
    if (this.history) return Promise.resolve();
    this.loading ??= this.load().finally(() => { this.loading = null; });
    return this.loading;
  }

  async load() {
    try {
      this.owner = String((await this.api.restore()).id);
      if (this.disposed) return;
      this.history = new WebAssistantHistory(this.owner, this.site ? sessionStorage : null, this.site);
      if (this.site) this.agent = new PersonalAgent(this.owner, 'web', { site: this.site });
      restoreModelMode(this.history.mode,this.history.ollama);
      let modelError = false;
      try { this.models = await this.api.request(webAiApi.getAiWebModels({})); }
      catch { modelError = true; }
      if (!this.models.some(model => String(model.accountId) === this.history.model)) this.history.model = String(this.models[0]?.accountId || '');
      this.history.save();
      this.status.textContent = modelError ? '本站模型目录暂不可用，可以配置其他连接。' : '对话保留在当前浏览器标签页。';
      this.paint();
      this.provider();
    } catch (error) {
      this.status.textContent = error.status === 401 ? '登录 NEBULA 后即可使用小研。' : error.message;
    }
  }

  connections() {
    if (this.controller) { this.status.textContent = '结束当前回复后再切换模型。'; return; }
    if (!this.history) { this.start(); return; }
    if (this.connectionDialog?.open) return;
    this.connectionDialog = openModelConnection({
      serverModel: this.history.model,
      serverModels: this.models,
      testServer: (signal, model) => this.generateServer([{ role: 'user', content: 'Reply briefly with OK.' }], signal, { model, maxTokens: 8 }),
      onChange: value => {
        this.history.setConnection(value);
        this.agent?.cancelAnalysis();
        this.consent.checked = false;
        this.provider();
      },
    });
  }

  provider() {
    const connection = modelConnection();
    const name = this.models.find(model => String(model.accountId) === this.history?.model)?.name;
    this.host.querySelector('[data-provider]').textContent = connection.provider === 'server' ? name || '本站模型'
      : `${connection.provider === 'ollama' ? '本机 Ollama' : '自带 API'} · ${connection.model || '待配置'}`;
    this.host.querySelector('[data-route-summary]').textContent = {
      server: '输入和本段上下文将交给本站 Linux AI。',
      ollama: '输入和本段上下文由浏览器发给你这台电脑的 Ollama。',
      custom: '输入、上下文和 API Key 将由浏览器发给你填写的服务商。',
    }[connection.provider];
  }

  paint() {
    this.threads.replaceChildren(...(this.history?.threads || []).map(thread => new Option(thread.title, thread.id)));
    if (!this.history?.current) this.threads.append(new Option('新对话', ''));
    this.threads.value = this.history?.selected || '';
    this.list.replaceChildren(...(this.history?.current?.messages || []).map(message => this.bubble(message)));
    if (!this.list.children.length) {
      const empty = make('div', null, 'assistant-empty');
      empty.append(xiaoYanAvatar(), make('strong', '今天想聊点什么？'));
      this.list.append(empty);
    }
    this.list.scrollTop = this.list.scrollHeight;
  }

  bubble(message) {
    const row = make('article', null, `assistant-bubble ${message.role}`);
    const finish = { length: '达到输出上限', stopped: '已停止', interrupted: '回复中断' }[message.finish];
    const author = message.role === 'user' ? '我' : finish ? '小研 · ' + finish : '小研';
    row.append(make('small', author), make('p', message.content));
    return row;
  }

  async generateServer(messages, signal, { model = this.history?.model, maxTokens = 1024, onText, onFinish } = {}) {
    return assistantInference({
      start: (data, signal) => this.api.request(webAiApi.postAiWebGenerations({}), { data, signal }),
      poll: (generation, after, signal) => this.api.request(webAiApi.getAiWebGenerationsGeneration({ generation }, `after=${after}`), { signal }),
      stop: generation => this.api.request(webAiApi.deleteAiWebGenerationsGeneration({ generation })),
    }, messages, { model, maxTokens, signal, onText, onFinish, web: true });
  }

  busy(running) {
    this.threads.disabled = running;
    this.host.querySelectorAll('[data-new],[data-connection],[data-personalization],button[type=submit]').forEach(button => { button.disabled = running; });
    this.consent.disabled = running;
    this.host.querySelector('[data-stop]').disabled = !running;
  }

  async send() {
    if (this.controller || this.loading) return;
    const content = this.input.value.trim();
    if (!content) return;
    const task = delegationTask(content);
    if (task !== null) { this.delegate(task); return; }
    if (!this.consent.checked) { this.status.textContent = '请先确认当前模型的发送范围。'; return; }
    await this.start();
    if (!this.history || !this.consent.checked || this.controller || this.disposed) return;
    const connection = modelConnection();
    if (connection.provider === 'custom' && !connection.endpoint) { this.status.textContent = '请在模型连接中重新填写外部地址与 Key。'; return; }
    const thread = this.history.current || this.history.create(id());
    const message = { role: 'user', content };
    const recent = this.history.modelContext(thread);
    this.history.append(thread, message);
    this.input.value = '';
    this.paint();
    const bubble = this.bubble({ role: 'assistant', content: '正在思考…' });
    this.list.append(bubble);
    this.list.scrollTop = this.list.scrollHeight;
    const controller = this.controller = new AbortController();
    const signal = controller.signal;
    let idleTimer;
    const markActivity = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(new DOMException('模型长时间没有输出。', 'TimeoutError')), 120000);
    };
    markActivity();
    this.busy(true);
    this.status.textContent = '小研正在回答…';
    const output = bubble.querySelector('p');
    let visibleAnswer = '';
    let frame = null;
    let lengthLimited = false;
    try {
      const model = this.history.model;
      const predict = (messages, { signal, maxTokens, onText, onFinish }) => connection.provider === 'server'
        ? this.generateServer(messages, signal, { model, maxTokens, onText, onFinish })
        : requestOwnModel(connection, messages, { signal, maxTokens, onText, onFinish });
      const result = await runAgentTurn({
        agent: this.agent, text: content, id: id(), mode: 'web', infer: predict,
        readHistory: () => recent, readCheckpoint: () => thread.checkpoint,
        saveCheckpoint: checkpoint => this.history.checkpoint(thread, checkpoint),
        onStage: stage => {
          markActivity();
          if (stage === 'compacting') this.status.textContent = '小研正在压缩旧对话…';
          if (stage === 'answering') this.status.textContent = '小研正在回答…';
        },
        generate: async ({ messages, maxTokens }, generationSignal) => {
          const answer = await predict(messages, {
            signal: generationSignal, maxTokens,
            onText: text => {
              if (!text || text === visibleAnswer) return;
              const first = !visibleAnswer;
              visibleAnswer = text;
              if (first) output.textContent = text;
              else if (frame === null) frame = requestAnimationFrame(() => {
                frame = null;
                output.textContent = visibleAnswer;
              });
              markActivity();
            },
            onFinish: reason => { lengthLimited = reason === 'length'; },
          });
          if (!answer.trim()) throw new Error('模型没有返回可显示的文字。');
          return { state: 'completed', answer };
        },
      }, signal);
      if (this.disposed) return;
      this.history.append(thread, { role: 'assistant', content: result.answer, ...(lengthLimited ? { finish: 'length' } : {}) });
      this.paint();
      this.status.textContent = (result.compacted ? '旧对话已压缩。' : '') +
        (lengthLimited ? '回答达到输出上限，已保存已生成的部分。' : '回答已保存到当前标签页。');
    } catch (error) {
      const issue = signal.aborted ? signal.reason : error;
      const detail = issue.name === 'AbortError' ? '已停止。' : issue.name === 'TypeError' ? '连接失败，请检查模型地址和浏览器访问限制。' : issue.message;
      if (visibleAnswer) {
        this.history.append(thread, { role: 'assistant', content: visibleAnswer,
          finish: issue.name === 'AbortError' ? 'stopped' : 'interrupted' });
      }
      if (this.disposed) return;
      if (visibleAnswer) this.paint();
      else output.textContent = detail;
      this.status.textContent = visibleAnswer ? `${detail} 已保留本次已显示的内容。` : '本次回答未完成。';
    } finally {
      clearTimeout(idleTimer);
      if (frame !== null) cancelAnimationFrame(frame);
      this.controller = null;
      if (!this.disposed) this.busy(false);
    }
  }

  stop() { this.controller?.abort(); }
  delegate(initialText) {
    if (!this.disposed && !this.browserAiDialog?.open)
      this.browserAiDialog = openBrowserAiDelegation({initialText});
  }
  dispose() {
    this.disposed = true; this.stop(); this.agent?.dispose();
    this.browserAiDialog?.close();
    this.connectionDialog?.close(); this.preferenceDialog?.close(); resetModelConnection();
  }
}
