import { defaultOllamaEndpoint, requestOwnModel, validateConnection } from '../../shared/ModelConnection/ModelConnection.js?v=e1e72cb8b0c27f60';
import { modelConnectionValue,readModelRegistry,saveModelConnection,sealModelKey,setModelDefault } from '../../shared/ModelConnection/ModelRegistryClient.js?v=e1e72cb8b0c27f60';
import { enhanceSelect } from '../../shared/DesignSystem/Dropdown.js?v=e1e72cb8b0c27f60';

function element(tag,text) {
  const item=document.createElement(tag);
  if(text!==undefined)item.textContent=text;
  return item;
}

function control(label,feedback,action,variant='secondary') {
  const button=element('button',label);
  button.type='button';
  button.className='ds-button';
  button.dataset.variant=variant;
  button.onclick=async()=>{
    button.disabled=true;
    try { await action(); }
    catch(error) { feedback.textContent=error.message; }
    finally {button.disabled=false;}
  };
  return button;
}

export async function mountModelRegistry(host,api,siteModels,signal) {
  const status=element('p','正在读取账号的模型登记…');
  const rows=element('ul');
  rows.className='settings-directory';
  status.setAttribute('role','status');
  const add=control('添加模型',status,()=>edit(), 'primary');
  host.append(element('h3','我的模型连接'),status,rows,add);
  add.disabled=true;
  let registry;

  function render() {
    rows.replaceChildren();
    const assigned=registry.defaultConnection || (registry.defaultAccount==='0' ? '' : registry.defaultAccount);
    const items=[
      ...siteModels.map(item=>({key:String(item.accountId),label:item.display_name || item.name,
        target:{accountId:String(item.accountId)}})),
      ...registry.connections.map(entry=>({key:entry.id,label:entry.displayName,entry,target:{connectionId:entry.id}})),
    ];
    const defaultKey=assigned || (siteModels.length ? String(siteModels[0].accountId) : '');
    for (const item of items) {
      const row=element('li');
      const active=item.key===defaultKey;
      row.append(element('strong',item.label),element('small',active ? '默认模型' : item.entry ? '个人模型连接' : '本站模型'));
      const actions=element('div');
      actions.className='settings-skill-actions';
      if (item.entry) actions.append(control('编辑',status,()=>edit(item.entry)));
      const use=control('设为默认',status,async()=>{
        await setModelDefault(api,item.target,signal);
        await refresh('默认模型已保存。');
      });
      use.disabled=active;
      actions.append(use);
      row.append(actions);
      rows.append(row);
    }
    if (!items.length) rows.append(element('li','还没有可用连接。'));
    add.disabled=false;
  }

  async function refresh(message='') {
    registry=await readModelRegistry(api,signal);
    if(signal.aborted)return;
    render();
    status.textContent=message;
  }

  function edit(entry) {
    const dialog=element('dialog');
    dialog.className='ds-dialog';
    const form=element('form');
    const message=element('p');
    message.setAttribute('role','status');
    const close=control('关闭',message,()=>dialog.close());
    const identifier=entry?.id ?? crypto.randomUUID();
    form.innerHTML='<label>来源<select name="source"><option value="custom">自定义 HTTPS API</option><option value="ollama">本机 Ollama</option></select></label><label>显示名<input name="displayName" maxlength="80" required></label><label>模型 ID<input name="modelId" maxlength="160" required></label><label>连接地址<input name="endpoint" type="url" maxlength="2048" required></label><label data-key>API Key<input name="key" type="password" maxlength="4096" autocomplete="new-password"></label><label><input name="consent" type="checkbox">同意向填入的模型发送固定的连接测试文本</label>';
    const input=name=>form.elements.namedItem(name);
    input('source').value=entry?.source ?? 'custom';
    input('displayName').value=entry?.displayName ?? '';
    input('modelId').value=entry?.modelId ?? '';
    input('endpoint').value=entry?.endpoint ?? '';
    input('key').placeholder=entry?.secretRef ? '留空保留当前连接的 Key' : '当前设备加密保存';
    let prepared;
    const sync=()=>{
      const ollama=input('source').value==='ollama';
      input('key').closest('label').hidden=ollama;
      if(ollama&&!input('endpoint').value)input('endpoint').value=defaultOllamaEndpoint;
    };
    input('source').addEventListener('change',sync);
    enhanceSelect(input('source'),'模型来源');
    sync();
    function payload() {
      const source=input('source').value;
      const endpoint=new URL(input('endpoint').value.trim()).href;
      const modelId=input('modelId').value.trim();
      const changed=source!==entry?.source||endpoint!==entry?.endpoint||modelId!==entry?.modelId;
      const secretRef=!changed&&source==='custom' ? entry?.secretRef ?? '' : '';
      const data={id:identifier,source,endpoint,modelId,displayName:input('displayName').value.trim(),secretRef,
        version:entry?.version ?? '0'};
      if (!data.displayName)throw new Error('请输入模型显示名。');
      if (entry?.secretRef && changed && source==='custom' && !input('key').value)
        throw new Error('连接地址或模型 ID 发生变化，请重新填写 Key。');
      validateConnection({provider:source,endpoint,model:modelId,key:source==='custom' ? input('key').value : ''});
      return data;
    }
    const test=control('测试连接',message,async()=>{
      if (!form.reportValidity() || !input('consent').checked) return void (message.textContent='请核对连接参数并确认发送测试文本。');
      const data=payload();
      const entered=data.source==='custom' ? input('key').value : '';
      const value=entered ? {provider:data.source,endpoint:data.endpoint,model:data.modelId,key:entered}
        : await modelConnectionValue(api.user.id,data);
      message.textContent='正在测试连接…';
      const answer=await requestOwnModel(value,[{role:'user',content:'Reply with OK.'}],
        {maxTokens:8,signal:AbortSignal.any([signal,AbortSignal.timeout(20_000)])});
      if (!answer?.trim()) throw new Error('模型未返回有效回答。');
      message.textContent='已收到模型测试回复。';
    });
    const save=element('button','保存');
    save.type='submit';
    save.className='ds-button ds-primary';
    form.addEventListener('input',()=>{prepared=null;});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(save.disabled)return;
      save.disabled=true;
      try {
        if(!prepared){
          const data=payload();
          const entered=data.source==='custom' ? input('key').value : '';
          if(entered){
            data.secretRef=crypto.randomUUID();
            await sealModelKey(api.user.id,data,entered);
          }
          prepared=data;
        }
        await saveModelConnection(api,prepared,signal);
        dialog.close();
        await refresh('模型连接已保存。');
      } catch(error) {message.textContent=error.message;}
      finally {save.disabled=false;}
    };
    form.append(message,close,test,save);
    dialog.append(element('h2',entry ? '编辑模型' : '添加模型'),form);
    dialog.addEventListener('close',()=>{input('key').value='';dialog.remove();},{once:true});
    signal.addEventListener('abort',()=>{if(dialog.open)dialog.close();},{once:true});
    document.body.append(dialog);
    dialog.showModal();
  }

  try { await refresh(); } catch(error) { if(!signal.aborted)status.textContent=error.message; }
}
