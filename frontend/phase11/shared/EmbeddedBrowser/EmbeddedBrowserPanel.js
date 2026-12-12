/* Native messages are typed. A website never receives a host object or arbitrary script API. */
(() => {
  'use strict';
  const states={opening:'正在创建隔离浏览器…',loading:'正在加载 BOSS…',navigating:'正在切换网页…',ready:'浏览器已就绪，请在下方自行登录',closed:'浏览器已关闭',sign_in_required:'请先登录 NEBULA 测试账号',already_open:'浏览器已打开',not_ready:'请等待页面加载完成',navigation_blocked:'已拦截非 BOSS 页面导航',popup_blocked:'已拦截外部弹窗',navigation_failed:'页面加载失败，可刷新或关闭后重试',navigation_timeout:'页面加载超时，请重新打开',read_timeout:'页面读取超时，请先核对页面',read_failed:'页面读取失败，未生成岗位记录',busy:'上一项操作尚未完成',cancelled:'已取消页面读取',navigation_changed:'页面已变化，本次读取已取消',adapter_missing:'桌面版缺少适配器，请重新构建',runtime_missing:'WebView2 Runtime 不可用',environment_failed:'无法创建浏览器环境',controller_failed:'无法创建浏览器窗口',runtime_update_required:'当前 Runtime 无法满足下载隔离要求',security_settings_failed:'无法启用浏览器隔离设置，请关闭后检查 Runtime',profile_scope_invalid:'浏览器资料位置异常，已停止打开',profile_path_too_long:'浏览器资料路径过长，请调整工作区位置',profile_conflict:'浏览器资料发生冲突，原资料已保留，请先检查',profile_prepare_failed:'无法准备浏览器资料目录，请关闭后重试',profile_in_use:'浏览器资料仍被占用，请稍后重新打开',extension_missing:'预装插件文件缺失，请重新构建客户端',extension_unavailable:'当前浏览器内核不支持预装插件',extension_failed:'预装插件加载失败，请关闭后重试',application_not_ready:'请先等待插件就绪并打开已核对的已有会话',application_invalid:'发送内容不完整或字段无效，请重新核对',application_error:'原生校验失败，未确认任何发送结果',application_storage_error:'原生记录保存异常，已停止，请核对本机回执和网站记录',application_confirmation_rejected:'确认已过期或与核对内容不一致，未执行',application_uncertain:'执行已停止，结果需人工核对，不会自动重试',application_proposed:'本条内容已准备，请核对确认卡',application_finished:'本次执行已结束，请核对回执',application_result:'已读取本机回执',application_cancelled:'已停止后续动作，请核对是否已点击发送',application_manual_required:'请按提示在网站核对后重新准备',plugin_installed:'本机招聘插件已安装，正在加载网页…',unsupported_action:'当前阶段只开放页面读取'};
  const applications=new Set(['application_propose','application_confirm','application_cancel','application_inspect']);
  const reads=new Set(['login_status','collect_jobs','read_job','plugin_status','plugin_snapshot','plugin_preview','plugin_search','plugin_messages','plugin_pause']);
  const lifecycle=new Set(['loading','ready','closed','navigation_failed','navigation_timeout','navigation_blocked','popup_blocked','plugin_installed']);
  const fatal=new Set(['sign_in_required','navigation_timeout','runtime_missing','environment_failed','controller_failed','runtime_update_required','security_settings_failed','extension_missing','extension_unavailable','extension_failed','profile_scope_invalid','profile_path_too_long','profile_conflict','profile_prepare_failed','profile_in_use','application_uncertain']);
  const login={login_required:'需要手动登录',verification_required:'需要你在网页完成验证',logged_in_hint:'页面显示已登录（仅页面提示）',unknown:'无法从当前页面确认登录状态'};
  const sites=Object.freeze([Object.freeze({id:'boss',label:'BOSS 直聘',adapter:'boss',state:'available',openAction:'open'}),Object.freeze({id:'liepin',label:'猎聘',adapter:'liepin',state:'reserved',openAction:null})]);
  function mount(root){
    const bridge=globalThis.chrome?.webview, pending=new Map();let session='',phase='closed',epoch=0,disposed=false,lastBounds='',queued=false,hasRendered=false;
    root.classList.add('embedded-browser-panel');
    const heading=document.createElement('h2');heading.textContent='BOSS 内嵌浏览器';
    const note=document.createElement('p');note.textContent=bridge?'在独立浏览器中自行登录。先采集和复核，再对已有会话逐条核对内容并确认发送。':'请在 Windows 桌面客户端使用内嵌浏览器。';
    const toolbar=document.createElement('div');toolbar.className='embedded-browser-actions';
    const status=document.createElement('p');status.setAttribute('role','status');status.textContent='尚未打开';
    const viewport=document.createElement('div');viewport.className='embedded-browser-viewport';viewport.textContent='打开后，BOSS 网页显示在这里';
    const results=document.createElement('div');results.className='embedded-browser-results';
    const plugin=document.createElement('p');plugin.className='embedded-browser-plugin';plugin.textContent='招聘插件：尚未检测';
    const shortcuts=document.createElement('nav');shortcuts.className='embedded-browser-sites';shortcuts.setAttribute('aria-label','招聘网站');
    for(const site of sites){const item=document.createElement('span');item.dataset.recruitmentSite=site.id;item.textContent=site.label+(site.state==='reserved'?' · 待接入':' · 当前站点');shortcuts.append(item);}
    root.append(heading,note,shortcuts,toolbar,status,plugin,viewport,results);
    let workbench=null,lastSnapshot=null;
    import('./RecruitmentWorkbench.js?v=aaa21dfee9a5e099').then(()=>{if(disposed)return;workbench=globalThis.NebulaRecruitmentWorkbench.mount(root,post);if(lastSnapshot)workbench.receive(lastSnapshot);queueBounds();}).catch(()=>{plugin.textContent='招聘工作台加载失败，请重新打开页面';});
    const poll=setInterval(()=>{if(phase==='ready'&&!document.hidden&&!busy()&&!document.querySelector('dialog:modal'))post('plugin_snapshot');},2000);
    const position=document.createComment('embedded browser position');root.before(position);
    const layout=document.createElement('button');layout.type='button';layout.dataset.browserLayout='';layout.disabled=true;toolbar.append(layout);
    viewport.setAttribute('role','region');viewport.setAttribute('aria-label','招聘网站浏览区域');
    function expand(value){
      if(value)document.body.append(root);else if(position.isConnected)position.after(root);
      root.classList.toggle('is-expanded',value);document.body.classList.toggle('has-expanded-browser',value);
      layout.textContent=value?'还原浏览区域':'适应桌面大小';layout.setAttribute('aria-expanded',String(value));queueBounds();
    }
    layout.onclick=()=>expand(!root.classList.contains('is-expanded'));expand(false);
    const buttons=[];
    function clearPending(predicate=()=>true){for(const [id,entry]of pending)if(predicate(entry)){clearTimeout(entry.timer);pending.delete(id);}}
    function busy(){return [...pending.values()].some(entry=>entry.action!=='bounds');}
    function updateButtons(){
      for(const node of buttons){const action=node.dataset.browserAction;
        node.disabled=!bridge||(action==='open'?phase!=='closed':action==='close'?phase==='closed'||phase==='closing':busy()||!(phase==='ready'||phase==='failed'&&(action==='reload'||action==='back')));
      }
      root.setAttribute('aria-busy',String(phase==='opening'||phase==='loading'||phase==='closing'||busy()));
      layout.disabled=!bridge||phase==='closed'||phase==='closing';
    }
    function closed(message='浏览器已关闭'){
      ++epoch;clearPending();phase='closed';session='';hasRendered=false;lastSnapshot=null;workbench?.clear();results.replaceChildren();viewport.textContent=message;lastBounds='';expand(false);queueBounds();updateButtons();
    }
    function post(action,extra={}){
      if(!bridge||disposed)return;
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
      if(phase==='closed'&&!lastBounds)return;
      const r=viewport.getBoundingClientRect(),modal=document.querySelector('dialog:modal');
      const left=Math.max(0,Math.min(innerWidth,r.left)),top=Math.max(0,Math.min(innerHeight,r.top)),right=Math.max(left,Math.min(innerWidth,r.right)),bottom=Math.max(top,Math.min(innerHeight,r.bottom));
      const visible=(phase==='ready'||phase==='loading'&&hasRendered)&&!document.hidden&&!modal&&right>left&&bottom>top;
      const value=visible?{x:left/innerWidth,y:top/innerHeight,width:(right-left)/innerWidth,height:(bottom-top)/innerHeight}:{x:0,y:0,width:0,height:0};
      const signature=JSON.stringify(value);if(signature!==lastBounds){lastBounds=signature;post('bounds',value);}
    }
    function queueBounds(){if(!queued){queued=true;requestAnimationFrame(bounds);}}
    function button(label,action){
      const node=document.createElement('button');node.type='button';node.textContent=label;node.dataset.browserAction=action;node.disabled=!bridge;
      node.onclick=()=>{
        if(node.disabled)return;
        if(action==='open'){++epoch;clearPending();session='';hasRendered=false;phase='opening';results.replaceChildren();status.textContent=states.opening;viewport.textContent='正在加载…';lastBounds='';expand(true);queueBounds();}
        if(action==='close'){++epoch;clearPending();phase='closing';results.replaceChildren();status.textContent='正在关闭浏览器…';queueBounds();}
        if(reads.has(action)){results.replaceChildren();status.textContent=action==='login_status'?'正在检查页面登录提示…':'正在读取当前网页…';}
        post(action);
      };buttons.push(node);toolbar.append(node);
    }
    for(const [label,action]of [['打开 BOSS','open'],['后退','back'],['刷新','reload'],['检查登录状态','login_status'],['读取当前岗位列表','collect_jobs'],['读取岗位详情','read_job'],['插件状态','plugin_status'],['一键投递 · 搜索并预览','plugin_search'],['预览已筛岗位','plugin_preview'],['读取当前会话消息','plugin_messages'],['暂停采集','plugin_pause'],['关闭','close']])button(label,action);
    toolbar.append(layout);
    function pluginState(value){
      plugin.textContent=value?.installed?value.name+' · '+value.version+' · '+(value.enabled?'已启用':'已暂停')+(value.pageHint?.failed?' · 页面插件启动失败，请关闭后重试':value.pageHint?.ready?' · 页面面板已加载':' · 网页加载后可检查插件状态')+'（发送须在客户端逐条核对确认）':'招聘插件尚未预装，请使用完整客户端构建。';
    }
    function renderValue(value){
      if(value?.nativeRecruitment){workbench?.receiveApplication(value);return;}
      if(value?.nativePluginSnapshot){lastSnapshot=value;workbench?.receive(value);queueBounds();return;}
      if(typeof value?.requested==='boolean'){status.textContent=value.requested?'已请求插件，等待任务进度；尚未发送':'插件尚未就绪，请等待页面加载';return;}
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
        if(request.epoch!==epoch||request.session&&data.browserSessionId!==request.session&&data.state!=='closed')return;
      }else if(data.requestId||!lifecycle.has(data.state)||!session||data.browserSessionId!==session||phase==='closed'||phase==='closing')return;
      if(request&&data.state!=='opening'){clearTimeout(request.timer);pending.delete(data.requestId);}
      if(data.state==='bounds_updated'){updateButtons();return;}
      if(data.state==='plugin_installed')pluginState(data.value);
      if(data.state==='closed'||fatal.has(data.state)){closed();}
      else{
        if(request?.action==='open'&&data.browserSessionId)session=data.browserSessionId;
        if(data.state==='opening')phase='opening';
        if(data.state==='loading'){phase='loading';clearPending(entry=>reads.has(entry.action));results.replaceChildren();lastBounds='';queueBounds();}
        if(data.state==='ready'){phase='ready';hasRendered=true;viewport.textContent='BOSS 网页已加载';lastBounds='';queueBounds();}
        if(data.state==='navigation_failed'){phase='failed';results.replaceChildren();lastBounds='';queueBounds();}
      }
      if(request&&applications.has(request.action)&&!data.ok)workbench?.error(states[data.state]||'原生操作未完成，请核对状态');
      if(request?.action!=='plugin_snapshot')status.textContent=states[data.state]||(data.state==='read_complete'?'读取完成，结果只保留在当前页面':'浏览器返回了无法识别的状态');
      if(data.ok&&request&&phase==='ready'&&(data.state==='read_complete'&&reads.has(request.action)||applications.has(request.action))){
        renderValue(data.value);
        if(request.action==='read_job'&&data.value?.available&&!data.value.description)status.textContent='已读取岗位页面信息，正文尚未就绪';
      }
      updateButtons();
    }
    bridge?.addEventListener('message',receive);
    const resize=new ResizeObserver(queueBounds);resize.observe(viewport);
    const modals=new MutationObserver(records=>{if(records.some(row=>row.target.nodeName==='DIALOG'))queueBounds();});modals.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
    addEventListener('resize',queueBounds);addEventListener('scroll',queueBounds,true);document.addEventListener('visibilitychange',queueBounds);
    function dispose(){if(disposed)return;post('close');disposed=true;clearInterval(poll);workbench?.dispose();clearPending();expand(false);resize.disconnect();modals.disconnect();bridge?.removeEventListener('message',receive);removeEventListener('resize',queueBounds);removeEventListener('scroll',queueBounds,true);document.removeEventListener('visibilitychange',queueBounds);}
    updateButtons();
    addEventListener('pagehide',dispose,{once:true});return {dispose};
  }
  globalThis.NebulaEmbeddedBrowserPanel={mount,getSites:()=>sites};
  const init=()=>document.querySelectorAll('[data-embedded-browser]').forEach(root=>mount(root));
  if(document.readyState==='loading')addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
