import { LocalAssistantApi } from '../LocalAssistantApi/LocalAssistantApi.js?v=43914d5e2e64ea2c';
import { modelConnection, openRouterFreeModel, requestOwnModel } from '../ModelConnection/ModelConnection.js?v=43914d5e2e64ea2c';
import { connectScriptChannel } from './BrowserScriptChannel.js?v=43914d5e2e64ea2c';

export function configuredSiteApi(siteId, connection) {
  return siteId === 'openrouter' && connection.provider === 'custom' && connection.endpoint === openRouterFreeModel.endpoint &&
    connection.model === openRouterFreeModel.model && connection.key ? {...connection} : null;
}

export function publicTask(text) {
  const prompt = String(text || '').trim();
  if (!prompt || prompt.length > 8000) throw new Error('请输入 1 至 8000 字符的公开任务。');
  if (/-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk-[a-zA-Z0-9_-]{12,}|eyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)\b|(?:api[ _-]?key|access[ _-]?token|password|cookie|密码|令牌)\s*[:=：]\s*\S+/i.test(prompt)) {
    throw new Error('任务中疑似有密钥或凭据。请移除后再继续。');
  }
  if (/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d)|\b(?:10\.\d{1,3}|127\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b|\b[A-Z]:[\\/]|\\\\[\w.-]+[\\/]/i.test(prompt)) {
    throw new Error('请先移除任务中的联系方式、本机路径或内网地址。');
  }
  return prompt;
}

export function delegationTask(text) {
  return /^(?:\/协作|(?:请|需要)(?:网页|桌面|其他)\s*AI\s*协助)(?:\s*[:：]\s*|\s+|$)([\s\S]*)$/i.exec(text.trim())?.[1] ?? null;
}

const openRouter = {id:'openrouter', name:'OpenRouter 免费模型'};
export const aiWebsiteDirectory = Object.freeze([
  ['ChatGPT', 'https://chatgpt.com/', '网页目录 · 待适配'],
  ['DeepSeek', 'https://chat.deepseek.com/', '网页目录 · 待适配'],
  ['豆包', 'https://www.doubao.com/chat/', '网页目录 · 待适配'],
  ['Gemini', 'https://gemini.google.com/', '网页目录 · 待适配'],
  ['Kimi', 'https://www.kimi.com/', '网页目录 · 待适配'],
  ['OpenRouter', 'https://openrouter.ai/chat', '免费 API · 需配置 Key'],
].map(Object.freeze));

function pollDelay(signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, 200);
    function stop() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', stop, {once:true});
  });
}

export function openBrowserAiDelegation({initialText = '', localApi} = {}) {
  const local = localApi || new LocalAssistantApi();
  const dialog = document.createElement('dialog');
  dialog.className = 'browser-ai-dialog';
  dialog.setAttribute('aria-label', 'AI 协作');
  dialog.innerHTML = (
    '<section class="dialog-card dialog-wide">' +
    '<header><h2>AI 协作</h2><button class="dialog-close" type="button" data-dismiss aria-label="关闭">×</button></header>' +
    '<label>协作工具<select data-site></select></label>' +
    '<p data-destination></p>' +
    '<details data-directory><summary>AI 网站目录</summary><ul></ul></details>' +
    '<label data-model-row hidden>本机模型<select data-model></select></label>' +
    '<label data-key-row hidden>OpenRouter Key<input type="password" data-key autocomplete="new-password" maxlength="4096" placeholder="只保留在本弹窗"></label>' +
    '<div class="browser-ai-actions"><button type="button" data-scan class="outline-button">发现桌面 AI</button>' +
    '<button type="button" data-script-toggle class="outline-button">连接网页扩展</button></div>' +
    '<section data-script-setup hidden><p>仅连接你管理且已启用协作协议的网页。</p>' +
    '<label>扩展 ID<input data-script-id maxlength="32" autocomplete="off"></label>' +
    '<button type="button" data-script-connect class="primary-button">读取已授权站点</button></section>' +
    '<section data-scan-confirm hidden><p>允许读取 Windows 安装应用的名称，并检查本机 Ollama 和 LM Studio 的模型列表？扫描不会发送你的任务。</p>' +
    '<button type="button" data-scan-allow class="primary-button">允许并扫描</button> <button type="button" data-scan-cancel class="outline-button">取消扫描</button></section>' +
    '<ul data-apps hidden aria-label="发现的本机应用"></ul>' +
    '<label>本次任务<textarea data-task rows="5" maxlength="8000" placeholder="只填写需要交给这个工具的任务"></textarea></label>' +
    '<label class="assistant-consent"><input type="checkbox" data-approval>我已核对这次的任务和接收方。</label>' +
    '<div class="browser-ai-actions"><button type="button" class="primary-button" data-run disabled>确认并提交任务</button>' +
    '<button type="button" data-stop-task class="outline-button" disabled>停止任务</button></div>' +
    '<p role="status" data-status></p>' +
    '<section data-result hidden><h3 data-source></h3><pre data-output></pre>' +
    '<button type="button" data-copy-answer class="outline-button">复制答案</button></section></section>'
  );
  const get = name => dialog.querySelector('[data-' + name + ']');
  const select = get('site'), task = get('task'), approval = get('approval'), model = get('model');
  const key = get('key'), status = get('status');
  const lifetime = new AbortController();
  const {signal} = lifetime;
  const sites = new Map([[openRouter.id, openRouter]]);
  const configured = configuredSiteApi(openRouter.id, modelConnection());
  let scanning = false, connecting = false, running = null, script;
  select.append(new Option(openRouter.name, openRouter.id));
  const directory = get('directory').querySelector('ul');
  for (const [name, url, capability] of aiWebsiteDirectory) {
    const row = document.createElement('li');
    row.textContent = name + ' · ' + new URL(url).hostname + ' · ' + capability;
    directory.append(row);
  }
  task.value = initialText;
  const info = () => sites.get(select.value);
  const tell = message => { status.textContent = message; };
  const exposed = () => select.value === openRouter.id;
  const keyValue = () => key.value.trim() || configured?.key;
  const alive = () => dialog.open && !signal.aborted;

  function update() {
    const site = info();
    const busy = scanning || connecting || Boolean(running) || !get('scan-confirm').hidden;
    select.disabled = busy; task.readOnly = busy; key.readOnly = busy; model.disabled = busy;
    get('model-row').hidden = site.transport !== 'desktop';
    get('key-row').hidden = !exposed() || Boolean(configured);
    approval.disabled = busy;
    get('scan').disabled = busy;
    for (const name of ['script-toggle','script-connect','script-id']) get(name).disabled = busy;
    get('run').disabled = busy || !approval.checked || !task.value.trim() || !(exposed() ? keyValue() : site.transport === 'script' || model.value);
    get('stop-task').disabled = !running || running.signal.aborted;
    get('destination').textContent = exposed()
      ? '仅将这段任务发给 OpenRouter 及其免费模型服务商。请移除个人资料、项目源码和凭据。'
      : site.transport === 'script' ? '仅将这段任务交给 ' + site.url + '。扩展在后台标签页执行。'
      : '仅将这段任务交给本机 ' + site.name + '。会以流式文字显示回复。';
  }

  function reset() { approval.checked = false; update(); }

  function showModelOptions() {
    model.replaceChildren(...(info().models || []).map(id => new Option(id, id)));
    reset();
  }

  function paintSites(old) {
    select.replaceChildren(...Array.from(sites.values(), site => new Option(site.name, site.id)));
    select.value = sites.has(old) ? old : openRouter.id;
    showModelOptions();
  }

  function paintApps(apps) {
    const folder = get('apps');
    folder.replaceChildren();
    const old = select.value;
    for (const [id, site] of sites) if (site.transport === 'desktop') sites.delete(id);
    for (const app of apps) {
      if (typeof app.name !== 'string' || !Array.isArray(app.models)) continue;
      const supported = ['ollama', 'lmstudio'].includes(app.id);
      if (supported && app.models.length) sites.set(app.id, {...app, transport:'desktop'});
      if (!supported && !app.installed) continue;
      const row = document.createElement('li');
      const detail = app.models.length ? '可后台调用'
        : !supported ? '已发现，暂无后台接口'
        : app.installed ? '已安装，未发现可用模型。请打开本机服务后重试'
        : '未发现可用服务';
      row.textContent = app.name + ' · ' + detail;
      folder.append(row);
    }
    folder.hidden = !folder.children.length;
    paintSites(old);
  }

  async function connectScript() {
    if (!alive() || connecting || scanning || running || get('script-setup').hidden) return;
    const old = select.value;
    connecting = true;
    script?.close();
    script = null;
    for (const [id, site] of sites) if (site.transport === 'script') sites.delete(id);
    paintSites(old);
    tell('正在读取扩展的站点授权…');
    try {
      script = connectScriptChannel(get('script-id').value.trim(), signal);
      const catalog = await script.catalog(AbortSignal.any([signal, AbortSignal.timeout(6000)]));
      signal.throwIfAborted();
      for (const entry of catalog.slice(0,12)) {
        if (!entry || !/^\d{1,2}$/.test(entry.id) || typeof entry.name !== 'string' || entry.name.length > 48 ||
            typeof entry.url !== 'string' || entry.url.length > 2048) continue;
        const url = new URL(entry.url);
        if (url.protocol !== 'http:' || !['127.0.0.1','localhost'].includes(url.hostname) || url.username || url.password || url.search || url.hash) continue;
        const id = 'script-' + entry.id;
        sites.set(id,{id, provider:entry.id, name:entry.name + ' · 网页扩展', url:url.href, transport:'script'});
      }
      const first = Array.from(sites.values()).find(site => site.transport === 'script');
      paintSites(first?.id || old);
      get('script-setup').hidden = true;
      tell(first ? '扩展已连接。选择站点并确认任务后，才会打开后台标签页。' : '扩展中还没有可用站点。');
    } catch (error) {
      script?.close(); script = null;
      if (alive()) tell(error.message);
    } finally { connecting = false; update(); }
  }

  async function scan() {
    if (!alive() || scanning || running || get('scan-confirm').hidden) return;
    get('scan-confirm').hidden = true;
    scanning = true; reset();
    tell('正在读取已安装应用和本机模型列表…');
    try {
      if (!localApi) {
        const capabilities = await local.start();
        signal.throwIfAborted();
        if (!capabilities.available) throw Error('需要用 Windows 伴侣打开本机入口并登录。');
      }
      const {apps} = await local.request('/desktop-ai/discover', {method:'POST', data:{confirmed:true}, signal});
      signal.throwIfAborted();
      if (!Array.isArray(apps)) throw Error('本机未返回应用列表。');
      paintApps(apps);
      tell('扫描完成。请选择标为可后台调用的应用。');
    } catch (error) {
      if (alive()) tell(error.message);
    } finally { scanning = false; update(); }
  }

  async function desktopReply(site, modelId, prompt, taskSignal, onText, onFinish) {
    const id = crypto.randomUUID();
    const path = '/desktop-ai/tasks/' + id;
    let complete = false;
    try {
      const first = await local.request('/desktop-ai/tasks', {method:'POST',
        data:{id, provider:site.id, model:modelId, prompt, confirmed:true}, signal:AbortSignal.timeout(8000)});
      if (first.id !== id) throw Error('本机未确认协作任务。');
      let state = first, errors = 0;
      for (;;) {
        taskSignal.throwIfAborted();
        if (state.answer) onText(state.answer);
        if (state.state === 'completed') { complete = true; onFinish(state.finish); return state.answer; }
        if (state.state !== 'running') throw Error(state.state === 'stopped' ? '本机任务已停止。' : '本机模型未完成回答，请检查模型状态。');
        await pollDelay(taskSignal);
        try {
          state = await local.request(path, {signal:AbortSignal.any([taskSignal, AbortSignal.timeout(4000)])});
          errors = 0;
        } catch (error) {
          taskSignal.throwIfAborted();
          if ((error.status && error.status < 500) || ++errors >= 3) throw error;
        }
      }
    } finally {
      if (!complete) local.request(path, {method:'DELETE', signal:AbortSignal.timeout(3000)}).catch(() => {});
    }
  }

  async function submit() {
    const site = info(), remote = exposed(), browserScript = site.transport === 'script', modelId = model.value, apiKey = keyValue();
    if (!alive() || running || scanning || connecting || !get('scan-confirm').hidden || !approval.checked ||
        !(remote ? apiKey : browserScript ? script : modelId)) return;
    let prompt;
    try { prompt = publicTask(task.value); }
    catch (error) { reset(); tell(error.message); return; }

    const controller = running = new AbortController();
    const taskSignal = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(150000)]);
    let answer = '', finish = '', frame = null;
    const output = get('output');
    const onText = text => {
      if (!alive() || taskSignal.aborted || answer === text) return;
      const first = !answer;
      answer = text;
      get('result').hidden = false;
      if (first) { output.textContent = text; tell('正在接收回答…'); }
      else if (frame === null) frame = requestAnimationFrame(() => { frame = null; output.textContent = answer; });
    };
    const onFinish = reason => { finish = reason; };
    get('source').textContent = site.name + (modelId ? ' · ' + modelId : '');
    output.textContent = '';
    get('result').hidden = true;
    tell('任务已提交，等待首段回答…');
    update();
    try {
      let result;
      if (remote) result = await requestOwnModel({provider:'custom', ...openRouterFreeModel, key:apiKey}, [{role:'user', content:prompt}],
          {signal:taskSignal, maxTokens:2048, onText, onFinish, streamCompatible:true});
      else if (browserScript) result = await script.run(site, prompt, onText, taskSignal);
      else result = await desktopReply(site, modelId, prompt, taskSignal, onText, onFinish);
      taskSignal.throwIfAborted();
      onText(result);
      if (alive()) tell(finish === 'length' ? '回答达到输出上限，已保留生成的内容。' : '本次回答已完成。');
    } catch (error) {
      if (alive()) {
        const message = taskSignal.reason?.name === 'TimeoutError' ? '等待回答超时。'
          : controller.signal.aborted ? '本次任务已停止。'
          : error.name === 'TypeError' ? '连接失败，请检查服务状态或网络。' : error.message;
        tell(message + (answer ? '已保留收到的内容。' : ''));
      }
    } finally {
      if (frame !== null) cancelAnimationFrame(frame);
      if (alive()) output.textContent = answer;
      running = null;
      reset();
    }
  }

  select.addEventListener('change', showModelOptions);
  for (const input of [task, key, model]) input.addEventListener('input', reset);
  approval.addEventListener('change', update);
  get('scan').addEventListener('click', () => { get('scan-confirm').hidden = false; reset(); });
  get('scan-cancel').addEventListener('click', () => { get('scan-confirm').hidden = true; reset(); });
  get('scan-allow').addEventListener('click', scan);
  get('script-toggle').addEventListener('click', () => { const setup = get('script-setup'); setup.hidden = !setup.hidden; reset(); });
  get('script-connect').addEventListener('click', connectScript);
  get('run').addEventListener('click', submit);
  get('stop-task').addEventListener('click', () => { running?.abort(); update(); });
  get('copy-answer').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(get('output').textContent); tell('已复制。'); }
    catch { tell('请选中文字后复制。'); }
  });
  const close = () => { lifetime.abort(); if (dialog.open) dialog.close(); };
  get('dismiss').addEventListener('click', close);
  dialog.addEventListener('cancel', close);
  dialog.addEventListener('close', () => { lifetime.abort(); key.value = ''; dialog.remove(); }, {once:true});
  window.addEventListener('nebula:companion-identity', close, {signal});
  window.addEventListener('pagehide', close, {signal});
  document.body.append(dialog);
  dialog.showModal();
  update();
  return dialog;
}
