function verified(value) {
  if(!value||!/^(0|[1-9][0-9]{0,18})$/.test(value.revision)||!['dark','light'].includes(value.theme)||typeof value.reducedMotion!=='boolean')
    throw new TypeError('账号外观设置格式无效，请稍后重新读取。');
  return {revision:value.revision,theme:value.theme,reducedMotion:value.reducedMotion};
}
/** Local paths, model credentials and private histories never enter this DTO. */
export class AccountAppearance {
  constructor(api){this.api=api;this.saved=null;this.uncertain=false;}
  async load(){const value=verified(await this.api.request('/api/me/preferences'));this.saved=value;this.uncertain=false;return value;}
  async save(value){
    if(!this.saved||this.uncertain)throw new Error('请先刷新账号设置，核对上次保存结果。');
    const body=verified({revision:this.saved.revision,theme:value.theme,reducedMotion:value.reducedMotion});
    const wire={...body,reducedMotion:String(body.reducedMotion)};
    try {const saved=verified(await this.api.request('/api/me/preferences',{method:'PATCH',data:wire}));this.saved=saved;return saved;}
    catch(error){if(error.uncertain)this.uncertain=true;throw error;}
  }
}

export function mountAccountAppearance(host,api,readCurrent,applySaved) {
  if(!host)return;
  const service=new AccountAppearance(api);
  const heading=document.createElement('h3');heading.textContent='账号外观同步';
  const note=document.createElement('p');note.textContent='只同步主题与神树动效偏好。私人对话、文件位置和模型密钥留在本机。';
  const status=document.createElement('p');status.setAttribute('role','status');
  const controls=document.createElement('div');controls.className='settings-skill-actions';
  const reload=document.createElement('button');const save=document.createElement('button');const restore=document.createElement('button');
  for(const button of [reload,save,restore]){button.type='button';button.className='ds-button';controls.append(button);}
  reload.textContent='刷新账号设置';save.textContent='将当前外观存到账号';restore.textContent='恢复账号外观';
  host.replaceChildren(heading,note,controls,status);
  async function run(action){
    if(reload.disabled)return;
    for(const button of [reload,save,restore])button.disabled=true;
    try{await action();}
    catch(error){status.textContent=error.status===409?'账号设置已在另一设备修改，请先刷新，再决定保存或恢复。':error.uncertain?'保存结果尚未确认，请先刷新账号设置。':error.message;}
    finally{reload.disabled=false;save.disabled=!service.saved||service.uncertain;restore.disabled=!service.saved||service.saved.revision==='0';}
  }
  reload.onclick=()=>run(async()=>{await service.load();status.textContent='已读取账号设置；当前页面外观保持不变。';});
  save.onclick=()=>run(async()=>{await service.save(readCurrent());status.textContent='外观已保存到账号，其他设备可在这里恢复。';});
  restore.onclick=()=>run(async()=>{applySaved(await service.load());status.textContent='已应用账号保存的外观。';});
  reload.click();
}
