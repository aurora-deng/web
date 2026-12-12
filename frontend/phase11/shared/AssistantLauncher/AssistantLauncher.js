import { xiaoYanAvatar } from '../XiaoYan/XiaoYan.js?v=aaa21dfee9a5e099';
import { LocalAssistantApi } from '../LocalAssistantApi/LocalAssistantApi.js?v=aaa21dfee9a5e099';

const node=(tag,text='',className='')=>{const element=document.createElement(tag);element.textContent=text;if(className)element.className=className;return element;};
const defaultLoader=()=>import('../AssistantPanel/AssistantPanel.js?v=aaa21dfee9a5e099');

/** 导航只装载轻量入口；小研、语音和记忆模块在首次打开侧栏时才加载。 */
export function mountGlobalAssistant(navigation,{fullPage=false,loadAssistant=defaultLoader}={}){
  const button=node('button','','workspace-assistant');button.title='小研 · Alt+J';button.setAttribute('aria-label','打开小研');button.type='button';button.append(xiaoYanAvatar('xiaoyan-nav-portrait'));navigation.append(button);
  if(fullPage){button.onclick=()=>document.querySelector('#private-friend .assistant-composer textarea')?.focus();return;}
  button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','global-assistant-drawer');
  const drawer=node('aside','','assistant-drawer');drawer.id='global-assistant-drawer';drawer.hidden=true;drawer.setAttribute('aria-label','小研侧栏');drawer.setAttribute('role','dialog');drawer.setAttribute('aria-modal','true');document.body.append(drawer);
  let panel,starting,loading,shortcut='Alt+j',generation=0,shortcutGeneration=0,opened=false,disposed=false;
  const close=({fromHistory=false}={})=>{
    if(!fromHistory&&new URLSearchParams(location.search).get('drawer')==='agent'){
      if(history.state?.nebulaAgentDrawer)history.back();
      else{const url=new URL(location.href);url.searchParams.delete('drawer');history.replaceState(history.state,'',url);}
    }
    opened=false;++generation;drawer.hidden=true;button.setAttribute('aria-expanded','false');button.removeAttribute('aria-busy');
    if(!fromHistory)button.focus();
  };
  const load=()=>{
    if(!loading)loading=Promise.resolve().then(loadAssistant).catch(error=>{loading=undefined;throw error;});
    return loading;
  };
  const show=async({settings=false,fromHistory=false}={})=>{
    if(disposed)return;
    if(!fromHistory&&new URLSearchParams(location.search).get('drawer')!=='agent'){
      const url=new URL(location.href);url.searchParams.set('drawer','agent');
      history.pushState({...history.state,nebulaAgentDrawer:true},'',url);
    }
    if(!document.getElementById('nebula-assistant-style')){
      const css=node('link');css.id='nebula-assistant-style';css.rel='stylesheet';css.href='/phase11/shared/AssistantPanel/AssistantPanel.css?v=aaa21dfee9a5e099';document.head.append(css);
    }
    const current=++generation;opened=true;button.setAttribute('aria-expanded','true');button.setAttribute('aria-busy','true');
    try{
      const {AssistantPanel}=await load();
      if(disposed||!opened||current!==generation)return;
      if(!panel)panel=new AssistantPanel(drawer,{surface:'sidebar',close});
      const active=panel;drawer.hidden=false;
      if(!starting){
        const pending=Promise.resolve().then(()=>active.start());starting=pending;
        pending.finally(()=>{if(starting===pending)starting=undefined;}).catch(()=>{});
      }
      await starting;
      if(disposed||!opened||current!==generation||active!==panel)return;
      shortcut=panel.shortcut||shortcut;button.removeAttribute('aria-busy');
      if(settings){if(panel.web)panel.web.connections();else panel.tab('settings');}
      else drawer.querySelector('.assistant-composer textarea')?.focus();
    }catch{
      if(disposed||!opened||current!==generation)return;
      panel?.dispose();panel=undefined;starting=undefined;
      drawer.hidden=false;button.removeAttribute('aria-busy');
      const status=node('p','小研暂时未能加载，请关闭后重试。','assistant-status error');status.setAttribute('role','status');drawer.replaceChildren(status);
    }
  };
  const toggle=()=>opened?close():show();
  const onShortcut=event=>{if(typeof event.detail==='string')shortcut=event.detail;};
  const onSettings=()=>show({settings:true});
  const readShortcut=async()=>{
    const current=++shortcutGeneration;
    try{const api=new LocalAssistantApi();const result=await api.start();if(result.available){const settings=await api.request('/settings');if(!disposed&&current===shortcutGeneration)shortcut=settings.shortcut||'Alt+j';}}catch{}
  };
  const onUser=event=>{
    const owner=panel?.web?.owner||panel?.api.account;
    if(panel&&(!owner||String(event.detail?.id||'')!==String(owner))){
      panel.dispose();panel=undefined;starting=undefined;drawer.replaceChildren();close();
    }else if(opened&&!panel)close();
    readShortcut();
  };
  const onKey=event=>{
    const[modifier,key]=shortcut.toLowerCase().split('+');
    if(event.key.toLowerCase()===key&&(modifier==='alt'?event.altKey:event.ctrlKey)&&!event.shiftKey){event.preventDefault();toggle();}
    if(event.key==='Escape'&&opened){event.preventDefault();close();}
  };
  const onPop=()=>{
    if(new URLSearchParams(location.search).get('drawer')==='agent'){if(!opened)show({fromHistory:true});}
    else if(opened)close({fromHistory:true});
  };
  drawer.addEventListener('keydown',event=>{
    if(event.key!=='Tab')return;
    const candidates=[...drawer.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled)')].filter(element=>!element.hidden&&element.getClientRects().length);
    if(!candidates.length)return;
    const first=candidates[0],last=candidates.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  });
  const dispose=()=>{
    if(disposed)return;disposed=true;++shortcutGeneration;close({fromHistory:true});panel?.dispose();
    window.removeEventListener('nebula:assistant-shortcut',onShortcut);window.removeEventListener('nebula:assistant-settings',onSettings);window.removeEventListener('nebula:user',onUser);document.removeEventListener('keydown',onKey);
    window.removeEventListener('pagehide',dispose);
    window.removeEventListener('popstate',onPop);button.onclick=null;
  };
  button.onclick=toggle;window.addEventListener('nebula:assistant-shortcut',onShortcut);window.addEventListener('nebula:assistant-settings',onSettings);window.addEventListener('nebula:user',onUser);window.addEventListener('pagehide',dispose,{once:true});window.addEventListener('popstate',onPop);document.addEventListener('keydown',onKey);readShortcut();onPop();
  return dispose;
}
