import {companionSession} from '../ClientBootstrap/ClientBootstrap.js?v=aaa21dfee9a5e099';
let ephemeral;
export async function deviceIdentity() {
  const session=await companionSession().catch(()=>({available:false}));
  if(session.authenticated && /^[a-f0-9]{64}$/.test(session.deviceId||''))
    return {deviceId:session.deviceId,deviceClass:'pc',deviceLabel:'NEBULA 桌面'};
  let id;
  try{id=localStorage.getItem('nebula.device.id');}catch{}
  if(!/^[a-f0-9]{64}$/.test(id||'')) {
    ephemeral ||= Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');id=ephemeral;
    try{localStorage.setItem('nebula.device.id',id);}catch{}
  }
  const mobile=typeof navigator!=='undefined' && (navigator.userAgentData?.mobile || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent||''));
  return {deviceId:id,deviceClass:mobile?'mobile':'pc',deviceLabel:mobile?'手机或平板网页':'电脑网页'};
}
let noticeShown=false;
let watchedApi,timer,interacted=false;
export function watchAccountDevice(api) {
  if(typeof window==='undefined'||typeof document==='undefined'||typeof document.addEventListener!=='function')return;
  watchedApi=api;if(timer)return;
  const activity=()=>{interacted=true;};
  document.addEventListener('pointerdown',activity,{passive:true});document.addEventListener('keydown',activity);
  let busy=false;
  timer=setInterval(async()=>{
    if(busy||noticeShown)return;busy=true;
    try{
      await watchedApi.request('/api/me');
      if(interacted&&!document.hidden&&watchedApi.csrf){interacted=false;await watchedApi.request('/api/me/devices/activity',{method:'POST',data:{}});}
    }catch(error){if(error.status===401){clearInterval(timer);timer=null;}}
    finally{busy=false;}
  },5000);
  window.addEventListener('pagehide',()=>{clearInterval(timer);timer=null;document.removeEventListener('pointerdown',activity);document.removeEventListener('keydown',activity);},{once:true});
}
export function showDeviceReplacement(reason) {
  if(noticeShown || typeof document==='undefined' || !['device_replaced','device_signed_out'].includes(reason))return;
  noticeShown=true;
  const box=document.createElement('dialog');box.setAttribute('aria-label','设备已下线');
  const title=document.createElement('h2');title.textContent='本设备已下线';
  const message=document.createElement('p');message.textContent=reason==='device_replaced'
    ?'同类设备登录名额已用满，新的登录已替换本设备。未发送的草稿仍保留在本机。'
    :'本设备已从账号设备列表下线。未发送的草稿仍保留在本机。';
  const button=document.createElement('button');button.className='ds-button';button.textContent='重新登录';
  button.addEventListener('click',()=>location.assign('/login'));
  box.append(title,message,button);document.body.append(box);box.showModal();
  window.dispatchEvent(new CustomEvent('nebula:device-signed-out',{detail:{reason}}));
}
