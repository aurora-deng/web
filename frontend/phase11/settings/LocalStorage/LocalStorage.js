import {companionSession} from '../../shared/ClientBootstrap/ClientBootstrap.js?v=e1e72cb8b0c27f60';
import {LocalAssistantApi} from '../../shared/LocalAssistantApi/LocalAssistantApi.js?v=e1e72cb8b0c27f60';

export const storageSessionAvailable=session=>session?.available===true&&session.authenticated===true&&/^[0-9]{1,24}$/.test(String(session.accountId||''));

/** No title, path or native request is created on an ordinary website. */
export async function mountLocalStorage(host) {
  if(!host)return;
  const session=await companionSession().catch(()=>({available:false}));
  if(!storageSessionAvailable(session))return;
  const api=new LocalAssistantApi();api.session=session;api.account=String(session.accountId);
  const title=document.createElement('h3');title.textContent='本机存储';
  const note=document.createElement('p');note.textContent='当前沿用已有位置。对话、索引和语音设置共用原数据库，分类迁移尚未开放。';
  const button=document.createElement('button');button.type='button';button.className='ds-button';button.textContent='刷新存储状态';
  const status=document.createElement('p');status.setAttribute('role','status');
  const locations=document.createElement('dl');host.replaceChildren(title,note,button,status,locations);
  button.onclick=async()=>{
    if(button.disabled)return;button.disabled=true;
    try{
      const state=await api.request('/storage');locations.replaceChildren();
      for(const location of Array.isArray(state.locations)?state.locations:[]){
        const label=document.createElement('dt');label.textContent=location.label;
        const value=document.createElement('dd');value.textContent=location.path+(location.exists?'':' · 尚无数据或暂不可达');
        value.style.overflowWrap='anywhere';locations.append(label,value);
      }
      status.textContent=state.readOnly?'原位置暂不可达，已暂停本机写入。请连接原磁盘后刷新。':'模型由 Ollama 管理；阅读数据目前保存在当前浏览器。';
    }catch(error){status.textContent=error.message;}
    finally{button.disabled=false;}
  };
  button.click();
}
