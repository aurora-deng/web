import { enhanceSelect } from '../DesignSystem/Dropdown.js?v=19378cc96c58ecd8';

// Key 仅保存在当前页面模块内存；不进入 Cookie、Web Storage、URL 或本站服务器。
let connection={provider:'server',endpoint:'',model:'',key:''};
export function modelConnection(){return {...connection};}
export function resetModelConnection(){connection={provider:'server',endpoint:'',model:'',key:''};}
export function setModelConnection(value) {
  validateConnection(value);
  connection={...value};
}
const localHosts=['localhost','127.0.0.1','[::1]'];
export const openRouterFreeModel = Object.freeze({
  endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  model: 'openrouter/free',
});
const externalPresets = Object.freeze({
  deepseek: { label: 'DeepSeek', endpoint: 'https://api.deepseek.com/chat/completions', modelHint: '填写 DeepSeek 控制台中的模型 ID' },
  doubao: { label: '豆包 · 火山方舟', endpoint: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions', modelHint: '填写火山方舟控制台中的模型或接入点 ID' },
  openrouter: { label: 'OpenRouter 免费模型', ...openRouterFreeModel, modelHint: '使用 openrouter/free' },
});

export function restoreModelMode(mode, ollama) {
  resetModelConnection();
  if(mode==='ollama'&&ollama){
    const value={provider:'ollama',endpoint:ollama.endpoint,model:ollama.model,key:''};
    try { validateConnection(value); connection=value; } catch { /* Invalid browser preferences fall back to site models. */ }
  }else if(mode==='custom')connection.provider='custom';
}

export function validateConnection(value){
  if(value.provider==='server')return;
  if(!['custom','ollama'].includes(value.provider)||value.endpoint.length>2048)throw Error('无效的模型连接方式或地址。');
  if(typeof location!=='undefined'&&location.protocol!=='https:'&&!localHosts.includes(location.hostname))throw Error('请通过 HTTPS 页面或 Windows 本机入口设置模型连接。');
  const url=new URL(value.endpoint);
  const loopback=localHosts.includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||(!loopback&&url.protocol!=='https:')||!['https:','http:'].includes(url.protocol))throw Error('请输入有效的 HTTPS 接口地址。本机地址允许 HTTP，地址内请勿填写 Key。');
  if(value.provider==='ollama'&&(!loopback||!['/','/api/chat'].includes(url.pathname)))throw Error('Ollama 请填写本机地址，例如 http://127.0.0.1:11434。');
  if(!value.model.trim()||value.model.length>160||value.key.length>4096||/[\r\n]/.test(value.key))throw Error('请填写有效的模型 ID 和凭据。');
}

async function responseText(response, limit) {
  if (!response.body) return '';
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let text = '', bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > limit) {
        await reader.cancel();
        throw new Error('模型响应超过读取上限。');
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally { reader.releaseLock(); }
}

async function readOllamaStream(response, signal, onText, onFinish) {
  if (!response.body) throw Error('Ollama 没有返回响应流。');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '', answer = '', bytes = 0, finished = false;
  function consume(line) {
    if (!line.trim()) return;
    let event;
    try { event = JSON.parse(line); } catch { throw Error('Ollama 返回了无效的流事件。'); }
    if (event?.error) throw Error('Ollama 未完成本次回答，请检查本机模型状态。');
    const piece = event?.message?.content;
    if (typeof piece === 'string' && piece) {
      answer += piece;
      if (answer.length > 262144) throw Error('模型回答超过显示上限。');
      onText(answer);
    }
    if (event?.done === true) {
      finished = true;
      onFinish?.(event.done_reason);
    }
  }
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) {
        consume(pending + decoder.decode());
        break;
      }
      bytes += value.length;
      if (bytes > 4 * 1024 * 1024) throw Error('模型响应超过读取上限。');
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        consume(line);
        if (finished) break;
      }
      if (!finished && pending.length > 262144) throw Error('Ollama 流事件过长。');
    }
    if (!finished) throw Error('模型连接提前关闭，未收到生成结束信号。');
    return answer;
  } finally {
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readCompatibleStream(response, signal, onText, onFinish) {
  if (!response.body) throw Error('协作模型没有返回响应流。');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '', data = [], eventSize = 0, answer = '', bytes = 0, finished = false, finishReason;
  function consume(line) {
    line = line.replace(/\r$/, '');
    if (line.startsWith('data:')) {
      eventSize += line.length;
      if (eventSize > 262144) throw Error('协作模型流事件过长。');
      data.push(line.slice(5).replace(/^ /, ''));
    } else if (!line && data.length) {
      const event = data.join('\n');
      data = []; eventSize = 0;
      if (event === '[DONE]') { finished = true; return; }
      const chunk = JSON.parse(event);
      if (chunk.error) throw Error('协作模型未完成本次回复。');
      const delta = chunk.choices?.[0];
      if (delta?.finish_reason === 'error') throw Error('协作模型未完成本次回复。');
      if (delta?.finish_reason) finishReason = delta.finish_reason;
      if (typeof delta?.delta?.content === 'string' && delta.delta.content) {
        answer += delta.delta.content;
        if (answer.length > 65536) throw Error('协作模型回答超过显示上限。');
        onText(answer);
      }
    }
  }
  try {
    while (!finished) {
      const {value, done} = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      bytes += value.length;
      if (bytes > 4 * 1024 * 1024) throw Error('协作模型响应超过读取上限。');
      const lines = (pending + decoder.decode(value, {stream:true})).split('\n');
      pending = lines.pop();
      if (pending.length > 262144) throw Error('协作模型流事件过长。');
      for (const line of lines) {
        consume(line);
        if (finished) break;
      }
    }
    if (!finished) throw Error('连接提前关闭，已收到的回答仍可查看。');
    onFinish?.(finishReason);
    return answer;
  } finally {
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** 自带 API 由浏览器直接连接，不让服务器成为任意网络代理；服务商须允许本站 Origin 的 CORS。 */
export async function requestOwnModel(value,messages,{signal,maxTokens=1024,onText,onFinish,streamCompatible=false,ollamaFormat}={}){
  validateConnection(value);
  const native=value.provider==='ollama';
  const target=native?new URL('/api/chat',value.endpoint).href:value.endpoint;
  const headers={'Content-Type':'application/json'};if(!native&&value.key)headers.Authorization='Bearer '+value.key;
  const stream=(native||streamCompatible)&&typeof onText==='function';
  const limits=native?{think:false,keep_alive:'30m',options:{num_predict:maxTokens,num_ctx:8192}}:{max_tokens:maxTokens};
  const response=await fetch(target,{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal,headers,
    body:JSON.stringify({model:value.model,messages,stream,...limits,format:native?ollamaFormat:undefined})});
  if(!response.ok){
    if([400,413].includes(response.status)){
      const data=await responseText(response,4096).then(JSON.parse).catch(()=>null);
      signal?.throwIfAborted();
      const code=data?.error?.code ?? data?.code;
      if(['context_length_exceeded','context_window_exceeded','max_context_length_exceeded'].includes(code)){
        const error=new Error('当前模型的上下文容量不足。');
        error.code='context_length_exceeded';
        throw error;
      }
    }
    throw Error(`模型服务返回 HTTP ${response.status}，请检查地址、Key、模型权限与额度。`);
  }
  let reply;
  if(stream&&native) reply=await readOllamaStream(response,signal,onText,onFinish);
  else if(stream && response.headers.get('Content-Type')?.toLowerCase().startsWith('text/event-stream'))
    reply=await readCompatibleStream(response,signal,onText,onFinish);
  else {
    const text=await responseText(response,262144);
    let data;try{data=JSON.parse(text);}catch{throw Error('接口未返回有效 JSON，请确认使用 Chat Completions 兼容协议。');}
    reply=native?data?.message?.content:data?.choices?.[0]?.message?.content;
    onFinish?.(native?data?.done_reason:data?.choices?.[0]?.finish_reason);
  }
  if(typeof reply!=='string'||!reply.trim())throw Error('连接到了接口，但未收到有效模型回答，不能判定连接成功。');return reply;
}
export const defaultOllamaEndpoint = 'http://127.0.0.1:11434';

export async function discoverOllamaModels({signal,endpoint=defaultOllamaEndpoint} = {}) {
  validateConnection({provider:'ollama',endpoint,model:'discovery',key:''});
  const response = await fetch(new URL('/api/tags',endpoint).href, {
    credentials:'omit', referrerPolicy:'no-referrer', redirect:'error', cache:'no-store', signal,
  });
  if (!response.ok) throw new Error('Ollama 没有返回可用的模型清单。');
  const data = JSON.parse(await responseText(response, 256 * 1024));
  if (!Array.isArray(data?.models)) throw new Error('Ollama 模型清单格式无效。');
  return [...new Set(data.models.map(row => row?.name).filter(name =>
    typeof name === 'string' && name.trim() && name.length <= 160 && !/[\r\n]/.test(name)
  ))].slice(0,64);
}

export function openModelConnection({testServer,onChange=()=>{},serverModels=[],serverModel=''}={}){
  const dialog=document.createElement('dialog');dialog.className='model-connection';
  dialog.innerHTML='<header><h2>小研的模型连接</h2><button type=button data-close aria-label="关闭模型连接">×</button></header><form><label>连接方式<select name=provider><option value=server>本站模型 · Linux</option><option value=ollama>本机 Ollama · 浏览器直连</option><option value=custom>自带 API · OpenAI 兼容</option></select></label><label data-server>选择本站模型<select name=serverModel aria-label="检测的本站模型"></select></label><section data-custom hidden><label>接口地址<input name=endpoint type=url maxlength=2048></label><label>模型 ID<input name=model maxlength=160></label><label data-key>API Key<input name=key type=password autocomplete=new-password maxlength=4096 placeholder="仅保留在当前页面内存"></label></section><p data-route></p><label><input name=consent type=checkbox>我了解当前连接的数据流向。测试会发送固定的简短文本，外部服务商可能计费。</label><p role=status aria-live=polite></p><footer><button type=button data-test>测试连接</button><button type=submit>使用此连接</button></footer></form>';
  const presetLabel=document.createElement('label'), presetSelect=document.createElement('select');
  presetLabel.append('接口预设',presetSelect);
  presetSelect.append(new Option('手动填写',''));
  for(const [id,preset] of Object.entries(externalPresets))presetSelect.append(new Option(preset.label,id));
  dialog.querySelector('[data-custom]').prepend(presetLabel);
  const style=document.querySelector('[data-model-connection-css]');if(!style){const css=document.createElement('link');css.rel='stylesheet';css.href='/phase11/shared/ModelConnection/ModelConnection.css?v=19378cc96c58ecd8';css.dataset.modelConnectionCss='';document.head.append(css);}
  document.body.append(dialog);const form=dialog.querySelector('form'),status=dialog.querySelector('[role=status]'),f=name=>form.elements.namedItem(name);let tested='',controller;
  for(const name of ['provider','endpoint','model','key'])f(name).value=connection[name];
  for(const model of serverModels)f('serverModel').append(new Option(`${model.display_name || model.name} · ${model.runtime}`,String(model.accountId)));
  if(!serverModels.length)f('serverModel').append(new Option('未发现可用的本站模型',''));
  if(serverModels.some(model=>String(model.accountId)===serverModel))f('serverModel').value=serverModel;
  enhanceSelect(f('provider'), '连接方式');
  enhanceSelect(f('serverModel'), '本站模型');
  const refreshPreset = enhanceSelect(presetSelect, '接口预设');
  const payload=()=>({provider:f('provider').value,endpoint:f('endpoint').value.trim(),model:f('model').value.trim(),
    key:f('provider').value==='custom'?f('key').value:'',serverModel:f('serverModel').value});
  const signature=v=>JSON.stringify(v);
  const update=()=>{
    const mode=f('provider').value;
    dialog.querySelector('[data-server]').hidden=mode!=='server';
    dialog.querySelector('[data-custom]').hidden=mode==='server';
    dialog.querySelector('[data-key]').hidden=mode!=='custom';
    presetLabel.hidden=mode!=='custom';
    presetSelect.value=Object.keys(externalPresets).find(id=>externalPresets[id].endpoint===f('endpoint').value.trim())||'';
    refreshPreset();
    const preset=mode==='custom'?externalPresets[presetSelect.value]:null;
    f('endpoint').placeholder=mode==='ollama'?'http://127.0.0.1:11434':'https://provider.example/v1/chat/completions';
    f('model').placeholder=mode==='ollama'?'填写 ollama list 中的模型 ID':preset?.modelHint||'填写服务商提供的 model ID';
    dialog.querySelector('[data-route]').textContent={server:'输入和当前上下文发给本站 Linux 模型。',ollama:'浏览器直接连接本机 Ollama。若连接被浏览器拒绝，请检查 Ollama 的来源白名单。',custom:'输入、当前上下文和 Key 直接发给所填服务商。Key 只在当前页面内存保留。'}[mode];
    tested='';status.textContent='';
  };
  presetSelect.oninput=event=>{
    event.stopPropagation();
    const preset=externalPresets[presetSelect.value];
    const endpoint=preset?.endpoint||'';
    if(endpoint!==f('endpoint').value.trim()){
      controller?.abort();
      f('endpoint').value=endpoint;f('key').value='';f('model').value=preset?.model||'';f('consent').checked=false;
    }
    update();
  };
  form.oninput=update;update();
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{controller?.abort();f('key').value='';dialog.remove();},{once:true});
  dialog.querySelector('[data-test]').onclick=async()=>{const button=dialog.querySelector('[data-test]');try{
    if(!f('consent').checked)throw Error('请先确认非保密信息提示。');const value=payload();validateConnection(value);controller=new AbortController();button.disabled=true;status.textContent='正在测试真实连接…';const start=performance.now();
    const timeout=setTimeout(()=>controller.abort(),120000);let reply;try{reply=value.provider==='server'?await testServer?.(controller.signal,value.serverModel):await requestOwnModel(value,[{role:'user',content:'Reply briefly with OK.'}],{signal:controller.signal,maxTokens:8});}finally{clearTimeout(timeout);}
    if(signature(payload())!==signature(value))throw Error('测试期间连接已修改，请重新检测。');
    if(!reply)throw Error('未收到模型响应。');tested=signature(value);status.textContent=`连接成功 · ${Math.round(performance.now()-start)} ms · ${String(reply).slice(0,80)}`;
  }catch(e){tested='';status.textContent=e.name==='TypeError'?'无法连接：检查网络、CORS、HTTPS 证书或浏览器对本地网络的访问限制。':e.name==='AbortError'?'测试已取消或超时，未确认连接成功。':e.message;}finally{button.disabled=false;}};
  form.onsubmit=e=>{e.preventDefault();try{const value=payload();if(!f('consent').checked)throw Error('请先确认非保密信息提示。');validateConnection(value);if(tested!==signature(value))throw Error('请先测试当前连接并确认成功。');connection=value;onChange(value);dialog.close();}catch(error){status.textContent=error.message;}};
  dialog.showModal();return dialog;
}
