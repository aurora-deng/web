import { WebAssistantPanel } from '../WebAssistantPanel/WebAssistantPanel.js?v=a57629ead48a5ad2';
import { LocalAssistantApi } from '../LocalAssistantApi/LocalAssistantApi.js?v=a57629ead48a5ad2';
import { openSpeechSettings } from '../SpeechSettings/SpeechSettings.js?v=a57629ead48a5ad2';
import { PersonalAgent } from '../PersonalAgent/PersonalAgent.js?v=a57629ead48a5ad2';
import { openPreferenceSettings } from '../PersonalAgent/PreferenceSettings.js?v=a57629ead48a5ad2';
import { mountAssistantInspector } from './AssistantInspector.js?v=a57629ead48a5ad2';
import { assistantInference, pollAssistantTask } from '../PersonalAgent/AssistantInference.js?v=a57629ead48a5ad2';
import { conversationStore, preferenceSite } from '../PersonalAgent/PreferenceStore.js?v=a57629ead48a5ad2';
import { runAgentTurn } from '../PersonalAgent/AgentTurnDag.js?v=a57629ead48a5ad2';
import { utf8Bytes, completedTurns } from '../PersonalAgent/ContextWindow.js?v=a57629ead48a5ad2';
import { xiaoYanAvatar } from '../XiaoYan/XiaoYan.js?v=a57629ead48a5ad2';
import { delegationTask, openBrowserAiDelegation } from '../BrowserAiDelegation/BrowserAiDelegation.js?v=a57629ead48a5ad2';
import { icon } from '../DesignSystem/Icon.js?v=a57629ead48a5ad2';
import { VoiceInput } from '../VoiceInput/VoiceInput.js?v=a57629ead48a5ad2';
import {readAssistantPolicy,saveAssistantPolicy,policyMenu,renderPolicyButtons,policyGuidance,canWrite} from './AssistantPolicy.js?v=a57629ead48a5ad2';
const node=(tag,text='',className='')=>{const e=document.createElement(tag);e.textContent=text;if(className)e.className=className;return e;};
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),n=>n.toString(16).padStart(2,'0')).join('');
/** 小研的两个入口共享本机对话目录，已有的两类会话各自保留。 */
export class AssistantPanel {
  constructor(host,{surface='sidebar',close}={}){
    this.host=host;this.surface=surface;this.close=close;this.api=new LocalAssistantApi();this.thread='';this.generation='';this.polling=false;this.disposed=false;this.shortcut='Alt+j';
    this.policy=readAssistantPolicy();
    if(!document.getElementById('nebula-assistant-style')){const css=document.createElement('link');css.id='nebula-assistant-style';css.rel='stylesheet';css.href='/phase11/shared/AssistantPanel/AssistantPanel.css?v=a57629ead48a5ad2';document.head.append(css);}
    host.classList.add('private-assistant');
    host.innerHTML=`
      <header class="assistant-heading">
        <div><strong>小研</strong><small>AI · 网页对话</small></div>
        <a class="assistant-mode" href="/agent?mode=web">网页对话</a>
        <a data-full-view href="/agent">展开对话</a>
        <button type="button" data-close aria-label="关闭小研">${icon('close')}</button>
      </header>
      <p class="assistant-status assistant-notice" role="status">正在连接本机私人空间…</p>
      <nav class="assistant-tabs" aria-label="小研私人空间">
        <button data-tab="chat">对话</button><button data-tab="documents">资料</button>
        <button data-tab="memories">记忆</button><button data-tab="settings">设置</button>
      </nav>
      <section data-area="chat">
        <div class="assistant-threadbar">
          <button class="assistant-thread-title" data-thread-title type="button" aria-haspopup="menu">新对话 ${icon('chevron')}</button>
          <select data-thread-select aria-label="私人会话" hidden></select>
          <button data-new type="button" hidden>新对话</button><button data-delete-thread type="button" hidden>删除</button>
          <button data-model-settings type="button" hidden>模型连接</button>
          <button data-browser-ai type="button" hidden title="协作任务和进度留在小研">请其他 AI 协助</button>
          <button data-personalization type="button" hidden>个性化记忆</button>
          <div class="assistant-thread-menu" data-thread-menu hidden>
            <div data-thread-list></div>
            <button type="button" data-thread-new>新建对话</button>
            <button type="button" data-thread-settings>模型连接</button>
            <button type="button" data-thread-documents>我的资料</button>
            <button type="button" data-thread-memories>个性化记忆</button>
            <button type="button" data-thread-tools>行动与回执</button>
            <button type="button" data-thread-delete>删除当前对话</button>
          </div>
        </div>
        <div class="assistant-messages" aria-live="polite"></div>
        <div class="assistant-citations"></div>
        <form class="assistant-composer">
          <div class="assistant-mounted-skills" data-mounted-skills aria-label="已挂载技能"></div>
          <textarea required maxlength="8000" rows="3" placeholder="想聊点什么？引用资料会先在本机检索" aria-label="给小研的私人消息"></textarea>
          <div class="assistant-composer-toolbar" role="toolbar" aria-label="对话工具条">
            <div class="assistant-toolbar-left">
              <button type="button" class="assistant-toolbar-icon" data-add aria-label="添加" aria-haspopup="menu">${icon('plus')}</button>
              <button type="button" class="assistant-toolbar-icon assistant-toolbar-more" data-more aria-label="更多设置" aria-haspopup="menu">${icon('more')}</button>
              <button type="button" class="assistant-toolbar-pill" data-permission aria-haspopup="menu">${icon('check')} 默认权限 ${icon('chevron')}</button>
              <button type="button" class="assistant-toolbar-pill" data-persona aria-haspopup="menu">小研 ${icon('chevron')}</button>
            </div>
            <div class="assistant-toolbar-right">
              <span class="assistant-state-dot" data-state-dot hidden aria-label="状态"></span>
              <button type="button" class="assistant-toolbar-icon" data-skills aria-label="技能" aria-haspopup="menu">${icon('sparkles')}</button>
              <button type="button" class="assistant-toolbar-model" data-model-picker aria-label="选择模型" aria-haspopup="menu">模型 ${icon('chevron')}</button>
              <button type="button" class="assistant-toolbar-icon" data-mic aria-label="语音输入">${icon('mic')}</button>
              <button type="submit" class="assistant-send-button" data-stop data-send aria-label="发送">${icon('send')}</button>
            </div>
          </div>
          <div class="assistant-toolbar-popover" data-toolbar-popover hidden></div>
          <small class="assistant-ai-disclaimer">Enter 发送 · Shift+Enter 换行 · 内容由 AI 生成，请核实</small>
        </form>
      </section>
      <section data-area="documents" hidden>
        <h3>只留在这台电脑的资料</h3><p>支持 TXT、Markdown、文本 PDF、DOCX。检索使用中文词法索引。</p>
        <label class="assistant-consent"><input data-consent type="checkbox">允许将检索命中的必要片段发送到我的 Linux AI 后端</label>
        <input type="file" data-import accept=".txt,.md,.pdf,.docx" aria-label="导入私人资料"><div data-documents></div>
      </section>
      <section data-area="memories" hidden>
        <h3>你决定小研记住什么</h3><p>小研的对话页和侧栏共用这些本机记忆。</p>
        <form data-memory-form><textarea required maxlength="2000" rows="3" placeholder="例如：我正在学习 C++ 网络服务器" aria-label="新增长期记忆"></textarea><button type="submit">确认并记住</button></form>
        <div data-memories></div>
      </section>
      <section data-area="settings" hidden>
        <h3>小研的私人模型</h3><label>Linux AI 账号 ID<input data-ai inputmode="numeric" pattern="[0-9]+" placeholder="填写已绑定 ONNX 的 AI 账号"></label>
        <p>私人推理发往自己的 Linux ONNX 后端，对话保存在 Windows。本站模型、本机 Ollama 和自带 API 可在「网页对话」中切换。</p>
        <label>侧栏快捷键<input data-shortcut value="Alt+j" maxlength="32"></label><button data-save-settings type="button">保存设置</button>
      </section>`;
    const heading=host.querySelector('.assistant-heading');
    const threadbar=host.querySelector('.assistant-threadbar');
    heading.querySelector('strong').replaceWith(threadbar.querySelector('[data-thread-title]'));
    heading.append(...threadbar.childNodes);
    threadbar.remove();
    heading.prepend(xiaoYanAvatar());
    host.querySelector('[data-full-view]').hidden = !close;
    this.status=host.querySelector('.assistant-status');this.list=host.querySelector('.assistant-messages');this.select=host.querySelector('[data-thread-select]');this.input=host.querySelector('.assistant-composer textarea');
    this.sendButton=host.querySelector('[data-send]');
    this.stateDot=host.querySelector('[data-state-dot]');
    this.toolbarPopover=host.querySelector('[data-toolbar-popover]');
    this.mountComposerControls();
    const migration=node('details','','assistant-migration');migration.innerHTML='<summary>迁移旧服务器的私人资料与AI历史</summary><p>先复制并校验。原文件/训练数据/备份不在这项文字迁移的清除范围内，含附件的分页会保留原副本。</p><button data-migration-list type="button">读取本人可迁移项目</button><select data-migration-resource aria-label="迁移来源"></select><button data-migration-copy type="button" disabled>复制并核验下一页</button><p data-migration-progress></p><div data-migration-pages></div>';
    host.querySelector('[data-area=settings]').append(migration);this.migrationCursor=new Map();
    const speechButton=node('button','音色、云语音与试听');speechButton.type='button';speechButton.onclick=()=>openSpeechSettings(this.api).catch(e=>this.error(e));host.querySelector('[data-area=settings]').prepend(speechButton);
    migration.querySelector('[data-migration-list]').onclick=()=>this.loadMigration().catch(e=>this.error(e));
    migration.querySelector('[data-migration-resource]').onchange=()=>{migration.querySelector('[data-migration-copy]').disabled=false;};
    migration.querySelector('[data-migration-copy]').onclick=async()=>{const button=migration.querySelector('[data-migration-copy]');button.disabled=true;try{const key=migration.querySelector('[data-migration-resource]').value;if(!key)throw new Error('先选择迁移来源');const[kind,resourceId]=key.split(':');const cursor=this.migrationCursor.get(key)||{after:'0',upper:'0'};const result=await this.api.request('/migration/import',{method:'POST',data:{kind,resourceId,...cursor}});this.migrationCursor.set(key,{after:result.through,upper:result.upper});migration.querySelector('[data-migration-progress]').textContent=`已复制并核验至 ${result.through} / ${result.upper}，服务器副本仍保留。`;button.disabled=BigInt(result.through)>=BigInt(result.upper);await this.loadMigrationPages();}catch(e){button.disabled=false;this.error(e);}};
    const toolsTab=node('button','行动');toolsTab.dataset.tab='tools';host.querySelector('.assistant-tabs').append(toolsTab);
    const tools=node('section');tools.dataset.area='tools';tools.hidden=true;
    tools.innerHTML='<h3>先起草，再由你确认</h3><p>模型只能建议行动。确认卡固定目标与内容，重复确认沿用同一操作编号。</p><div class="assistant-query-tools"><button data-query="query_my_profile">查看本人资料</button><button data-query="query_visible_conversations">查看可访问会话</button><button data-open-page>打开个人主页</button></div><pre data-query-result></pre><form data-action-draft><label>行动类型<select name="tool"><option value="send_message">发送消息</option><option value="publish_activity">发布个人动态</option><option value="update_profile">更新本人资料</option></select></label><label data-target-label>会话 ID<input name="target" inputmode="numeric"></label><label data-name-label hidden>显示名称<input name="displayName" maxlength="64"></label><label>内容<textarea name="body" rows="4" maxlength="2000" required></textarea></label><p>动态草稿默认仅好友可见，不自动发布到神树。要公开发布，可打开统一发布器选择范围。</p><button type="submit">创建确认卡</button></form><div data-action-cards></div>';
    host.append(tools);
    for(const area of host.querySelectorAll('[data-area]:not([data-area=chat])')){
      const back=node('button','返回对话','assistant-back-to-chat');
      back.type='button';
      back.onclick=()=>this.tab('chat');
      area.prepend(back);
    }
    tools.querySelectorAll('[data-query]').forEach(button=>button.onclick=async()=>{try{const result=await this.api.request('/tools/query',{method:'POST',data:{tool:button.dataset.query}});tools.querySelector('[data-query-result]').textContent=JSON.stringify(result,null,2);}catch(e){this.error(e);}});
    tools.querySelector('[data-open-page]').onclick=()=>this.api.request('/tools/query',{method:'POST',data:{tool:'open_page',page:'/phase11/profile/'}}).then(result=>location.assign(result.path)).catch(e=>this.error(e));
    const actionForm=tools.querySelector('[data-action-draft]');actionForm.elements.tool.onchange=()=>{tools.querySelector('[data-target-label]').hidden=actionForm.elements.tool.value!=='send_message';tools.querySelector('[data-name-label]').hidden=actionForm.elements.tool.value!=='update_profile';};
    actionForm.onsubmit=async event=>{event.preventDefault();try{this.requireWrite();const tool=actionForm.elements.tool.value,body=actionForm.elements.body.value;
      const args=tool==='send_message'?{conversationId:actionForm.elements.target.value,text:body}:tool==='update_profile'?{displayName:actionForm.elements.displayName.value,biography:body}:{body,categoryId:'0',destination:'profile',visibility:'friends',confirmPublic:'false'};
      await this.api.request('/tools/proposals',{method:'POST',data:{tool,arguments:args}});await this.loadActions();}catch(e){this.error(e);}};
    host.querySelector('[data-close]').onclick=()=>close?.();if(!close)host.querySelector('[data-close]').hidden=true;
    host.querySelectorAll('[data-tab]').forEach(button=>button.onclick=()=>this.tab(button.dataset.tab));this.tab('chat');
    const threadTitle=host.querySelector('[data-thread-title]');
    const threadMenu=host.querySelector('[data-thread-menu]');
    threadTitle.onclick=()=>{threadMenu.hidden=!threadMenu.hidden;};
    host.querySelector('[data-thread-new]').onclick=()=>{threadMenu.hidden=true;this.newThread().catch(e=>this.error(e));};
    host.querySelector('[data-thread-settings]').onclick=()=>{threadMenu.hidden=true;this.tab('settings');};
    host.querySelector('[data-thread-documents]').onclick=()=>{threadMenu.hidden=true;this.tab('documents');};
    host.querySelector('[data-thread-memories]').onclick=()=>{threadMenu.hidden=true;this.tab('memories');};
    host.querySelector('[data-thread-tools]').onclick=()=>{threadMenu.hidden=true;this.tab('tools');};
    const mcpButton=node('button','MCP 工具','ds-button');
    mcpButton.type='button';
    mcpButton.onclick=()=>this.openMcp();
    host.querySelector('[data-area=tools]').prepend(mcpButton);

    host.querySelector('[data-thread-delete]').onclick=()=>{threadMenu.hidden=true;host.querySelector('[data-delete-thread]').click();};
    const clearHistory=node('button','清空我的聊天记录');clearHistory.type='button';threadMenu.append(clearHistory);
    clearHistory.onclick=async()=>{if(this.sending||this.generation||!this.thread||!confirm('清空本机当前小研会话的全部消息？此操作不能恢复，长期记忆单独保留。'))return;try{await this.api.request('/threads/'+this.thread+'/messages',{method:'DELETE'});if(this.agent)await conversationStore.remove(this.agent.scope,this.thread);threadMenu.hidden=true;await this.loadThreads();}catch(e){this.error(e);}};
    this.select.onchange=()=>{this.thread=this.select.value;this.rememberThread();const option=this.select.selectedOptions?.[0];const title=this.host.querySelector('[data-thread-title]');if(title)title.textContent=(option?.textContent||'新对话')+'⌄';this.loadMessages().catch(e=>this.error(e));};
    host.querySelector('[data-model-settings]').onclick=()=>this.tab('settings');
    host.querySelector('[data-browser-ai]').onclick=()=>this.delegate(this.input.value);
    host.querySelector('[data-new]').onclick=()=>this.newThread().catch(e=>this.error(e));
    host.querySelector('[data-delete-thread]').onclick=async()=>{
      const thread=this.thread;
      if(this.sending||!thread||!confirm('删除本机这个助手会话及其历史？'))return;
      try{
        await this.api.request('/threads/'+thread,{method:'DELETE'});
        if(this.agent)await conversationStore.remove(this.agent.scope,thread).catch(()=>{});
        this.thread='';await this.loadThreads();
      }catch(e){this.error(e);}
    };
    host.querySelector('.assistant-composer').onsubmit=event=>{event.preventDefault();this.send().catch(e=>this.error(e));};
    this.input.addEventListener('input',()=>this.updateComposerState());
    this.input.onkeydown=event=>{
      if(event.key==='/'&&!this.input.value){setTimeout(()=>this.openSkillPopover(),0);return;}
      if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();host.querySelector('.assistant-composer').requestSubmit();}
    };
    host.querySelector('[data-stop]').onclick=event=>{
      if(this.generation||this.preparing){event.preventDefault();this.stop().catch(e=>this.error(e));}
    };
    host.querySelector('[data-import]').onchange=event=>this.importFile(event.target.files[0]).catch(e=>this.error(e));
    host.querySelector('[data-memory-form]').onsubmit=async event=>{event.preventDefault();const input=event.currentTarget.querySelector('textarea');try{await this.api.request('/memories',{method:'POST',data:{text:input.value,confirmed:true}});input.value='';await this.loadMemories();}catch(e){this.error(e);}};
    host.querySelector('[data-save-settings]').onclick=async()=>{try{const shortcut=host.querySelector('[data-shortcut]').value;if(!/^(Alt|Ctrl)\+[a-z0-9]$/i.test(shortcut))throw new Error('快捷键格式为 Alt+j 或 Ctrl+字母');await this.api.request('/settings',{method:'PATCH',data:{aiUserId:host.querySelector('[data-ai]').value,shortcut}});this.shortcut=shortcut;this.status.textContent='设置已保存到本机';window.dispatchEvent(new CustomEvent('nebula:assistant-shortcut',{detail:shortcut}));}catch(e){this.error(e);}};
  }
  openToolbarPopover(html, setup) {
    this.toolPickerLife?.abort();
    this.toolbarPopover.innerHTML = html;
    this.toolbarPopover.hidden = false;
    setup?.(this.toolbarPopover);
  }
  closeToolbarPopover() { this.toolPickerLife?.abort();if (this.toolbarPopover) this.toolbarPopover.hidden = true; }
  mountComposerControls() {
    const host=this.host;
    const add=host.querySelector('[data-add]');
    const more=host.querySelector('[data-more]');
    const permission=host.querySelector('[data-permission]');
    const persona=host.querySelector('[data-persona]');
    const skills=host.querySelector('[data-skills]');
    const model=host.querySelector('[data-model-picker]');
    const mic=host.querySelector('[data-mic]');
    this.selectedSkills=new Map();
    add.onclick=()=>this.openToolbarPopover('<button type="button" data-pop-action="file">上传文件</button><button type="button" data-pop-action="reference">引用当前资料</button><button type="button" data-pop-action="skill">技能</button><button type="button" data-pop-action="new">新建会话</button><button type="button" data-pop-action="mcp">MCP 工具</button>', pop=>{
      pop.querySelector('[data-pop-action=file]').onclick=()=>{this.closeToolbarPopover();this.host.querySelector('[data-import]')?.click();};
      pop.querySelector('[data-pop-action=reference]').onclick=()=>{this.closeToolbarPopover();this.input.focus();this.status.textContent='请在问题中说明要引用的资料';};
      pop.querySelector('[data-pop-action=skill]').onclick=()=>this.openSkillPopover();
      pop.querySelector('[data-pop-action=mcp]').textContent='工具目录';
      pop.querySelector('[data-pop-action=mcp]').onclick=()=>this.openToolPopover();
      pop.querySelector('[data-pop-action=new]').onclick=()=>{this.closeToolbarPopover();this.newThread().catch(e=>this.error(e));};
    });
    more.onclick=()=>this.openToolbarPopover('<button type="button" data-more-action="models">配置模型</button><button type="button" data-more-action="memory">个性化记忆</button><button type="button" data-more-action="scope">发送范围全文</button><button type="button" data-more-action="about">关于</button>',pop=>{
      pop.querySelector('[data-more-action=models]').onclick=()=>{this.closeToolbarPopover();this.tab('settings');};
      pop.querySelector('[data-more-action=memory]').onclick=()=>{this.closeToolbarPopover();this.tab('memories');};
      pop.querySelector('[data-more-action=scope]').onclick=()=>{this.closeToolbarPopover();this.tab('documents');this.host.querySelector('[data-consent]')?.focus();};
      pop.querySelector('[data-more-action=about]').onclick=()=>{this.closeToolbarPopover();this.status.textContent='小研的回答由 AI 生成，请核实。';};
    });
    permission.onclick=()=>this.openPolicyMenu('permission');
    persona.onclick=()=>this.openPolicyMenu('persona');
    skills.onclick=()=>this.openSkillPopover();
    model.onclick=()=>this.openModelPopover();
    if(!navigator.mediaDevices?.getUserMedia) mic.hidden=true;
    this.voice=new VoiceInput({button:mic,input:this.input,host:host.querySelector('.assistant-composer'),status:this.status,context:()=>this.disposed?'':this.api.account+':'+this.thread,api:this.api});
    document.addEventListener('click',event=>{if(!this.toolbarPopover.contains(event.target)&&!event.target.closest('[data-add],[data-more],[data-permission],[data-persona],[data-skills],[data-model-picker]'))this.closeToolbarPopover();});
    this.toolbarPopover.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();this.closeToolbarPopover();document.activeElement?.blur();add.focus();}});
    this.updateComposerState();
  }
  openPolicyMenu(kind){
    if(this.generation||this.sending||this.preparing||!this.api.account)return;
    this.openToolbarPopover('');this.toolbarPopover.append(policyMenu(kind,this.policy,value=>{
      this.policy=saveAssistantPolicy(this.api.account,this.surface==='study'?'study':'friend',value);
      this.renderPolicy();this.closeToolbarPopover();this.toolDialog?.close();
      this.status.textContent='已保存；从下一条提问开始使用当前角色与操作范围。';
      this.loadActions().catch(error=>this.error(error));
    }));
  }
  renderPolicy(){
    renderPolicyButtons(this.host,this.policy,{permission:'[data-permission]',persona:'[data-persona]'});
    const form=this.host.querySelector('[data-action-draft]');
    if(form)for(const button of form.querySelectorAll('button[type=submit]'))button.disabled=!canWrite(this.policy);
  }
  requireWrite(){if(!canWrite(this.policy))throw new Error('当前为只读，请先切换到逐次确认；实际执行仍须核对确认卡。');}
  async openMcp() {
    if(this.disposed || this.mcpDialog?.open) return;
    const dialog=this.mcpDialog=node('dialog',undefined,'ds-dialog mcp-assistant-dialog');
    const header=node('header');
    const close=node('button','关闭','ds-button');
    const reload=node('button','刷新','ds-button');
    close.type=reload.type='button';
    close.onclick=()=>dialog.close();
    const host=node('div','正在读取 MCP 工具…');
    header.append(node('h2','MCP 工具'),reload,close);
    dialog.append(header,host);
    const life=new AbortController();
    dialog.addEventListener('close',()=>{life.abort();dialog.remove();},{once:true});
    document.body.append(dialog);
    dialog.showModal();
    try {
      const {mountMcpWorkspace}=await import('../../settings/McpWorkspace/McpWorkspace.js?v=a57629ead48a5ad2');
      await mountMcpWorkspace(host,reload,{signal:life.signal,onResult:(task,text)=>{
        const attachment='以下是 MCP 工具 '+task.server+'/'+task.tool+' 返回的参考资料。请根据我的问题解读其中的数据。\n'+text;
        const draft=this.input.value;
        const value=(draft?draft+'\n\n':'')+attachment;
        if(utf8Bytes(value)>8192) {
          this.status.textContent='草稿较长，请精简输入后再引用 MCP 结果。';
          return;
        }
        this.input.value=value;
        this.input.dispatchEvent(new Event('input',{bubbles:true}));
        dialog.close();
        this.input.focus();
      }});
    } catch(error) {
      if(!life.signal.aborted)host.textContent=error.message;
    }
  }

  async openSkillPopover() {
    this.openToolbarPopover('<p class="assistant-popover-loading">正在读取技能目录…</p>');
    const life=this.toolPickerLife=new AbortController();
    try {
      const result=await this.api.request('/skills',{signal:life.signal});
      if(life.signal.aborted)return;
      const items=Array.isArray(result)?result:(result?.items||result?.skills||[]);this.inspectorSkills=items;this.inspector?.refresh();
      this.toolbarPopover.replaceChildren(...items.map(item=>{
        const available=item.installed&&item.authorized&&item.enabled;
        const label=item.name||item.displayName||item.id;
        const button=node('button',label+' · '+(!item.installed?'未安装':!item.authorized?'待授权':!item.enabled?'未启用':'可挂载'));
        button.type='button';
        button.disabled=!available;
        button.onclick=()=>{this.selectedSkills.set(String(item.id||item.skillId),label);this.renderMountedSkills();this.updateComposerState();this.closeToolbarPopover();};
        return button;
      }));
      const tools=node('section');this.toolbarPopover.append(node('strong','工具目录'),tools);
      await this.mountToolChoices(tools,life);
      this.toolbarPopover.hidden=false;
    } catch(error) { if(!life.signal.aborted)this.openToolPopover(); }
  }
  async openToolPopover(){
    this.openToolbarPopover('');const life=this.toolPickerLife=new AbortController();
    await this.mountToolChoices(this.toolbarPopover,life);
  }
  async mountToolChoices(host,life){
    try{
      const {toolPicker,openToolDialog}=await import('../ToolCatalog/ToolPicker.js?v=a57629ead48a5ad2');
      if(life.signal.aborted)return;
      await toolPicker(host,{signal:life.signal,allowWrite:canWrite(this.policy),onChoose:(spec,catalog)=>{
        if(spec.effect!=='read')this.requireWrite();
        this.closeToolbarPopover();if(this.toolDialog?.open)return;
        this.toolDialog=openToolDialog(spec,catalog,{onResult:(task,text)=>{
          const value=[this.input.value,'工具 '+task.server+'/'+task.tool+' 的参考结果：\n'+text].filter(Boolean).join('\n\n');
          if(utf8Bytes(value)>8192){this.status.textContent='草稿较长，请精简后再引用工具结果。';return;}
          this.input.value=value;this.input.dispatchEvent(new Event('input',{bubbles:true}));this.toolDialog.close();this.input.focus();
        }});
      }});
    }catch(error){if(!life.signal.aborted)host.textContent='暂时无法读取工具目录，请稍后重试。';}
  }
  renderMountedSkills() {
    const target=this.host.querySelector('[data-mounted-skills]');
    target.replaceChildren(...[...this.selectedSkills.entries()].map(([id,label])=>{const chip=document.createElement('button');chip.type='button';chip.className='assistant-skill-chip';chip.textContent=label+' ×';chip.onclick=()=>{this.selectedSkills.delete(id);this.renderMountedSkills();this.updateComposerState();};return chip;}));
  }
  openModelPopover() {
    const choice=this.host.querySelector('[data-model-choice]');
    const options=choice?[...choice.options].filter(option=>option.value):[];
    if(!options.length){this.openToolbarPopover('<p class="assistant-popover-empty">当前没有可用模型，请先在“模型连接”中配置。</p>');return;}
    this.toolbarPopover.replaceChildren(...options.map(option=>{
      const button=node('button',option.textContent);
      button.type='button';
      button.className='assistant-model-row';
      button.setAttribute('aria-selected',String(option.value===choice.value));
      button.append(node('small',option.value===choice.value?'✓':''));
      button.onclick=()=>{choice.value=option.value;choice.dispatchEvent(new Event('change'));this.updateModelButton();this.closeToolbarPopover();};
      return button;
    }));
    this.toolbarPopover.hidden=false;
  }
  updateModelButton() {
    const choice=this.host.querySelector('[data-model-choice]');
    const model=this.host.querySelector('[data-model-picker]');
    if(!choice||!model)return;
    const selected=choice.selectedOptions?.[0];
    model.replaceChildren(document.createTextNode(selected?.textContent?.split(' · ')[0]||'模型'));
    model.insertAdjacentHTML('beforeend',icon('chevron'));
  }
  updateComposerState() {
    if(!this.sendButton)return;
    const running=Boolean(this.generation||this.preparing||this.sending);
    this.sendButton.innerHTML=icon(running?'stop':'send');
    this.sendButton.setAttribute('aria-label',running?'停止':this.selectedSkills?.size?'运行已挂载技能':'发送');
    this.sendButton.dataset.running=String(running);
    this.sendButton.disabled=!running&&!this.input.value.trim();
    this.stateDot.hidden=!running;
  }
  error(error){this.status.textContent=error.message;this.status.classList.add('error');if(error.status===409||error.status===401){this.polling=false;this.generation='';}this.updateComposerState();}
  start(){
    if(this.web)return this.web.start();
    if(this.ready||this.disposed)return Promise.resolve();
    this.loading??=this.initialize().finally(()=>{this.loading=null;});
    return this.loading;
  }
  async initialize(){try{
      const publicMode=new URL(location.href).searchParams.get('mode')==='web';
      const result=await this.api.start().catch(error=>{
        if(publicMode)return {available:false};
        throw error;
      });
      if(this.disposed)return;
      const site=preferenceSite(this.api.session);
      if(publicMode||!result.available||(this.surface==='study'&&!result.surfaces?.includes('study'))){this.web=new WebAssistantPanel(this.host,{close:this.close,hasPrivateSpace:result.available,site,historyScope:this.surface==='study'?'study':'friend'});return this.web.start();}
      this.host.querySelectorAll('input,textarea,select,button').forEach(e=>e.disabled=false);this.host.querySelector('[data-stop]').disabled=true;
      this.policy=readAssistantPolicy(this.api.account,this.surface==='study'?'study':'friend');this.renderPolicy();
      if(result.preferenceInference&&site){
        this.agent=new PersonalAgent(this.api.account,'private',{site});
        this.contextCompaction=Boolean(result.contextCompaction);
        const button=this.host.querySelector('[data-personalization]');
        button.hidden=false;
        button.onclick=()=>{if(!this.preferenceDialog?.open)this.preferenceDialog=openPreferenceSettings(this.agent,{local:true});};
      }
      const settings=await this.api.request('/settings');
      if(this.disposed)return;
      this.status.classList.remove('error');this.status.textContent='已连接 Windows 私人空间';this.host.querySelector('[data-ai]').value=settings.aiUserId||'';this.shortcut=settings.shortcut||'Alt+j';this.host.querySelector('[data-shortcut]').value=this.shortcut;
      try{const models=await this.api.request('/models');this.models=models;if(this.disposed)return;let choice=this.host.querySelector('[data-model-choice]');if(!choice){choice=document.createElement('select');choice.dataset.modelChoice='';choice.setAttribute('aria-label','选择已配置的私人AI');this.host.querySelector('[data-ai]').after(choice);}choice.replaceChildren(node('option','选择已配置的私人 AI'));choice.firstChild.value='';for(const model of models){const option=node('option',`${model.name} · ${model.runtime}（已配置）`);option.value=model.accountId;choice.append(option);}choice.onchange=()=>{if(choice.value)this.host.querySelector('[data-ai]').value=choice.value;this.updateModelButton();};if(!settings.aiUserId&&models.length)this.host.querySelector('[data-ai]').value=models[0].accountId;choice.value=this.host.querySelector('[data-ai]').value;choice.hidden=true;this.updateModelButton();}catch{/* 旧服务器无模型目录时可填写账号。 */}
      this.inspector=mountAssistantInspector(this.host,{
        models:()=>(this.models||[]).map(model=>({provider:'server',label:model.name||String(model.accountId),available:model.available,selected:String(model.accountId)===this.host.querySelector('[data-ai]').value,model})),
        choose:item=>{if(this.generation||this.sending)throw new Error('结束当前回复后再切换模型。');this.host.querySelector('[data-ai]').value=String(item.model.accountId);this.updateModelButton();},
        configure:()=>{const link=node('a','打开网页模型设置');link.href='/agent?mode=web';link.target='_blank';link.rel='noopener';this.status.replaceChildren(document.createTextNode('本机私人空间保持当前会话。'),link);},
        skills:async()=>{if(!this.inspectorSkills){const result=await this.api.request('/skills');this.inspectorSkills=Array.isArray(result)?result:result.items||result.skills||[];}return this.inspectorSkills.map(skill=>({...skill,selected:this.selectedSkills.has(String(skill.id||skill.skillId))}));},
        chooseSkill:(skill,selected)=>{const id=String(skill.id||skill.skillId);if(selected)this.selectedSkills.set(id,skill.name||skill.displayName||id);else this.selectedSkills.delete(id);this.renderMountedSkills();this.updateComposerState();},
        memories:async()=>(await this.api.request('/memories')).map(memory=>({...memory,confirmed:true})),removeMemory:memory=>this.api.request('/memories/'+memory.id,{method:'DELETE'}),
        context:()=>`${this.thread?'当前私人会话':'尚未选择私人会话'}；仅检索已授权的本机资料。实际命中片段显示在回答来源中。`,
      });
      this.inspector.refresh();
      await this.loadThreads();
      this.ready=!this.disposed;
    }catch(e){if(!this.disposed)this.error(e);}}
  tab(name){this.host.querySelectorAll('[data-area]').forEach(e=>e.hidden=e.dataset.area!==name);this.host.querySelectorAll('[data-tab]').forEach(e=>e.classList.toggle('active',e.dataset.tab===name));if(name==='documents')this.loadDocuments().catch(e=>this.error(e));if(name==='memories')this.loadMemories().catch(e=>this.error(e));if(name==='tools')this.loadActions().catch(e=>this.error(e));}
  async loadActions(){if(!this.api.account)return;const items=await this.api.request('/tools/proposals'),host=this.host.querySelector('[data-action-cards]');host.replaceChildren();for(const item of items){const card=node('article','','assistant-item');card.append(node('strong',({send_message:'发送消息',publish_activity:'发布好友可见动态',update_profile:'修改本人资料'})[item.tool]||item.tool),node('pre',JSON.stringify(item.arguments,null,2)),node('small','状态：'+item.state));if(['pending','retryable'].includes(item.state)){const confirm=node('button',item.state==='retryable'?'核对并用原编号重试':'确认执行');confirm.disabled=!canWrite(this.policy);confirm.onclick=async()=>{confirm.disabled=true;try{this.requireWrite();await this.api.request('/tools/confirm',{method:'POST',data:{id:item.id,digest:item.digest}});await this.loadActions();this.status.textContent='操作已由服务器确认';}catch(e){this.error(e);confirm.disabled=false;}};const cancel=node('button','取消');cancel.onclick=()=>this.api.request('/tools/cancel',{method:'POST',data:{id:item.id}}).then(()=>this.loadActions()).catch(e=>this.error(e));card.append(confirm,cancel);}host.append(card);}}
  async loadMigration(){const items=await this.api.request('/migration/resources');const select=this.host.querySelector('[data-migration-resource]');select.replaceChildren(...items.map(item=>{const option=node('option',`${item.kind==='knowledge'?'资料':'AI对话'} · ${item.title}`);option.value=item.kind+':'+item.id;return option;}));this.host.querySelector('[data-migration-copy]').disabled=!items.length;await this.loadMigrationPages();}
  async loadMigrationPages(){const items=await this.api.request('/migration/pages');const host=this.host.querySelector('[data-migration-pages]');host.replaceChildren();for(const item of items){const card=node('article','','assistant-item');card.append(node('strong',`${item.kind==='knowledge'?'资料':'AI对话'} #${item.resource} · ${item.after}—${item.through}`),node('p',item.purged?'已核验，本页服务器文字正文已清除':item.attachments?'已核验；包含附件，服务器副本保留':'已核验；服务器副本保留'));if(!item.purged&&!item.attachments){const remove=node('button','另行清除本页服务器副本');remove.onclick=async()=>{if(!confirm('本机归档会再次校验，然后清除这一页的服务器文字正文。此操作不处理训练数据、附件或备份。确认继续？'))return;try{await this.api.request('/migration/purge',{method:'POST',data:{receiptId:item.id,confirmed:true}});await this.loadMigrationPages();}catch(e){this.error(e);}};card.append(remove);}host.append(card);}}
  rememberThread(){try{sessionStorage.setItem('nebula:xiaoyan:windows:'+this.api.account+(this.surface==='study'?':study':''),this.thread);}catch{}}
  async loadThreads(){
    const [primary=[], legacy=[]] = await Promise.all((this.surface==='study'?['study']:['friend','sidebar']).map(surface=>this.api.request('/threads?surface='+surface)));
    if(this.disposed)return;
    const threads=[...primary,...legacy];
    const groups=[];
    for(const [items,label] of [[primary,'小研对话'],[legacy,'原侧栏历史']]){
      if(!items.length)continue;
      const group=document.createElement('optgroup');group.label=label;
      group.append(...items.map(thread=>new Option(thread.title,thread.id)));groups.push(group);
    }
    this.select.replaceChildren(...groups);
    this.host.querySelector('[data-thread-list]').replaceChildren(...threads.slice(0,16).map(thread=>{
      const button=node('button',thread.title);
      button.type='button';
      button.onclick=()=>{this.thread=thread.id;this.select.value=thread.id;this.rememberThread();this.host.querySelector('[data-thread-menu]').hidden=true;this.loadMessages().catch(error=>this.error(error));};
      return button;
    }));
    let remembered='';try{remembered=sessionStorage.getItem('nebula:xiaoyan:windows:'+this.api.account+(this.surface==='study'?':study':''))||'';}catch{}
    this.thread=[this.thread,remembered].find(id=>id&&threads.some(thread=>thread.id===id))||threads[0]?.id||'';
    this.select.value=this.thread;
    const selectedThread=threads.find(item=>String(item.id)===String(this.thread));
    const title=this.host.querySelector('[data-thread-title]');
    if(title) title.textContent=(selectedThread?.title||'新对话')+'⌄';
    if(!this.thread){this.list.replaceChildren(this.emptyActions());this.host.querySelector('[data-area=chat]')?.classList.add('assistant-chat-empty');return;}
    await this.loadMessages();
  }
  async newThread(){const created=await this.api.request('/threads',{method:'POST',data:{surface:this.surface==='study'?'study':'friend',title:'新对话 '+new Date().toLocaleDateString()}});this.thread=created.id;this.rememberThread();await this.loadThreads();}
  emptyActions(){
    const empty=node('div','','assistant-empty');
    empty.append(node('button','查岗位 · 找匹配机会'),node('button','复习今天 · 生成计划'),node('button','跑工具 · 处理一个任务'));
    const prompts=['帮我根据经历筛选今天适合投递的岗位','根据我的错题安排今天的复习计划','帮我查看当前可用的工具'];
    [...empty.children].forEach((button,index)=>button.onclick=()=>{this.input.value=prompts[index];this.updateComposerState();this.host.querySelector('.assistant-composer').requestSubmit();});
    return empty;
  }
  bubble(message){
    const article=node('article','',`assistant-bubble ${message.role}`);article.dataset.request=message.requestId;
    const state=node('small',({completed:'',streaming:'生成中',failed:'生成未完成',cancelled:'已停止'})[message.state]??message.state??'');state.dataset.messageState='';
    article.append(node('small',message.role==='user'?'我':'小研'),node('p',message.body||'正在思考…'),state);
    if(message.role==='assistant'&&message.provenance){
      const route=message.provenance,citations=route.citations||[];
      article.append(node('small',`来源：服务器 AI 账号 #${route.modelId}；命中已授权资料 ${citations.length} 段。`,'assistant-answer-provenance'));
      if(citations.length){const sources=node('details'),title=node('summary','查看本次实际引用');sources.append(title);for(const citation of citations)sources.append(node('p',`${citation.title} · ${citation.documentId}:${citation.chunkId}`));article.append(sources);}
    }
    if(message.id&&message.state!=='streaming'){
      const remove=node('button','删除我的记录');remove.type='button';remove.className='assistant-delete-record';
      remove.onclick=async()=>{if(this.sending||this.generation||!confirm('删除本机这条小研对话记录？此操作不能恢复。'))return;try{await this.api.request('/threads/'+this.thread+'/messages/'+message.id,{method:'DELETE'});if(this.agent)await conversationStore.remove(this.agent.scope,this.thread);await this.loadMessages();}catch(e){this.error(e);}};article.append(remove);
    }
    return article;
  }
  async loadMessages(signal){const thread=this.thread,owner=this.api.account,requestSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000);const messages=await this.api.request('/threads/'+thread+'/messages',{signal:requestSignal});requestSignal.throwIfAborted();if(this.thread!==thread||this.api.account!==owner||this.disposed)return;this.list.replaceChildren(...messages.map(m=>this.bubble(m)));this.host.querySelector('[data-area=chat]')?.classList.toggle('assistant-chat-empty',!messages.length);if(!messages.length)this.list.append(this.emptyActions());this.list.scrollTop=this.list.scrollHeight;const pending=messages.find(m=>m.role==='assistant'&&m.state==='streaming');if(pending&&!this.polling&&!this.sending){this.generation=pending.requestId;this.updateComposerState();this.poll();}}
  inferPreferences(model, messages, { signal, maxTokens }) {
    const path='/preference-inference';
    return assistantInference({
      start:(data,signal)=>this.api.request(path,{method:'POST',data,signal}),
      poll:(id,after,signal)=>this.api.request(path+'/'+id+'?after='+after,{signal}),
      stop:(id,signal)=>this.api.request(path+'/'+id,{method:'DELETE',signal}),
    },messages,{model,signal,maxTokens});
  }

  async runMountedSkills(query) {
    this.requireWrite();
    this.sending=true;
    const controller=new AbortController();
    this.turnController=this.preparing=controller;
    this.host.querySelector('[data-stop]').disabled=false;
    this.updateComposerState();
    const results=node('details','','assistant-item');
    results.open=true;
    results.append(node('summary','本机技能结果'));
    this.list.append(results);
    try {
      for (const [id,label] of this.selectedSkills) {
        controller.signal.throwIfAborted();
        this.status.textContent='正在运行' + label + '…';
        const data=await this.api.request('/skills/run',{method:'POST',data:{id,query},signal:controller.signal});
        results.append(node('h3',label),node('pre',JSON.stringify(data.result,null,2)));
      }
      this.status.textContent='已运行所挂载的技能。';
      this.input.value='';
    } catch(error) {
      this.status.textContent=error.name==='AbortError'?'已停止等待技能结果。':error.message;
    } finally {
      this.preparing=null;
      this.turnController=null;
      this.sending=false;
      this.host.querySelector('[data-stop]').disabled=true;
      this.updateComposerState();
    }
  }

  async send(){
    if(this.generation||this.sending)throw new Error('请等待当前回答完成，或先停止生成');
    const text=this.input.value.trim();
    if(!text)return;
    const task=delegationTask(text);
    if(task!==null){this.delegate(task);return;}
    if(utf8Bytes(text)>8192)throw new Error('单条私人消息上限为 8 KiB，请将这条消息拆分。');
    if(this.selectedSkills.size) return this.runMountedSkills(text);
    const aiUserId=this.host.querySelector('[data-ai]').value;
    if(!aiUserId){this.tab('settings');throw new Error('请先选择已绑定 ONNX 的私人模型');}
    this.sending=true;
    this.select.disabled=true;
    const stop=this.host.querySelector('[data-stop]');
    const actions=[...this.host.querySelectorAll('[data-new],[data-delete-thread]')];
    actions.forEach(button=>{button.disabled=true;});
    const controller=new AbortController();
    this.turnController=this.preparing=controller;
    stop.disabled=false;
    this.updateComposerState();
    try{
      if(!this.thread)await this.newThread();
      if(this.disposed)return;
      const requestId=token(),threadId=this.thread;
      const infer=(messages,options)=>this.inferPreferences(aiUserId,messages,options);
      this.status.textContent='小研正在准备本轮上下文…';
      const result=await runAgentTurn({
        agent:this.agent,text,id:requestId,mode:'private',infer,
        readHistory:async signal=>{
          if(!this.contextCompaction)return [];
          const rows=await this.api.request('/threads/'+threadId+'/messages?limit=30',{signal});
          return completedTurns(rows.filter(row=>row.state==='completed').map(row=>({sequence:row.id,role:row.role,content:row.body})));
        },
        readCheckpoint:()=>this.contextCompaction?conversationStore.read(this.agent.scope,threadId).catch(()=>null):null,
        saveCheckpoint:checkpoint=>conversationStore.save(this.agent.scope,threadId,checkpoint),
        onStage:stage=>{
          if(stage==='compacting')this.status.textContent='小研正在压缩旧对话…';
          if(stage==='answering')this.status.textContent='小研正在回答…';
        },
        generate:async(plan,signal)=>{
          stop.disabled=false;
          this.updateComposerState();
          const data={threadId,requestId,text,aiUserId};
          data.personalization=[policyGuidance(this.policy),plan.guidance].filter(Boolean).join('\n');
          if(plan.maxTokens!==512)data.maxOutputTokens=String(plan.maxTokens);
          if(plan.checkpoint){
            data.historyThrough=plan.checkpoint.through;
            data.historySummary=plan.checkpoint.summary;
          }
          const generationOwner=this.api.account,startSignal=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
          let started;
          try{started=await this.api.request('/generations',{method:'POST',data,signal:startSignal});startSignal.throwIfAborted();if(started.id!==requestId)throw new Error('本机助手返回的任务标识不一致。');}
          catch(error){if(this.api.account===generationOwner)this.api.request('/generations/'+requestId,{method:'DELETE',signal:AbortSignal.timeout(2000)}).catch(()=>{});throw error;}
          this.preparing=null;
          this.generation=started.id;
          this.updateComposerState();
          this.input.value='';
          await this.loadMessages(signal);
          return this.poll(signal);
        },
      },controller.signal);
      if(!this.disposed&&result)this.status.textContent=result.error
        ||({cancelled:'已停止',failed:'生成未完成'})[result.state]
        ||(result.compacted?'旧对话已压缩。':'')+'回答已保存在本机';
    }catch(error){
      if(error.name!=='AbortError')throw error;
      if(!this.disposed)this.status.textContent='已停止回复';
    }finally{
      this.preparing=null;
      this.turnController=null;
      this.sending=false;
      actions.forEach(button=>{button.disabled=false;});
      if(!this.generation){this.select.disabled=false;stop.disabled=true;}
      this.updateComposerState();
    }
  }
  async poll(signal){if(this.polling||!this.generation||this.disposed)return;this.polling=true;const id=this.generation,owner=this.api.account,thread=this.thread;
    const controller=this.pollController=new AbortController(),parent=signal;
    signal=parent?AbortSignal.any([parent,controller.signal]):controller.signal;
    const current=()=>this.generation===id&&!this.disposed&&this.api.account===owner&&this.thread===thread;
    this.select.disabled=true;this.host.querySelector('[data-stop]').disabled=false;this.updateComposerState();
    try{
      const result=await pollAssistantTask(requestSignal=>this.api.request('/generations/'+id,{signal:requestSignal}),{
        signal,isCurrent:current,
        cancel:requestSignal=>this.api.account===owner?this.api.request('/generations/'+id,{method:'DELETE',signal:requestSignal}):undefined,
        onUpdate:result=>{
          const bubble=[...this.list.querySelectorAll('.assistant-bubble.assistant')].find(e=>e.dataset.request===id);
          if(bubble){bubble.querySelector('p').textContent=result.body||'正在思考…';const state=bubble.querySelector('[data-message-state]');if(state)state.textContent=result.state==='streaming'?'生成中':result.state==='cancelled'?'已停止':result.state==='failed'?'生成失败':'';}
          const citations=this.host.querySelector('.assistant-citations');citations.replaceChildren(...(result.citations||[]).map(c=>{const details=node('details');details.append(node('summary','引用 · '+c.title),node('p',c.excerpt));return details;}));
        },
      });
      if(!current())return;
      this.generation='';await this.loadMessages(signal);
      if(!parent)this.status.textContent=result.error||({cancelled:'已停止',failed:'生成未完成'})[result.state]||'回答已保存在本机';
      return result;
    }catch(e){if(controller.signal.aborted&&this.generation===id)this.generation='';if(parent)throw e;if(e.name!=='AbortError'&&!this.disposed)this.error(e);}
    finally{if(this.pollController===controller)this.pollController=null;this.polling=false;this.select.disabled=Boolean(this.generation);const stop=this.host.querySelector('[data-stop]');if(stop)stop.disabled=!this.generation;this.updateComposerState();}}
  async stop(){if(this.preparing){this.preparing.abort();return;}if(this.pollController){this.pollController.abort();this.turnController?.abort();this.status.textContent='已停止等待，正在请求回收任务…';return;}if(!this.generation)return;await this.api.request('/generations/'+this.generation,{method:'DELETE',signal:AbortSignal.timeout(2000)});this.status.textContent='正在停止生成并回收任务…';}
  async importFile(file){if(!file)return;if(file.size>10*1024*1024)throw new Error('单份资料最多 10 MiB');const extension='.'+file.name.split('.').pop().toLowerCase();this.status.textContent='正在本机解析和建立索引…';await this.api.request('/documents/import',{method:'POST',body:file,headers:{'Content-Type':'application/octet-stream','X-Document-Extension':extension,'X-Document-Authorized':String(this.host.querySelector('[data-consent]').checked)}});this.status.textContent='原文与索引已保存在本机';await this.loadDocuments();}
  async loadDocuments(){if(!this.api.account)return;const items=await this.api.request('/documents'),host=this.host.querySelector('[data-documents]');host.replaceChildren();for(const d of items){const card=node('article','', 'assistant-item');card.append(node('strong',d.title));const label=node('label','允许检索片段发送到自有后端');const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=d.authorized;label.prepend(checkbox);checkbox.onchange=()=>this.api.request('/documents/'+d.id,{method:'PATCH',data:{enabled:true,authorized:checkbox.checked}}).catch(e=>this.error(e));const remove=node('button','删除原文与索引');remove.onclick=async()=>{if(!confirm('删除这份本机资料？'))return;try{await this.api.request('/documents/'+d.id,{method:'DELETE'});await this.loadDocuments();}catch(e){this.error(e);}};card.append(label,remove);host.append(card);}if(!items.length)host.append(node('p','还没有导入资料。'));}
  async loadMemories(){if(!this.api.account)return;const items=await this.api.request('/memories'),host=this.host.querySelector('[data-memories]');host.replaceChildren();for(const memory of items){const card=node('article','','assistant-item'),input=node('textarea');input.value=memory.text;input.maxLength=2000;const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=memory.enabled;const label=node('label','启用');label.prepend(enabled);const save=node('button','保存修改');save.onclick=()=>this.api.request('/memories/'+memory.id,{method:'PATCH',data:{text:input.value,enabled:enabled.checked}}).then(()=>this.status.textContent='记忆已更新').catch(e=>this.error(e));const remove=node('button','删除');remove.onclick=()=>this.api.request('/memories/'+memory.id,{method:'DELETE'}).then(()=>this.loadMemories()).catch(e=>this.error(e));card.append(input,label,save,remove);host.append(card);}}
  delegate(initialText){
    if(this.ready&&!this.disposed&&!this.browserAiDialog?.open)
      this.browserAiDialog=openBrowserAiDelegation({initialText,localApi:this.api});
  }
  dispose(){this.inspector?.dispose();this.disposed=true;this.voice?.dispose();this.toolPickerLife?.abort();this.toolDialog?.close();this.turnController?.abort();this.pollController?.abort();this.agent?.dispose();this.preferenceDialog?.close();this.browserAiDialog?.close();this.mcpDialog?.close();this.web?.dispose();}
}
export { mountGlobalAssistant } from '../AssistantLauncher/AssistantLauncher.js?v=a57629ead48a5ad2';
