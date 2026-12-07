import {LocalAssistantApi} from '../../shared/LocalAssistantApi/LocalAssistantApi.js?v=7880b04b366674dc';
import {mcpParameters} from './McpParameters.js?v=7880b04b366674dc';
import {showToolResult} from '../../shared/ToolCatalog/ToolResult.js?v=7880b04b366674dc';

const states={queued:'已排队',running:'正在运行',completed:'已完成',failed:'执行失败',cancelled:'已取消',uncertain:'待核对'};
const running=new Set(['queued','running']);
const params=new URLSearchParams(location.search);
const focusServer=params.get('server');
const officeMime = {
  'nebula-document.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'nebula-document.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function temporaryConnectionError(error) {
  return error instanceof TypeError || error.name==='TimeoutError' ||
    [408, 429, 500, 502, 503, 504].includes(error.status);
}

function element(tag,text,className) {
  const node=document.createElement(tag);
  if(text!==undefined) node.textContent=text;
  if(className) node.className=className;
  return node;
}

function download(name,contents,type) {
  const url=URL.createObjectURL(new Blob([contents],{type}));
  const link=element('a');
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30_000);
}

function resultExcerpt(task, chunks, result) {
  if (task.server === 'public-page' && typeof result?.text === 'string') {
    return [result.title, '来源 ' + result.source_url, result.text].filter(Boolean).join('\n').slice(0, 2000);
  }
  if (task.server === 'matlab' && Array.isArray(result?.roots) && Array.isArray(result?.points)) {
    const roots = result.roots.map(({real, imag}) => imag ? real + (imag < 0 ? ' - ' : ' + ') + Math.abs(imag) + 'i' : String(real));
    const first = result.points.at(0)?.x;
    const last = result.points.at(-1)?.x;
    return ['来源 本机 MATLAB Engine', '多项式系数 ' + result.coefficients.join(', '),
      '根 ' + roots.join(', '), '在 [' + first + ', ' + last + '] 取样 ' + result.points.length + ' 点'].join('\n');
  }
  const text = chunks.filter(chunk => chunk?.type === 'text' && typeof chunk.text === 'string')
    .map(chunk => chunk.text).join('\n');
  return (text || (result ? JSON.stringify(result) : '')).slice(0, 2000);
}

export async function mountMcpWorkspace(root,reload,{signal,onResult,serverId,toolId,api=new LocalAssistantApi()}={}) {
  if (!document.querySelector('[data-mcp-style]')) {
    const link = element('link');
    link.rel = 'stylesheet';
    link.href = new URL('./McpWorkspace.css?v=7880b04b366674dc', import.meta.url).href;
    link.dataset.mcpStyle = '';
    document.head.append(link);
  }
  root.classList.add('mcp-workspace');
  const life=new AbortController();
  const status=element('p','正在确认本机连接…');
  status.setAttribute('role','status');
  const servers=element('section');
  const tasks=element('section');
  const result=element('section');
  const jobs=element('ol',undefined,'mcp-tasks');
  const details=element('div');
  const audit = element('details');
  const auditList = element('ol', undefined, 'mcp-tasks');
  audit.append(element('summary', '最近 100 次工具调用审计'), auditList);
  tasks.append(element('h2','任务与回执'),jobs);
  result.append(details);
  root.replaceChildren(status,servers,tasks,result,audit);
  let selected=onResult?null:params.get('task'), refreshTimer, pollInFlight, pollFailures=0, receiptVersion=0, objectUrls=[];
  let displayedReceipt;
  const connectionStatus=element('p');
  connectionStatus.setAttribute('role','status');
  const inputs = new Map();
  let account;
  const clearUrls=()=>{ for(const url of objectUrls) URL.revokeObjectURL(url); objectUrls=[]; };
  const dispose=()=>{life.abort();clearTimeout(refreshTimer);clearUrls();};
  window.addEventListener('pagehide',dispose,{once:true,signal:life.signal});
  if(signal?.aborted) { dispose(); return; }
  signal?.addEventListener('abort',dispose,{once:true,signal:life.signal});
  window.addEventListener('nebula:user',event=>{
    if(account && String(event.detail?.id||'')!==account) {
      dispose();
      root.textContent='账号已改变，请刷新页面。';
    }
  },{signal:life.signal});

  function call(path,{timeout,...options}={}) {
    const signal=timeout ? AbortSignal.any([life.signal,AbortSignal.timeout(timeout)]) : life.signal;
    return api.request('/mcp'+path,{signal,...options});
  }
  function command(path,data) { return call(path,{method:'POST',data}); }
  function control(label,action,feedback=status) {
    const button=element('button',label,'ds-button');
    button.type='button';
    button.onclick=async()=>{
      if(button.disabled||life.signal.aborted)return;
      button.disabled=true;
      try { await action(); }
      catch(error){ if(!life.signal.aborted)feedback.textContent=error.message; }
      finally {button.disabled=false;}
    };
    return button;
  }

  const stop = control('停止全部 MCP 操作', async () => {
    if (!confirm('停止当前账号排队或运行的 MCP 操作，并撤销包括长期许可在内的全部工具授权？')) return;
    await command('/stop-all', { confirmed: true });
    status.textContent = '已撤销全部授权并请求停止。被中断的写入会在回执中标为待核对。';
    await Promise.all([loadServers(), pollTasks()]);
  });
  root.insertBefore(stop, servers);
  tasks.prepend(connectionStatus);

  async function loadAudit() {
    const data = await call('/audit');
    if (life.signal.aborted) return;
    auditList.replaceChildren(...data.items.filter(item=>!serverId||item.server===serverId).map(item => {
      const date = new Date(item.at).toLocaleString('zh-CN');
      const outcome = states[item.outcome] || item.outcome;
      const row = element('li');
      row.append(element('span', item.server + ' / ' + item.tool + ' · ' + outcome),
        element('small', date + (item.durationMs == null ? '' : ' · ' + item.durationMs + ' ms')));
      if (item.argsHash) {
        const digest = element('details');
        digest.append(element('summary', '参数摘要'), element('code', item.argsHash));
        row.append(digest);
      }
      return row;
    }));
    if (!auditList.children.length) auditList.append(element('li', '还没有工具调用。'));
  }
  audit.addEventListener('toggle', () => {
    if (audit.open) loadAudit().catch(error => { auditList.textContent = error.message; });
  }, { signal:life.signal });

  function showTool(server,tool) {
    const block=element('article',undefined,'mcp-tool');
    block.append(element('h3',tool.title||tool.name),element('small',tool.name));
    if(tool.description)block.append(element('p',tool.description));
    const schema=element('details');
    schema.append(element('summary','查看参数定义'),element('pre',JSON.stringify(tool.inputSchema,null,2)));
    const actions=element('div',undefined,'settings-skill-actions');
    const remote=server.transport==='https';
    const effect=server.id === 'office' ? '生成可下载的文件' : tool.effect==='write'?'可能修改目标服务的数据':'登记为只读';
    block.append(element('p',effect),schema,actions);
    if(server.transport==='stdio')block.append(element('small','此程序沿用当前 Windows 用户权限。NEBULA 的进程限制不等于操作系统沙箱；外部程序可能自行联网。'));
    const revoke=control('撤销授权',async()=>{
      await command('/revoke',{server:server.id,tool:tool.name});
      status.textContent='已撤销此工具的授权。';
      await loadServers();
    });
    if(tool.authorized)actions.append(revoke);
    else {
      const modes=[['once','仅本次']];
      if(tool.effect==='read')modes.push(['session','当前会话 · 最长 2 小时']);
      if(tool.effect==='read'&&server.trustedBuiltin)modes.push(['always','长期允许此内置只读工具']);
      for(const [mode,label] of modes)actions.append(control(label,async()=>{
        if(!confirm('授权 '+tool.name+'：'+label+'。'+effect+'，执行前仍需核对参数。'))return;
        await command('/authorize',{server:server.id,tool:tool.name,confirmed:true,mode});
        status.textContent='授权已保存，可预览本次参数。';
        await loadServers();
      }));
    }
    const key = server.id + ':' + tool.name;
    const input = mcpParameters(server.id, tool.name, inputs.get(key));
    const preview=control('预览参数',async()=>{
      const args = input.read();
      if (!args) return;
      inputs.set(key, args);
      const draft=await command('/preview',{server:server.id,tool:tool.name,arguments:args});
      openPreview(server,draft);
    });
    preview.disabled=!tool.authorized || tool.cooldownSeconds > 0 || tool.available===false;
    if(tool.available===false)block.append(element('p',tool.unavailableReason||'工具依赖未就绪，请先核对安装指引。'));
    if (tool.cooldownSeconds > 0) block.append(element('p',
      '此服务连续三次执行失败，预计 ' + tool.cooldownSeconds + ' 秒后可重试。到时请重新读取。'));
    for (const field of input.form.elements) field.disabled = !tool.authorized || tool.available===false;
    const validation=element('p');validation.setAttribute('role','status');
    const update=()=>{
      const issue=input.issue();preview.disabled=!tool.authorized||tool.cooldownSeconds>0||tool.available===false||Boolean(issue);
      validation.textContent=tool.authorized&&tool.available!==false?issue:'';
    };
    input.form.addEventListener('input',update);input.form.addEventListener('change',update);update();
    if(remote)block.append(element('small','执行时会把确认卡内的参数发送给所选服务。'));
    block.append(input.form,validation,preview);
    return block;
  }

  function openPreview(server,draft) {
    const dialog=element('dialog',undefined,'ds-dialog mcp-preview');
    const feedback=element('p');
    feedback.setAttribute('role','status');
    async function accepted(task) {
      selected=task.id;
      if(!onResult){
        const url=new URL(location.href);
        url.searchParams.set('task',selected);
        history.replaceState(history.state,'',url);
      }
      dialog.close();
      status.textContent='已提交，执行状态和结果保存在本机任务中。';
      if (pollInFlight) await pollInFlight.catch(() => {});
      await pollTasks().catch(() => {});
      await loadServers();
    }
    const check=control('查询这次回执',async()=>{
      try {
        await accepted(await call('/tasks/'+encodeURIComponent(draft.id),{timeout:8000}));
      } catch(error) {
        if (error.status!==404) throw error;
        feedback.textContent='目前未查到回执。可继续查询，或在预览有效期内使用同一编号确认。';
      }
    },feedback);
    check.hidden=true;
    const apply=control('确认执行',async()=>{
      feedback.textContent='正在提交确认…';
      try {
        const task=await call('/confirm',{method:'POST',data:{id:draft.id,digest:draft.digest},timeout:8000});
        if(task.id!==draft.id) throw new TypeError('确认响应缺少回执。');
        await accepted(task);
      } catch(error) {
        if (!temporaryConnectionError(error)) throw error;
        feedback.textContent='确认响应中断。请先查询这次操作的回执。';
        check.hidden=false;
        apply.textContent='用同一编号确认';
      }
    },feedback);
    dialog.append(element('h2','核对 MCP 操作'),
      element('p',server.label+' · '+draft.tool+(draft.effect==='write'?' · 写入操作':' · 只读操作')),
      element('pre',JSON.stringify(draft.arguments,null,2)),
      feedback,control('关闭',()=>dialog.close()),check,apply);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    life.signal.addEventListener('abort',()=>dialog.remove(),{once:true});
    document.body.append(dialog);
    dialog.showModal();
  }

  async function loadServers() {
    const data=await call('');
    if(life.signal.aborted)return;
    const items=data.servers.filter(server=>!serverId||server.id===serverId)
      .sort((a,b)=>Number(b.id===focusServer)-Number(a.id===focusServer));
    servers.replaceChildren();
    if(data.configurationWarning)servers.append(element('p',data.configurationWarning));
    if(!data.available) {
      servers.append(element('p','此客户端需要已配置的 Python 和配套的 MCP 组件。'));
      return;
    }
    if(serverId&&!items.length)servers.append(element('p','此工具尚未登记或依赖未就绪，请在 MCP 管理中核对。'));
    for(const server of items) {
      const row=element('article',undefined,'mcp-server');
      const heading=element('header');
      const target=server.transport==='https'?server.target:'本机进程 · '+server.target;
      heading.append(element('h2',server.label),element('small',target));
      row.append(heading,control(server.connected?'重新读取工具':'连接并读取工具',async()=>{
        if(!confirm('连接 '+target+' 并读取工具目录？'))return;
        status.textContent='正在读取 '+server.label+' 的工具目录…';
        await command('/discover',{server:server.id,confirmed:true});
        await loadServers();
        status.textContent='工具目录已更新。';
      }));
      if(server.connected&&!server.tools.length) row.append(element('p','没有发现白名单内的工具。'));
      for(const tool of server.tools.filter(tool=>!toolId||tool.name===toolId))row.append(showTool(server,tool));
      servers.append(row);
    }
    if(!items.length&&!serverId)servers.append(element('p','这台电脑还没有登记 MCP 服务。'));
  }

  function showImage(item,container) {
    if(item.mimeType!=='image/png'||typeof item.data!=='string'||item.data.length>7_000_000||
       !item.data.startsWith('iVBORw0KGgo'))return;
    try {
      const bytes=Uint8Array.from(atob(item.data),character=>character.charCodeAt(0));
      const url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));
      objectUrls.push(url);
      const image=element('img');
      image.src=url;
      image.alt='MCP 工具返回的图像';
      const link=element('a','下载 PNG');
      link.href=url;
      link.download='mcp-result.png';
      container.append(image,link);
    } catch { container.append(element('p','图像内容无效。')); }
  }

  async function showReceipt(id) {
    const version=++receiptVersion;
    const task=await call('/tasks/'+encodeURIComponent(id),{timeout:8000}).catch(error=>{
      if(error.status===404)return null;
      throw error;
    });
    if(life.signal.aborted||version!==receiptVersion||id!==selected)return;
    if(task&&((serverId&&task.server!==serverId)||(toolId&&task.tool!==toolId))){
      selected=null;
      details.replaceChildren(element('p','此回执属于其他工具，请在任务中心查看。'));
      return;
    }
    displayedReceipt=task;
    clearUrls();
    if (!task) {
      details.replaceChildren(element('p','此回执已移除，或不属于当前账号。'));
      selected=null;
      return;
    }
    details.replaceChildren(element('h3',task.tool+' · '+(states[task.state]||task.state)));
    if(task.message)details.append(element('p',task.message));
    if(running.has(task.state)) {
      details.append(control('取消任务',async()=>{
        const stopped=await call('/tasks/'+encodeURIComponent(id),{method:'DELETE',data:{confirmed:false}});
        status.textContent=stopped.state==='cancelling'?'已请求取消。涉及写入时请核对原服务。':'任务已结束，请刷新回执。';
        await pollTasks();
      }));
    } else {
      details.append(control('移除本机回执',async()=>{
        if(!confirm('移除这个本机回执和结果文件？'))return;
        await call('/tasks/'+encodeURIComponent(id),{method:'DELETE',data:{confirmed:true}});
        selected=null;
        displayedReceipt=undefined;
        const url=new URL(location.href);
        url.searchParams.delete('task');
        history.replaceState(history.state,'',url);
        details.replaceChildren();
        clearUrls();
        await pollTasks();
      }));
    }
    const chunks=Array.isArray(task.result?.content)?task.result.content:[];
    if(task.result?._meta?.nebula?.truncated)details.append(element('p','回执超过 1 MiB，已保留可显示的文字，部分内容已省略。'));
    const value=task.result?.structuredContent;
    if(task.result){
      const presentation=element('div');
      showToolResult(presentation,value??{状态:states[task.state]||task.state},{
        logs:chunks.filter(chunk=>chunk?.type==='text'&&typeof chunk.text==='string').map(chunk=>chunk.text).join('\n'),
        graphic:host=>{for(const chunk of chunks)if(chunk?.type==='image')showImage(chunk,host);},
      });
      details.append(presentation);
    }
    if (task.state === 'completed' && task.server === 'office' && Object.hasOwn(officeMime, value?.name ?? '')) {
      const name = value.name;
      const file = chunks.find(chunk => chunk?.type === 'resource' &&
        chunk.resource?.uri === 'artifact://office/' + name && chunk.resource?.mimeType === officeMime[name]);
      if (typeof file?.resource.blob === 'string' && file.resource.blob.length <= 1_000_000) {
        details.append(control('下载 ' + name, () => {
          const bytes = Uint8Array.from(atob(file.resource.blob), character => character.charCodeAt(0));
          download(name, bytes, officeMime[name]);
        }));
      }
    }
    if (task.state === 'completed' && task.server === 'documents' && task.tool === 'read_document') {
      const text = chunks.find(chunk => chunk?.type === 'text')?.text;
      if (typeof text === 'string' && text.trim() && typeof value?.name === 'string') {
        if (value.truncated) details.append(element('p', '回执和导入只包含已读取的前 20000 字。'));
        details.append(control('保存为私人资料', async () => {
          if (!confirm('将当前读取到的文本保存在本机私人资料？可以稍后在资料页授权小研检索。')) return;
          await api.request('/documents', { method:'POST', signal:life.signal,
            data:{ title:[...value.name].slice(0, 100).join(''), text, authorized:false } });
          status.textContent = '已保存到本机私人资料。';
        }));
      }
    }
    if(onResult&&task.state==='completed') {
      const excerpt = resultExcerpt(task, chunks, value);
      if (excerpt) details.append(control('引用文字到小研', () => onResult(task, excerpt)));
    }
    if(value&&typeof value==='object') {
      const output=element('details');
      output.append(element('summary','查看结构化结果'),element('pre',JSON.stringify(value,null,2)));
      details.append(output,control('下载 JSON',()=>download('mcp-result.json',JSON.stringify(value,null,2),'application/json')));
      if(task.server==='matlab'&&typeof value.script==='string')
        details.append(control('下载 MATLAB 脚本',()=>download('worksheet.m',value.script,'text/plain')));
    }
  }

  function pollTasks() {
    if(pollInFlight)return pollInFlight;
    clearTimeout(refreshTimer);
    pollInFlight=(async()=>{
      const data=await call('/tasks',{timeout:8000});
      if(life.signal.aborted)return;
      jobs.replaceChildren();
      const items=data.items.filter(task=>(!serverId||task.server===serverId)&&(!toolId||task.tool===toolId));
      for(const task of items) {
        const row=element('li');
        const wait=task.state==='queued' ? ' · 已等待 '+Math.max(0,Math.floor((Date.now()-task.createdAt)/1000))+' 秒' : '';
        row.append(element('span',task.tool+' · '+(states[task.state]||task.state)+wait),
          control('查看',async()=>{selected=task.id;await showReceipt(task.id);}));
        jobs.append(row);
      }
      if(!jobs.childElementCount) jobs.append(element('li','还没有本机 MCP 回执。'));
      const summary = items.find(task => task.id === selected);
      if (selected && (displayedReceipt?.id !== selected ||
          displayedReceipt?.updatedAt !== summary?.updatedAt || displayedReceipt?.state !== summary?.state)) {
        await showReceipt(selected);
      }
      if(pollFailures)connectionStatus.textContent='连接已恢复，回执状态已更新。';
      pollFailures=0;
      if(items.some(task=>running.has(task.state))) schedulePoll(1600);
    })().catch(error=>{
      if(!life.signal.aborted&&temporaryConnectionError(error)) {
        const delay=Math.min(12000,1600 * 2 ** Math.min(pollFailures++,3));
        connectionStatus.textContent='暂时无法刷新回执，将在 '+Math.ceil(delay/1000)+' 秒后重试。';
        schedulePoll(delay);
        return;
      }
      if(!life.signal.aborted)connectionStatus.textContent=error.message;
      throw error;
    }).finally(()=>{pollInFlight=undefined;});
    return pollInFlight;
  }

  function schedulePoll(delay) {
    if(!life.signal.aborted) refreshTimer=setTimeout(()=>pollTasks().catch(()=>{}),delay);
  }

  const capability=await api.start();
  if(!capability.available) {
    stop.hidden = true;
    audit.hidden = true;
    status.textContent='请从已登录 NEBULA 的 Windows 本机入口打开 MCP 管理。';
    return;
  }
  account=api.account;
  if(life.signal.aborted)return;
  window.addEventListener('online',()=>pollTasks().catch(()=>{}),{signal:life.signal});
  reload.onclick=async()=>{
    try { await Promise.all([loadServers(),pollTasks(),audit.open ? loadAudit() : null]); status.textContent='已更新。'; }
    catch(error) { status.textContent=error.message; }
  };
  await Promise.all([loadServers().then(()=>{status.textContent='';}).catch(error=>{
    if(!life.signal.aborted)status.textContent=error.message;
  }),pollTasks().catch(()=>{})]);
}
