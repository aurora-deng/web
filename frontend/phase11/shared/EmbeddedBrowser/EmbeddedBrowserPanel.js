/* Native messages are typed. A website never receives a host object or arbitrary script API. */
(() => {
  'use strict';
  const states={opening:'正在创建隔离浏览器…',loading:'正在加载网页…',navigating:'正在切换网页…',ready:'浏览器已就绪，请在下方自行登录',closed:'浏览器已关闭',sign_in_required:'请先登录 NEBULA 测试账号',already_open:'浏览器已打开',not_ready:'请等待页面加载完成',navigation_blocked:'无法打开此地址，请使用不含账号密码的 HTTP 或 HTTPS 地址',popup_blocked:'已拦截外部弹窗',navigation_failed:'页面加载失败，可刷新或关闭后重试',navigation_timeout:'页面加载超时，请重新打开',read_timeout:'页面读取超时，请先核对页面',read_failed:'页面读取失败，未生成岗位记录',busy:'上一项操作尚未完成',cancelled:'已取消页面读取',navigation_changed:'页面已变化，本次读取已取消',adapter_missing:'桌面版缺少适配器，请重新构建',runtime_missing:'WebView2 Runtime 不可用',environment_failed:'无法创建浏览器环境',controller_failed:'无法创建浏览器窗口',runtime_update_required:'当前 Runtime 无法满足下载隔离要求',security_settings_failed:'无法启用浏览器隔离设置，请关闭后检查 Runtime',profile_scope_invalid:'浏览器资料位置异常，已停止打开',profile_path_too_long:'浏览器资料路径过长，请调整工作区位置',profile_conflict:'浏览器资料发生冲突，原资料已保留，请先检查',profile_prepare_failed:'无法准备浏览器资料目录，请关闭后重试',profile_in_use:'浏览器资料仍被占用，请稍后重新打开',extension_missing:'预装插件文件缺失，请重新构建客户端',extension_unavailable:'当前浏览器内核不支持预装插件',extension_failed:'预装插件加载失败，请关闭后重试',application_not_ready:'请先等待插件就绪并打开已核对的已有会话',application_invalid:'发送内容不完整或字段无效，请重新核对',application_error:'原生校验失败，未确认任何发送结果',application_storage_error:'原生记录保存异常，已停止，请核对本机回执和网站记录',application_confirmation_rejected:'确认已过期或与核对内容不一致，未执行',application_uncertain:'执行已停止，结果需人工核对，不会自动重试',application_proposed:'本条内容已准备，请核对确认卡',application_finished:'本次执行已结束，请核对回执',application_result:'已读取本机回执',application_cancelled:'已停止后续动作，请核对是否已点击发送',application_manual_required:'请按提示在网站核对后重新准备',plugin_change_failed:'助手状态未能切换，请检查后手动重试；不会自动刷新',plugin_installed:'助手状态已更新，正在加载网页…',navigation_stopped:'已停止加载，保留当前网页',automation_unavailable:'当前网站可正常浏览，招聘自动化仅适用于 BOSS',unsupported_action:'暂不支持此操作'};
  const applications=new Set(['application_propose','application_confirm','application_cancel','application_inspect','greeting_prepare','greeting_confirm','greeting_cancel','greeting_status']);
  const environments=new Set(['environment_list','environment_add','environment_update','environment_activate','environment_close']);
  const reads=new Set(['login_status','collect_jobs','read_job','plugin_enable','plugin_disable','plugin_status','plugin_snapshot','plugin_start','plugin_filtered','plugin_watch','plugin_validate','plugin_preview','plugin_search','plugin_messages','plugin_pause']);
  const lifecycle=new Set(['loading','ready','closed','navigation_failed','navigation_timeout','navigation_blocked','popup_blocked','plugin_installed','plugin_bind_failed','browser_info','greeting_batch','greeting_review_requested']);
  const fatal=new Set(['sign_in_required','navigation_timeout','runtime_missing','environment_failed','controller_failed','runtime_update_required','security_settings_failed','extension_missing','extension_unavailable','extension_failed','profile_scope_invalid','profile_path_too_long','profile_conflict','profile_prepare_failed','profile_in_use','application_uncertain']);
  const login={login_required:'需要手动登录',verification_required:'需要你在网页完成验证',logged_in_hint:'页面显示已登录（仅页面提示）',unknown:'无法从当前页面确认登录状态'};
  const sites=Object.freeze([Object.freeze({id:'boss',label:'BOSS 直聘',url:'https://www.zhipin.com/',adapter:'boss',state:'available',openAction:'open'}),Object.freeze({id:'liepin',label:'猎聘',url:'https://www.liepin.com/',adapter:null,state:'browsing',openAction:'navigate'})]);
  function mount(root){
    const bridge=globalThis.chrome?.webview, pending=new Map();let session='',phase='closed',epoch=0,disposed=false,lastBounds='',queued=false,hasRendered=false,tracking=false,pluginKnown=false,pluginEnabled=false,automation=true,canBack=true,canForward=true;
    root.classList.add('embedded-browser-panel');
    const heading=document.createElement('h2');heading.textContent='招聘浏览器';
    const note=document.createElement('p');note.textContent=bridge?'在下方浏览网页，启动招聘助手后可直接使用插件面板。采集与 JD 保存在本机；启停插件会刷新一次。':'请在 Windows 桌面客户端使用内嵌浏览器。';
    const toolbar=document.createElement('div');toolbar.className='embedded-browser-actions';
    const status=document.createElement('p');status.setAttribute('role','status');status.textContent='尚未打开';
    const viewport=document.createElement('div');viewport.className='embedded-browser-viewport';viewport.textContent='打开后，BOSS 网页显示在这里';
    const results=document.createElement('div');results.className='embedded-browser-results';
    const plugin=document.createElement('p');plugin.className='embedded-browser-plugin';plugin.textContent='招聘插件：尚未检测';
    const shortcuts=document.createElement('nav');shortcuts.className='embedded-browser-sites';shortcuts.setAttribute('aria-label','招聘网站');
    for(const site of sites){const item=document.createElement('button');item.type='button';item.dataset.recruitmentSite=site.id;item.textContent=site.label;item.disabled=!bridge;item.onclick=()=>go(site.url);shortcuts.append(item);}
    const addressForm=document.createElement('form');addressForm.className='embedded-browser-address';
    const address=document.createElement('input');address.type='url';address.placeholder='输入网址，例如 https://www.liepin.com/';address.setAttribute('aria-label','网页地址');address.autocomplete='off';address.spellcheck=false;
    // Browser input accepts a hostname too; native code independently checks the URL.
    address.type='text';const visit=document.createElement('button');visit.type='submit';visit.textContent='前往';addressForm.append(address,visit);
    addressForm.onsubmit=event=>{event.preventDefault();go(address.value);};
    const openFromCareer=event=>{if(typeof event.detail?.url==='string')go(event.detail.url);};addEventListener('nebula:browser-navigate',openFromCareer);
    root.append(heading,note,shortcuts,addressForm,toolbar,status,plugin,viewport,results);
    let workbench=null,lastSnapshot=null,environmentList=null;
    import('./BrowserEnvironments.js?v=ec4918c6311cc950').then(()=>{if(!disposed)environmentList=globalThis.NebulaBrowserEnvironments.mount(root,post,queueBounds);}).catch(()=>{status.textContent='浏览器环境列表加载失败，可继续使用当前环境。';});
    import('./RecruitmentWorkbench.js?v=ec4918c6311cc950').then(()=>{if(disposed)return;workbench=globalThis.NebulaRecruitmentWorkbench.mount(root,post);if(lastSnapshot)workbench.receive(lastSnapshot);queueBounds();}).catch(()=>{plugin.textContent='招聘工作台加载失败，请重新打开页面';});
    const poll=setInterval(()=>{if(tracking&&phase==='ready'&&!document.hidden&&!busy()&&!document.querySelector('dialog:modal'))post('plugin_snapshot');},2000);
    const position=document.createComment('embedded browser position');root.before(position);
    const layout=document.createElement('button');layout.type='button';layout.dataset.browserLayout='';layout.disabled=true;toolbar.append(layout);
    viewport.setAttribute('role','region');viewport.setAttribute('aria-label','招聘网站浏览区域');
    function expand(value){
      if(value)document.body.append(root);else if(position.isConnected)position.after(root);
      root.classList.toggle('is-expanded',value);document.body.classList.toggle('has-expanded-browser',value);
      layout.textContent=value?'还原浏览区域':'适应桌面大小';layout.setAttribute('aria-expanded',String(value));queueBounds();
    }
    layout.onclick=()=>expand(!root.classList.contains('is-expanded'));expand(false);
    const firstContact=document.createElement('button');firstContact.type='button';firstContact.textContent='合格岗位打招呼';firstContact.disabled=!bridge;firstContact.onclick=()=>workbench?.reviewGreeting();toolbar.append(firstContact);
    const buttons=[],more=document.createElement('details'),moreTitle=document.createElement('summary');more.className='embedded-browser-more';moreTitle.textContent='插件与采集操作';more.append(moreTitle);more.addEventListener('toggle',queueBounds);
    const primary=new Set(['open','back','forward','reload','stop','plugin_enable','plugin_disable','plugin_start','plugin_validate','close']);
    function clearPending(predicate=()=>true){for(const [id,entry]of pending)if(predicate(entry)){clearTimeout(entry.timer);pending.delete(id);}}
    function busy(){return [...pending.values()].some(entry=>entry.action!=='bounds');}
    function updateButtons(){
      for(const node of buttons){const action=node.dataset.browserAction;
        const navigation=new Set(['back','forward','reload']);
        const disabled=!bridge||(action==='open'?phase!=='closed':action==='close'?phase==='closed'||phase==='closing':action==='stop'?phase!=='loading'&&phase!=='opening':busy()||!(phase==='ready'||phase==='failed'&&navigation.has(action)))||pluginKnown&&(action==='plugin_enable'&&pluginEnabled||action==='plugin_disable'&&!pluginEnabled)||!automation&&reads.has(action)&&!['plugin_enable','plugin_disable','plugin_status'].includes(action)||action==='back'&&!canBack||action==='forward'&&!canForward;
        if(node.disabled!==disabled)node.disabled=disabled;
      }
      visit.disabled=!bridge||phase==='closing';address.disabled=!bridge||phase==='closing';
      const active=String(phase==='opening'||phase==='loading'||phase==='closing'||busy());if(root.getAttribute('aria-busy')!==active)root.setAttribute('aria-busy',active);
      const disabled=!bridge||phase==='closed'||phase==='closing';if(layout.disabled!==disabled)layout.disabled=disabled;
    }
    function closed(message='浏览器已关闭'){
      ++epoch;clearPending();phase='closed';session='';hasRendered=false;tracking=false;pluginKnown=false;pluginEnabled=false;lastSnapshot=null;workbench?.clear();results.replaceChildren();viewport.textContent=message;lastBounds='';expand(false);queueBounds();updateButtons();
    }
    function post(action,extra={}){
      if(!bridge||disposed)return;
      if(['plugin_start','plugin_filtered','plugin_watch','plugin_search','plugin_preview','plugin_messages','plugin_pause'].includes(action))tracking=true;
      if(action==='bounds')clearPending(entry=>entry.action==='bounds');
      const requestId='browser_'+crypto.randomUUID().replaceAll('-','');
      const requestEpoch=epoch;
      const timer=setTimeout(()=>{
        if(!pending.has(requestId)||requestEpoch!==epoch)return;pending.delete(requestId);
        if(action!=='bounds'){if(action==='close')closed();status.textContent=applications.has(action)?'原生操作未按时响应，请核对本机回执和网站记录；不会自动重试。':'浏览器未在期限内响应，请关闭后重试';updateButtons();}
      },action==='open'?35000:applications.has(action)?22000:12000);
      pending.set(requestId,{action,timer,epoch:requestEpoch,session});
      try{bridge.postMessage({type:'nebula-browser-command',requestId,action,...extra});}
      catch{clearTimeout(timer);pending.delete(requestId);if(action==='open'||action==='close')closed();status.textContent='桌面连接不可用，请重新打开页面';}
      updateButtons();
    }
    function bounds(){
      queued=false;if(!bridge||disposed)return;
      if(root.hidden&&root.classList.contains('is-expanded'))expand(false);
      if(phase==='closed'&&!lastBounds)return;
      const r=viewport.getBoundingClientRect(),modal=document.querySelector('dialog:modal');
      const left=Math.max(0,Math.min(innerWidth,r.left)),top=Math.max(0,Math.min(innerHeight,r.top)),right=Math.max(left,Math.min(innerWidth,r.right)),bottom=Math.max(top,Math.min(innerHeight,r.bottom));
      // The native child can occlude this main WebView. Hiding that child when
      // document.hidden flips would unocclude us and show it again forever.
      // The owned parent HWND handles actual desktop minimization/visibility.
      const visible=(phase==='ready'||hasRendered&&(phase==='loading'||phase==='failed'))&&!modal&&right>left&&bottom>top;
      const value=visible?{x:left/innerWidth,y:top/innerHeight,width:(right-left)/innerWidth,height:(bottom-top)/innerHeight}:{x:0,y:0,width:0,height:0};
      const signature=JSON.stringify(value);if(signature!==lastBounds){lastBounds=signature;post('bounds',value);}
    }
    function queueBounds(){if(!queued){queued=true;requestAnimationFrame(bounds);}}
    function startOpen(url){++epoch;clearPending();session='';hasRendered=false;phase='opening';automation=true;canBack=false;canForward=false;results.replaceChildren();status.textContent=states.opening;viewport.textContent='正在加载…';lastBounds='';expand(false);root.scrollIntoView({block:'start',behavior:'instant'});queueBounds();post('open',url?{url}:{});}
    function go(value){
      if(!bridge||phase==='closing')return;
      try{const raw=value.trim(),url=new URL(/^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw)?raw:'https://'+raw);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.href.length>4096)throw Error();
        if(phase==='closed')startOpen(url.href);else post('navigate',{url:url.href});
      }catch{status.textContent=states.navigation_blocked;}
    }
    function button(label,action){
      const node=document.createElement('button');node.type='button';node.textContent=label;node.dataset.browserAction=action;node.disabled=!bridge;
      node.onclick=()=>{
        if(node.disabled)return;
        if(action==='open'){startOpen();return;}
        if(action==='close'){++epoch;clearPending();phase='closing';results.replaceChildren();status.textContent='正在关闭浏览器…';queueBounds();}
        if(reads.has(action)){results.replaceChildren();status.textContent=action==='login_status'?'正在检查页面登录提示…':'正在读取当前网页…';}
        post(action);
      };buttons.push(node);(primary.has(action)?toolbar:more).append(node);
    }
    for(const [label,action]of [['打开 BOSS','open'],['后退','back'],['前进','forward'],['刷新','reload'],['停止加载','stop'],['检查登录状态','login_status'],['读取当前岗位列表','collect_jobs'],['读取岗位详情','read_job'],['启动招聘助手','plugin_enable'],['停用招聘助手','plugin_disable'],['一键自动投递（从搜索开始）','plugin_start'],['一键投递已筛选岗位','plugin_filtered'],['开启回复巡检与自动发简历','plugin_watch'],['检查启动条件','plugin_validate'],['插件状态','plugin_status'],['只读预览 · 搜索并复核','plugin_search'],['只读预览 · 已筛岗位','plugin_preview'],['读取当前会话消息','plugin_messages'],['暂停一键任务','plugin_pause'],['关闭','close']])button(label,action);
    toolbar.append(layout,more);
    function pluginState(value){
      if(value?.nativeExtension&&typeof value.enabled==='boolean'){pluginKnown=true;pluginEnabled=value.enabled;}
      plugin.textContent=value?.installed?value.name+' · '+value.version+' · '+(value.enabled?'已启用':'已暂停')+(value.pageHint?.failed?' · 页面插件启动失败，请关闭后重试':value.pageHint?.ready?' · 页面面板已加载':' · 网页加载后可检查插件状态')+'（一键启动按原插件设置执行完整流程；也可单独审核操作）':'招聘插件尚未预装，请使用完整客户端构建。';
    }
    function renderValue(value,action=''){
      const failures={no_eligible_jobs:'没有通过资格和最低分要求的可投递岗位。',resume_missing:'请先在招聘插件设置中填写要发送的 BOSS 附件名称或关键词。',minimum_invalid:'最低综合分必须为 0—100。',ai_key_unavailable:'插件的 AI 密钥接入尚不可用，请核对 AI 回复设置。',ai_model_missing:'请先填写 AI 回复模型名称。',patrol_keywords_missing:'回复巡检至少需要一个提示词。',site_verification:'BOSS 要求登录或安全验证，请在网页完成后再启动。',locks_unavailable:'当前网页的互斥能力不可用，任务没有启动。',task_paused:'任务处于暂停状态，请先继续或重新启动。',storage_failed:'插件记录未能保存，任务没有启动。',not_ready:'插件尚未就绪，请等待页面加载。',start_failed:'原插件启动失败，请查看网页插件的运行日志。'};
      if(value?.error||value?.check){if(value.error)tracking=false;status.textContent=value.check==='ready'?'启动条件检查通过；本次只检查，未执行投递。':'未启动：'+(failures[value.error||value.check]||failures.start_failed);return;}
      if(value?.nativeGreetingBatch){workbench?.receiveGreeting(value);queueBounds();return;}
      if(value?.nativeRecruitment){workbench?.receiveApplication(value);return;}
      if(value?.nativePluginSnapshot){tracking=['search','review','apply','contact','watch','greeting'].includes(value.snapshot?.phase);lastSnapshot=value;if(workbench?.receive(value)!==false)queueBounds();return;}
      if(typeof value?.requested==='boolean'){
        if(!value.requested||action==='plugin_pause')tracking=false;
        status.textContent=!value.requested?'插件尚未就绪，请等待页面加载':action==='plugin_pause'?'一键任务已暂停，进度和记录保留。':['plugin_start','plugin_filtered','plugin_watch'].includes(action)?'已请求原插件按原设置运行，请查看连续任务进度和实际网页回执。':'已请求只读预览，等待任务进度与预览结果；尚未发送或投递。';return;
      }
      results.replaceChildren();if(value?.nativeExtension)pluginState(value);if(value?.login){const line=document.createElement('p');line.textContent=login[value.login]||'登录状态未知';results.append(line);}
      if(value?.jobs){
        const summary=document.createElement('p');summary.textContent=value.jobs.length?'已读取 '+Math.min(20,value.jobs.length)+' 个岗位'+(value.truncated?'，当前网页还有更多可读岗位':''):'当前网页未读到岗位。请确认已进入岗位列表，并等待页面加载后重试。';results.append(summary);
        const list=document.createElement('ul');for(const job of value.jobs.slice(0,20)){const row=document.createElement('li');row.textContent=[job.title,job.company,job.salary,job.location].filter(Boolean).join(' · ');list.append(row);}results.append(list);
      }
      if(value?.available){const title=document.createElement('strong');title.textContent=value.title||'岗位详情';const company=document.createElement('p');company.textContent=value.company||'';const text=document.createElement('p');text.textContent=value.description||'当前岗位正文尚未读到，请等待页面加载后重试。';results.append(title,company,text);}
      if(value?.available===false)results.append(document.createTextNode('请先在浏览器打开具体岗位详情。'));
    }
    function receive(event){
      const data=event.data;if(data?.type!=='nebula-browser-result')return;
      const request=pending.get(data.requestId);
      if(request){
        if(request.epoch!==epoch||request.session&&data.browserSessionId!==request.session&&data.state!=='closed'&&!environments.has(request.action))return;
      }else if(data.requestId||!lifecycle.has(data.state)||!session||data.browserSessionId!==session||phase==='closed'||phase==='closing')return;
      if(data.state==='browser_info'&&data.ok&&data.value?.nativeBrowserInfo){const info=data.value;automation=info.automation===true;canBack=info.canGoBack===true;canForward=info.canGoForward===true;if(document.activeElement!==address)address.value=info.url||'';heading.textContent=info.title||'招聘浏览器';heading.title=info.title||'';if(!automation)tracking=false;if(request){clearTimeout(request.timer);pending.delete(data.requestId);}updateButtons();return;}
      if(request&&data.state!=='opening'){clearTimeout(request.timer);pending.delete(data.requestId);}
      if(data.ok&&data.value?.nativeBrowserEnvironments){
        const value=data.value;environmentList?.receive(value);
        if(value.event==='selected'||!session&&value.activeOpen){
          ++epoch;clearPending();session=data.browserSessionId||'';phase=value.activeOpen?(value.activeReady?'ready':'opening'):'closed';hasRendered=!!value.activeReady;lastSnapshot=null;workbench?.clear();workbench?.restoreEnvironment();results.replaceChildren();viewport.textContent=value.activeOpen?'正在恢复该环境…':'打开后，网页显示在这里';lastBounds='';queueBounds();
          tracking=false;pluginKnown=false;pluginEnabled=false;automation=true;canBack=false;canForward=false;const selected=value.environments.find(row=>row.id===value.activeId);heading.textContent=selected?.name||'招聘浏览器';address.value=selected?.startUrl||'';if(value.pluginStatus)pluginState(value.pluginStatus);
          if(value.activeReady)post('plugin_snapshot');
        }updateButtons();return;
      }
      if(request&&environments.has(request.action)&&!data.ok){environmentList?.error(data.state==='environment_limit'?'同时最多打开2个环境，请先关闭一个窗口；资料保留。':data.state==='busy'?'请先结束当前发送、首联或读取，再切换环境。':'环境未能更新；已保存的资料保留，请核对名称、网址及记录。');updateButtons();return;}
      if(data.state==='greeting_review_requested'){workbench?.reviewGreeting();queueBounds();return;}
      if(data.state==='greeting_batch'&&data.ok){renderValue(data.value);updateButtons();if(['completed','stopped','uncertain'].includes(data.value?.batch?.state)&&phase==='ready'&&!busy())post('plugin_snapshot');return;}
      if(data.state==='bounds_updated'){updateButtons();return;}
      if(data.state==='plugin_installed')pluginState(data.value);
      if(data.state==='closed'||fatal.has(data.state)){closed();}
      else{
        if(request?.action==='open'&&data.browserSessionId)session=data.browserSessionId;
        if(data.state==='opening')phase='opening';
        if(data.state==='loading'){phase='loading';clearPending(entry=>reads.has(entry.action));results.replaceChildren();lastBounds='';queueBounds();}
        if(data.state==='navigation_stopped'){phase=hasRendered?'ready':'failed';queueBounds();}
        if(data.state==='ready'){phase='ready';if(!hasRendered)viewport.textContent='网页已加载';hasRendered=true;queueBounds();}
        if(data.state==='navigation_failed'){phase='failed';results.replaceChildren();lastBounds='';queueBounds();}
      }
      if(request&&applications.has(request.action)&&!data.ok)workbench?.error(states[data.state]||'原生操作未完成，请核对状态');
      if(request?.action!=='plugin_snapshot')status.textContent=states[data.state]||(data.state==='read_complete'?'读取完成，结果只保留在当前页面':'浏览器返回了无法识别的状态');
      if(data.ok&&request&&phase==='ready'&&(data.state==='read_complete'&&reads.has(request.action)||applications.has(request.action))){
        renderValue(data.value,request.action);
        if(request.action==='read_job'&&data.value?.available&&!data.value.description)status.textContent='已读取岗位页面信息，正文尚未就绪';
      }
      updateButtons();
      if(data.state==='ready'&&automation&&!busy())post('plugin_snapshot');
      if(data.state==='plugin_bind_failed'){tracking=false;status.textContent='网页已打开；插件任务通道未就绪，请手动检查，不会自动刷新。';}
    }
    bridge?.addEventListener('message',receive);
    const resize=new ResizeObserver(queueBounds);resize.observe(viewport);
    const modals=new MutationObserver(records=>{if(records.some(row=>row.target.nodeName==='DIALOG'))queueBounds();});modals.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
    addEventListener('resize',queueBounds);addEventListener('scroll',queueBounds,true);document.addEventListener('visibilitychange',queueBounds);
    function dispose(){if(disposed)return;post('close');disposed=true;clearInterval(poll);environmentList?.dispose();workbench?.dispose();clearPending();expand(false);resize.disconnect();modals.disconnect();bridge?.removeEventListener('message',receive);removeEventListener('resize',queueBounds);removeEventListener('scroll',queueBounds,true);removeEventListener('nebula:browser-navigate',openFromCareer);document.removeEventListener('visibilitychange',queueBounds);}
    updateButtons();
    addEventListener('pagehide',dispose,{once:true});return {dispose};
  }
  globalThis.NebulaEmbeddedBrowserPanel={mount,getSites:()=>sites};
  const init=()=>document.querySelectorAll('[data-embedded-browser]').forEach(root=>mount(root));
  if(document.readyState==='loading')addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
