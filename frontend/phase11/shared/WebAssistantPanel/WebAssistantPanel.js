import { mountAssistantInspector } from '../AssistantPanel/AssistantInspector.js?v=4af1763e8245ea0e';
import { webAiApi } from '../../ai/WebAiApi/WebAiApi.js?v=4af1763e8245ea0e';
import { BusinessApi } from '../BusinessApi/BusinessApi.js?v=4af1763e8245ea0e';
import { defaultOllamaEndpoint, discoverOllamaModels, modelConnection, openModelConnection, requestOwnModel, resetModelConnection, restoreModelMode, setModelConnection } from '../ModelConnection/ModelConnection.js?v=4af1763e8245ea0e';
import { modelConnectionValue,readModelRegistry } from '../ModelConnection/ModelRegistryClient.js?v=4af1763e8245ea0e';
import { xiaoYanAvatar } from '../XiaoYan/XiaoYan.js?v=4af1763e8245ea0e';
import { PersonalAgent } from '../PersonalAgent/PersonalAgent.js?v=4af1763e8245ea0e';
import { openPreferenceSettings } from '../PersonalAgent/PreferenceSettings.js?v=4af1763e8245ea0e';
import { assistantInference } from '../PersonalAgent/AssistantInference.js?v=4af1763e8245ea0e';
import { runAgentTurn } from '../PersonalAgent/AgentTurnDag.js?v=4af1763e8245ea0e';
import { WebAssistantHistory } from './WebAssistantHistory.js?v=4af1763e8245ea0e';
import { delegationTask, openBrowserAiDelegation } from '../BrowserAiDelegation/BrowserAiDelegation.js?v=4af1763e8245ea0e';
import { icon } from '../DesignSystem/Icon.js?v=4af1763e8245ea0e';
import { VoiceInput } from '../VoiceInput/VoiceInput.js?v=4af1763e8245ea0e';
import {readAssistantPolicy,saveAssistantPolicy,policyMenu,renderPolicyButtons,policyMessages,canWrite} from '../AssistantPanel/AssistantPolicy.js?v=4af1763e8245ea0e';

const make = (tag, content, className) => {
  const element = document.createElement(tag);
  if (content) element.textContent = content;
  if (className) element.className = className;
  return element;
};
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), number => number.toString(16).padStart(2, '0')).join('');

export class WebAssistantPanel {
  constructor(host, { close, hasPrivateSpace = false, site = 'origin', historyScope = 'friend' } = {}) {
    this.host = host;
    this.api = new BusinessApi();
    this.models = [];
    this.ollamaModels = [];
    this.ollamaScanned = false;
    this.ollamaNotice = '';
    this.site = site;this.historyScope=historyScope;
    this.policy=readAssistantPolicy();
    host.innerHTML = `
      <header class="assistant-heading">
        <div><strong>小研</strong><small>网页对话</small></div>
        <a class="assistant-mode" href="/agent" hidden>私人空间</a>
        <a data-full-view href="/agent?mode=web">展开对话</a>
        <button type="button" data-close aria-label="关闭小研">${icon('close')}</button>
      </header>
      <p class="assistant-status assistant-notice" role="status">正在读取账号与模型…</p>
      <div class="assistant-threadbar">
        <button type="button" class="assistant-thread-title" data-web-thread-title aria-haspopup="menu">新对话 ${icon('chevron')}</button>
        <select data-web-thread aria-label="小研网页会话" hidden></select>
        <button type="button" data-new hidden>新对话</button>
        <button type="button" data-connection hidden>模型连接</button>
        <button type="button" data-browser-ai hidden>请其他 AI 协助</button>
        <button type="button" data-personalization hidden>个性化记忆</button>
        <div class="assistant-thread-menu" data-web-thread-menu hidden>
          <div data-web-thread-list></div>
          <button type="button" data-web-new>新建对话</button>
        </div>
      </div>
      <details class="web-assistant-notice" open>
        <summary>对话的发送范围</summary>
        <p data-route-summary></p>
        <label><input data-web-consent type="checkbox">我了解发送范围，本站和外部 API 仅用于非保密对话。</label>
      </details>
      <div class="assistant-messages" aria-live="polite"></div>
      <form class="assistant-composer">
        <textarea required maxlength="8000" rows="3" placeholder="和小研聊聊…" aria-label="给小研的消息"></textarea>
        <div class="assistant-composer-toolbar" role="toolbar" aria-label="对话工具条">
          <div class="assistant-toolbar-left">
            <button type="button" class="assistant-toolbar-icon" data-web-add aria-label="添加" aria-haspopup="menu">${icon('plus')}</button>
            <button type="button" class="assistant-toolbar-icon assistant-toolbar-more" data-web-more aria-label="更多设置" aria-haspopup="menu">${icon('more')}</button>
            <button type="button" class="assistant-toolbar-pill" data-web-permission aria-label="对话权限" aria-haspopup="menu">默认权限 ${icon('chevron')}</button>
            <button type="button" class="assistant-toolbar-pill" data-web-persona aria-label="角色" aria-haspopup="menu">小研 ${icon('chevron')}</button>
          </div>
          <div class="assistant-toolbar-right">
            <span class="assistant-state-dot" data-web-state hidden aria-label="生成中"></span>
            <button type="button" class="assistant-toolbar-icon" data-web-skills aria-label="技能" aria-haspopup="menu">${icon('sparkles')}</button>
            <button type="button" class="assistant-toolbar-model" data-web-model aria-label="选择模型" aria-haspopup="menu">${icon('sparkles')}模型 ${icon('chevron')}</button>
            <button type="button" class="assistant-toolbar-icon" data-web-mic aria-label="语音输入">${icon('mic')}</button>
            <button type="submit" class="assistant-send-button" data-web-send aria-label="发送">${icon('send')}</button>
          </div>
        </div>
        <div class="assistant-toolbar-popover" data-web-popover hidden></div>
        <small class="assistant-ai-disclaimer"><span data-provider></span> · 内容由 AI 生成，请核实</small>
      </form>`;
    const heading = host.querySelector('.assistant-heading');
    const threadbar = host.querySelector('.assistant-threadbar');
    heading.querySelector('strong').replaceWith(threadbar.querySelector('[data-web-thread-title]'));
    heading.append(...threadbar.childNodes);
    threadbar.remove();
    host.querySelector('.assistant-composer').prepend(host.querySelector('.web-assistant-notice'));
    heading.prepend(xiaoYanAvatar());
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
    this.modelButton = host.querySelector('[data-web-model]');
    this.popover = host.querySelector('[data-web-popover]');
    this.sendButton = host.querySelector('[data-web-send]');
    const threadMenu = host.querySelector('[data-web-thread-menu]');
    host.querySelector('[data-web-thread-title]').onclick = () => { threadMenu.hidden = !threadMenu.hidden; };
    host.querySelector('[data-web-new]').onclick = () => { threadMenu.hidden = true; host.querySelector('[data-new]').click(); };
    this.modelButton.onclick = () => this.openModelPicker();
    host.querySelector('[data-web-add]').onclick = () => this.openAddMenu();
    host.querySelector('[data-web-more]').onclick = () => this.openMoreMenu();
    host.querySelector('[data-web-skills]').onclick = () => this.openSkillMenu();
    host.querySelector('[data-web-permission]').onclick = () => this.openPermissionMenu();
    host.querySelector('[data-web-persona]').onclick = () => this.openPersonaMenu();
    host.querySelector('[data-web-mic]').hidden = !navigator.mediaDevices?.getUserMedia;
    this.voice=new VoiceInput({button:host.querySelector('[data-web-mic]'),input:this.input,host:this.form,status:this.status,context:()=>this.owner&&!this.disposed?this.owner+':'+(this.history?.selected||'new'):''});
    const clear=make('button','清空我的聊天记录');clear.type='button';threadMenu.append(clear);
    clear.onclick=()=>{const thread=this.history?.current;if(this.controller||!thread||!confirm('清空当前小研会话的本机记录？此操作不能恢复，长期记忆单独保留。'))return;this.history.clearMessages(thread);this.paint();threadMenu.hidden=true;};
    this.consent.onchange = () => {
      if (!this.consent.checked) this.agent?.cancelAnalysis();
      if (this.owner) sessionStorage.setItem(`nebula:web-scope:${this.owner}`, this.consent.checked ? 'yes' : 'no');
      if (this.consent.checked) this.host.querySelector('.web-assistant-notice').open = false;
    };
    this.threads.onchange = () => { this.history?.select(this.threads.value); this.paint(); };
    host.querySelector('[data-new]').onclick = () => { if (!this.controller && this.history) { this.history.create(id()); this.paint(); this.input.focus(); } };
    host.querySelector('[data-connection]').onclick = () => this.connections();
    host.querySelector('[data-browser-ai]').onclick = () => this.delegate(this.input.value);
    host.querySelector('[data-personalization]').onclick = async () => {
      await this.start();
      if (this.agent && !this.preferenceDialog?.open) this.preferenceDialog = openPreferenceSettings(this.agent);
    };
    host.querySelector('[data-personalization]').hidden = !site;
    host.querySelector('[data-stop]')?.addEventListener('click', () => this.stop());
    this.sendButton.onclick = event => { if (this.controller) { event.preventDefault(); this.stop(); } };
    this.form.onsubmit = event => { event.preventDefault(); this.send(); };
    this.input.onkeydown = event => {
      if (event.key === '/' && !this.input.value) { queueMicrotask(() => this.openSkillMenu()); return; }
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); this.form.requestSubmit(); }
    };
    this.input.addEventListener('input', () => {
      this.history?.setDraft(this.input.value);
      this.busy(Boolean(this.controller));
    });
    this.popover.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      this.popover.hidden = true;
      this.activePopoverButton?.focus();
    });
    host.addEventListener('click', event => {
      if (!this.popover.hidden && !this.popover.contains(event.target) && !event.target.closest('.assistant-composer-toolbar')) this.popover.hidden = true;
    });
    this.inspector=mountAssistantInspector(host,{
      models:()=>this.modelEntries().map(model=>({provider:model.provider,label:model.display_name||model.name||String(model.accountId),available:model.available,selected:this.modelSelected(model),model})),
      choose:item=>this.selectModel(item.model),configure:()=>this.connections(),
      memories:async()=>this.agent?(await this.agent.profile()).notes:[],
      removeMemory:memory=>this.agent?.editMemory({type:'remove',text:memory.text}),
      context:()=>`${this.history?.current?.messages.length||0} 条本会话消息；资料须另行选入。当前标签页保存对话。`,
    });
    this.provider();
    this.busy(false);
  }

  showPopover(rows) {
    this.toolPickerLife?.abort();
    this.activePopoverButton = document.activeElement;
    this.popover.replaceChildren(...rows);
    this.popover.hidden = false;
    this.popover.querySelector('button:not(:disabled)')?.focus();
  }

  menuItem(label, action, { disabled = false, reason = '' } = {}) {
    const button = make('button', label);
    button.type = 'button';
    button.disabled = disabled;
    if (reason) button.title = reason;
    button.onclick = () => { this.popover.hidden = true; action?.(); };
    return button;
  }

  openAddMenu() {
    this.showPopover([
      this.menuItem('新建会话', () => this.host.querySelector('[data-new]').click()),
      this.menuItem('请其他 AI 协助', () => this.delegate(this.input.value), { disabled:!this.history, reason:'登录并载入模型后可用' }),
      this.menuItem('技能与工具', () => this.openSkillMenu()),
    ]);
  }

  openMoreMenu() {
    this.showPopover([
      this.menuItem('配置自定义模型', () => this.connections()),
      this.menuItem('个性化记忆', () => this.host.querySelector('[data-personalization]').click()),
      this.menuItem('发送范围全文', () => { this.host.querySelector('.web-assistant-notice').open = true; }),
      this.menuItem('关于小研', () => { this.status.textContent = '小研会在发送前说明当前模型的数据范围；内容由 AI 生成，请核实。'; }),
    ]);
  }

  async openSkillMenu() {
    const host=make('section');this.showPopover([host]);const life=this.toolPickerLife=new AbortController();
    try{
      const {toolPicker,openToolDialog}=await import('../ToolCatalog/ToolPicker.js?v=4af1763e8245ea0e');
      if(life.signal.aborted)return;
      await toolPicker(host,{signal:life.signal,allowWrite:canWrite(this.policy),onChoose:(spec,catalog)=>{
        if(spec.effect!=='read'&&!canWrite(this.policy)){this.status.textContent='当前为只读，请先切换到逐次确认。';return;}
        this.popover.hidden=true;life.abort();if(this.toolDialog?.open)return;
        this.toolDialog=openToolDialog(spec,catalog,{onResult:(task,text)=>{
          const value=[this.input.value,'工具 '+task.server+'/'+task.tool+' 的参考结果：\n'+text].filter(Boolean).join('\n\n');
          if(value.length>this.input.maxLength){this.status.textContent='草稿较长，请精简后再引用。';return;}
          this.input.value=value;this.input.dispatchEvent(new Event('input',{bubbles:true}));this.toolDialog.close();this.input.focus();
        }});
      }});
    }catch(error){if(!life.signal.aborted)host.textContent='暂时无法读取工具目录，请核对登录与客户端连接。';}
  }

  openPermissionMenu() {
    this.openPolicyMenu('permission');
  }

  openPersonaMenu() {
    this.openPolicyMenu('persona');
  }
  openPolicyMenu(kind){
    if(this.controller||!this.owner)return;
    this.showPopover([policyMenu(kind,this.policy,value=>{
      this.policy=saveAssistantPolicy(this.owner,this.historyScope,value);
      this.renderPolicy();this.popover.hidden=true;this.toolDialog?.close();
      this.status.textContent='已保存；从下一条提问开始使用当前角色与操作范围。';
    })]);
  }
  renderPolicy(){
    renderPolicyButtons(this.host,this.policy,{permission:'[data-web-permission]',persona:'[data-web-persona]'});
  }

  modelEntries(){
    const connection=modelConnection(),known=new Set(this.ollamaModels||[]);
    if(connection.provider==='ollama'&&connection.model)known.add(connection.model);
    const entries=[...(this.models||[]).map(model=>({...model,source:'本站',provider:'server'})),
      ...[...known].map(name=>({name,source:'本机',runtime:'Ollama',provider:'ollama'})),
      ...(this.registry?.connections||[]).map(entry=>({name:entry.displayName,source:'我的模型连接',provider:entry.source,entry}))];
    if(connection.provider==='custom'&&connection.model&&!connection.configuredId)entries.push({name:connection.model,provider:'custom'});
    return entries;
  }
  modelSelected(model){
    const connection=modelConnection();return model.entry?connection.configuredId===model.entry.id:connection.provider===model.provider&&
      (model.provider==='server'?String(model.accountId)===this.history?.model:!connection.configuredId&&model.name===connection.model);
  }
  async selectModel(model){
    if(this.controller){this.status.textContent='结束当前回复后再切换模型。';return;}
    if(!this.history||model.available===false)return;
    try{
      let value;
      if(model.entry)value=await modelConnectionValue(this.owner,model.entry);
      else if(model.provider==='custom'){this.connections();return;}
      else{const current=modelConnection();value=model.provider==='server'?{provider:'server',serverModel:String(model.accountId)}:
        {provider:'ollama',endpoint:this.ollamaEndpoint||(current.provider==='ollama'?current.endpoint:defaultOllamaEndpoint),model:model.name};}
      if(this.disposed)return;
      this.history.setConnection(value);if(model.entry)setModelConnection(value);else restoreModelMode(value.provider,value);
      this.resetModelConsent();this.provider();
    }catch(error){this.status.textContent=error.message;}
  }

  openModelPicker() {
    if (this.controller) { this.status.textContent = '结束当前回复后再切换模型。'; return; }
    if (!this.history) { this.start(); return; }
    const connection = modelConnection();
    const detail = make('aside', null, 'assistant-model-detail');
    detail.hidden = true;
    let detailTimer;
    const showDetail = model => {
      const context = Number(model.context_window);
      const contextLabel = Number.isFinite(context) && context > 0 ? `${Math.round(context / 1024)}K` : '未提供';
      detail.replaceChildren(
        make('strong', model.display_name || model.name || String(model.accountId)),
        make('small', `${model.source || '本站模型'} · ${model.runtime || '运行方式未提供'}`),
        make('p', model.description || '模型能力与局限暂无说明，请核实具体回答。'),
        make('span', `上下文窗口：${contextLabel}`),
        make('span', `思考强度：${model.thinking_level || '未提供'}`),
        make('span', `实测速度：${model.measured_tps ? `${model.measured_tps} tok/s` : '未测速'}`),
      );
      detail.hidden = false;
    };
    const available=this.modelEntries();
    const rows = available.map(model => {
      const selected = model.entry ? connection.configuredId === model.entry.id : connection.provider === model.provider &&
        (model.provider === 'server' ? String(model.accountId) === this.history.model : !connection.configuredId&&model.name === connection.model);
      const button = this.menuItem(model.display_name || model.name || String(model.accountId), () => this.selectModel(model), {disabled:model.available === false,reason:'此模型暂不可用'});
      button.className = 'assistant-model-row';
      button.setAttribute('aria-selected', String(selected));
      button.insertAdjacentHTML('afterbegin', icon('sparkles'));
      if (model.available === false) {
        const badge = make('span', '不可用', 'assistant-model-status');
        button.append(badge);
      }
      const context = Number(model.context_window);
      button.append(make('small', selected ? '✓' : Number.isFinite(context) && context > 0 ? `${Math.round(context / 1024)}K` : ''));
      button.onmouseenter = () => { clearTimeout(detailTimer); detailTimer = setTimeout(() => showDetail(model), 600); };
      button.onmouseleave = () => clearTimeout(detailTimer);
      button.onfocus = () => showDetail(model);
      button.ontouchstart = () => { clearTimeout(detailTimer); detailTimer = setTimeout(() => showDetail(model), 600); };
      button.ontouchend = () => clearTimeout(detailTimer);
      return button;
    });
    if (this.ollamaNotice) rows.push(make('p', this.ollamaNotice, 'assistant-popover-empty'));
    const endpoint=make('input');endpoint.type='url';endpoint.setAttribute('aria-label','本机 Ollama 地址');
    endpoint.value=this.ollamaEndpoint||(connection.provider==='ollama'?connection.endpoint:defaultOllamaEndpoint);
    const endpointLabel=make('label','本机 Ollama 地址');endpointLabel.append(endpoint);rows.push(endpointLabel);
    const discover = this.menuItem(this.ollamaScanned ? '刷新本机 Ollama 列表' : '发现本机 Ollama 模型');
    discover.onclick = async () => {
      discover.disabled = true;
      discover.textContent = '正在读取本机 Ollama…';
      try {
        const address=endpoint.value.trim();
        this.ollamaModels = await discoverOllamaModels({endpoint:address,signal:AbortSignal.timeout(3500)});
        this.ollamaEndpoint=address;
        this.ollamaNotice = this.ollamaModels.length ? '' : '本机 Ollama 没有已安装的模型。';
      } catch(error) {
        this.ollamaModels=[];
        this.ollamaNotice = error.name==='TypeError'||error.name==='TimeoutError'?'本机地址没有响应，或浏览器未获准访问。请启动 Ollama，并核对端口、本地网络权限与允许的网页来源后重试。':error.message;
      }
      this.ollamaScanned = true;
      if (!this.disposed && discover.isConnected && !this.popover.hidden) this.openModelPicker();
      else if (discover.isConnected) { discover.disabled = false; discover.textContent = '刷新本机 Ollama 列表'; }
    };
    rows.push(discover);
    const configure = this.menuItem('配置自定义模型', () => this.connections());
    configure.className = 'assistant-model-configure';
    rows.push(configure);
    const list = make('div', null, 'assistant-model-list');
    list.append(...rows);
    this.showPopover([list, detail]);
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
      this.policy=readAssistantPolicy(this.owner,this.historyScope);this.renderPolicy();
      this.history = new WebAssistantHistory(this.owner, this.site ? sessionStorage : null, this.site,this.historyScope);
      if (this.site) this.agent = new PersonalAgent(this.owner, 'web', { site: this.site });
      restoreModelMode(this.history.mode,this.history.ollama);
      let modelError = false;
      const [catalog,registry]=await Promise.allSettled([
        this.api.request(webAiApi.getAiWebModels({}),{signal:AbortSignal.timeout(8000)}),
        readModelRegistry(this.api,AbortSignal.timeout(8000)),
      ]);
      if(this.disposed)return;
      if(catalog.status==='fulfilled'&&Array.isArray(catalog.value))this.models=catalog.value;
      else modelError=true;
      if(registry.status==='fulfilled')this.registry=registry.value;
      let registryNotice='';
      const chosenConnection=this.history.modelOverride ? this.history.configuredId : this.registry?.defaultConnection;
      if(chosenConnection){
        const entry=this.registry?.connections?.find(item=>item.id===chosenConnection);
        try {
          if(!entry)throw new Error('默认模型连接暂不可用，请在模型管理中重新选择。');
          const value=await modelConnectionValue(this.owner,entry);
          if(this.disposed)return;
          setModelConnection(value);
          this.resetModelConsent();
        } catch(error) {
          restoreModelMode('custom');
          registryNotice=error.message;
        }
      } else if(!this.history.modelOverride && this.registry?.defaultAccount && this.registry.defaultAccount!=='0') {
        this.history.model=String(this.registry.defaultAccount);
      }
      if (!this.models.some(model => model.available !== false && String(model.accountId) === this.history.model)) {
        this.history.model = String(this.models.find(model => model.available !== false)?.accountId || '');
      }
      this.input.value = this.history.draft;
      this.busy(false);
      this.history.save();
      const accepted = sessionStorage.getItem(`nebula:web-scope:${this.owner}`) === 'yes';
      this.consent.checked = accepted;
      this.host.querySelector('.web-assistant-notice').open = !accepted;
      this.status.textContent = registryNotice || (modelError ? '本站模型目录暂不可用，可以配置其他连接。' : '对话保留在当前浏览器标签页。');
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
        this.resetModelConsent();
        this.provider();
      },
    });
  }

  resetModelConsent() {
    this.agent?.cancelAnalysis();
    this.consent.checked=false;
    sessionStorage.removeItem(`nebula:web-scope:${this.owner}`);
    this.host.querySelector('.web-assistant-notice').open=true;
  }

  provider() {
    const connection = modelConnection();
    const chosen = this.models.find(model => String(model.accountId) === this.history?.model);
    const name = chosen?.display_short || chosen?.display_name || chosen?.name;
    this.host.querySelector('[data-provider]').textContent = connection.provider === 'server' ? name || '本站模型'
      : `${connection.provider === 'ollama' ? '本机 Ollama' : '自带 API'} · ${connection.model || '待配置'}`;
    const shortName = connection.provider === 'server' ? name : connection.model;
    this.modelButton.innerHTML = icon('sparkles');
    this.modelButton.append(document.createTextNode(shortName ? [...shortName].slice(0,10).join('') + (shortName.length > 10 ? '…' : '') : '模型'));
    this.modelButton.insertAdjacentHTML('beforeend', icon('chevron'));
    this.modelButton.title = shortName || '选择模型';
    this.host.querySelector('[data-route-summary]').textContent = {
      server: '输入和本段上下文将交给本站 Linux AI。',
      ollama: '输入和本段上下文由浏览器发给你这台电脑的 Ollama。',
      custom: '输入、上下文和 API Key 将由浏览器发给你填写的服务商。',
    }[connection.provider];
    this.inspector?.refresh();
  }

  paint() {
    this.threads.replaceChildren(...(this.history?.threads || []).map(thread => new Option(thread.title, thread.id)));
    if (!this.history?.current) this.threads.append(new Option('新对话', ''));
    this.threads.value = this.history?.selected || '';
    const current = this.history?.current;
    this.inspector?.refresh();
    this.host.querySelector('[data-web-thread-title]').replaceChildren(document.createTextNode(current?.title || '新对话'));
    this.host.querySelector('[data-web-thread-title]').insertAdjacentHTML('beforeend', icon('chevron'));
    const threadList = this.host.querySelector('[data-web-thread-list]');
    threadList.replaceChildren(...(this.history?.threads || []).map(thread => this.menuItem(thread.title, () => {
      this.history.select(thread.id);
      this.host.querySelector('[data-web-thread-menu]').hidden = true;
      this.paint();
    })));
    this.list.replaceChildren(...(this.history?.current?.messages || []).map(message => this.bubble(message)));
    this.host.classList.toggle('assistant-chat-empty',!this.history?.current?.messages.length);
    if (!this.list.children.length) {
      const empty = make('div', null, 'assistant-empty');
      for (const [label,prompt] of [
        ['查岗位', '帮我分析一个岗位与我的经历是否匹配'],
        ['复习今天', '帮我安排今天的复习计划'],
        ['跑工具', '告诉我有哪些适合处理当前问题的工具'],
      ]) empty.append(this.menuItem(label, () => { this.input.value = prompt; this.history?.setDraft(prompt); this.busy(false); this.form.requestSubmit(); }));
      this.list.append(empty);
    }
    this.list.scrollTop = this.list.scrollHeight;
  }

  bubble(message) {
    const row = make('article', null, `assistant-bubble ${message.role}`);
    const finish = { length: '达到输出上限', stopped: '已停止', interrupted: '回复中断' }[message.finish];
    const author = message.role === 'user' ? '我' : finish ? '小研 · ' + finish : '小研';
    row.append(make('small', author), make('p', message.content));
    if(message.role==='assistant'&&message.provenance){const route=message.provenance;row.append(make('small',`来源：${{server:'服务器',ollama:'本机 Ollama',custom:'自定义 API'}[route.provider]} · ${route.model||'模型名未提供'}；${route.scope}`,'assistant-answer-provenance'));}
    if(message.sequence){const remove=make('button','删除我的记录','assistant-delete-record');remove.type='button';remove.onclick=()=>{if(this.controller||!confirm('删除本机这条小研对话记录？此操作不能恢复。'))return;const thread=this.history.current;if(thread)this.history.removeMessage(thread,message.sequence);this.paint();};row.append(remove);}
    return row;
  }

  async generateServer(messages, signal, { model = this.history?.model, maxTokens = 1024, onText, onFinish } = {}) {
    return assistantInference({
      start: (data, signal) => this.api.request(webAiApi.postAiWebGenerations({}), { data, signal }),
      poll: (generation, after, signal) => this.api.request(webAiApi.getAiWebGenerationsGeneration({ generation }, `after=${after}`), { signal }),
      stop: (generation, signal) => this.api.request(webAiApi.deleteAiWebGenerationsGeneration({ generation }), { signal }),
    }, messages, { model, maxTokens, signal, onText, onFinish, web: true });
  }

  busy(running) {
    this.threads.disabled = running;
    this.host.querySelectorAll('[data-new],[data-connection],[data-personalization],[data-web-add],[data-web-more],[data-web-permission],[data-web-persona],[data-web-skills],[data-web-model],[data-web-mic]').forEach(button => { button.disabled = running; });
    this.consent.disabled = running;
    this.sendButton.disabled = !running && !this.input.value.trim();
    this.sendButton.dataset.running = String(running);
    this.sendButton.setAttribute('aria-label', running ? '停止' : '发送');
    this.sendButton.innerHTML = icon(running ? 'stop' : 'send');
    this.host.querySelector('[data-web-state]').hidden = !running;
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
    const selectedModel=this.models.find(model=>String(model.accountId)===this.history.model);
    const provenance={provider:connection.provider,model:connection.provider==='server'?(selectedModel?.display_name||selectedModel?.name||this.history.model):connection.model,
      scope:'本会话输入；按你的设置使用本机记忆。未自动读取学习资料。'};
    const thread = this.history.current || this.history.create(id());
    const message = { role: 'user', content };
    const recent = this.history.modelContext(thread);
    this.history.append(thread, message);
    this.input.value = '';
    this.history.setDraft('');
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
          const answer = await predict(policyMessages(messages,this.policy), {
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
      this.history.append(thread, { role: 'assistant', content: result.answer, provenance, ...(lengthLimited ? { finish: 'length' } : {}) });
      this.paint();
      this.status.textContent = (result.compacted ? '旧对话已压缩。' : '') +
        (lengthLimited ? '回答达到输出上限，已保存已生成的部分。' : '回答已保存到当前标签页。');
    } catch (error) {
      const issue = signal.aborted ? signal.reason : error;
      const detail = issue.name === 'AbortError' ? '已停止。' : issue.name === 'TypeError' ? '连接失败，请检查模型地址和浏览器访问限制。' : issue.message;
      if (visibleAnswer) {
        this.history.append(thread, { role: 'assistant', content: visibleAnswer, provenance,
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
    this.inspector?.dispose();
    this.voice?.dispose();
    this.disposed = true; this.toolPickerLife?.abort();this.toolDialog?.close();this.stop(); this.agent?.dispose();
    this.browserAiDialog?.close();
    this.connectionDialog?.close(); this.preferenceDialog?.close(); resetModelConnection();
  }
}
