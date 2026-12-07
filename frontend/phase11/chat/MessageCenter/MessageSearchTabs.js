import {contactsApi} from '../../contacts/ContactsApi/ContactsApi.js?v=b027d982e87f8a43';
import {treeApi} from '../../tree/TreeApi/TreeApi.js?v=b027d982e87f8a43';
import {messageIsVisible} from '../MessageVisibility/MessageVisibility.js?v=b027d982e87f8a43';
const node=(tag,text)=>{const value=document.createElement(tag);if(text!==undefined)value.textContent=text;return value;};

export function mountMessageSearchTabs({$,state,history,actions,runtime}){
  const form=$('#search-form'),results=$('#search-results'),status=$('#search-status'),tabs=node('nav');tabs.className='v5-message-search-tabs';tabs.setAttribute('aria-label','搜索内容类型');form.after(tabs);
  let kind='messages',request,serial=0;
  const names={messages:'消息',files:'文件',contacts:'联系人',tree:'神树'};
  function choose(value){kind=value;serial++;request?.abort();state.search.controller?.abort();state.search.version++;
    for(const button of tabs.children)button.setAttribute('aria-pressed',String(button.dataset.kind===kind));
    form.elements.scope.disabled=kind!=='messages';$('#search-mentions').hidden=kind!=='messages';results.replaceChildren();$('#search-more').disabled=true;
    status.textContent=kind==='files'?'只查当前会话已同步消息的附件文件名，不含附件正文。':kind==='tree'?'只搜索当前可公开访问的故事。':'';
  }
  for(const [value,title]of Object.entries(names)){const button=node('button',title);button.type='button';button.dataset.kind=value;button.setAttribute('aria-pressed',String(value===kind));button.onclick=()=>{choose(value);if(form.elements.query.value.trim())form.requestSubmit();};tabs.append(button);}
  async function search(){
    const q=form.elements.query.value.trim(),owner=state.me?.id,revision=++serial;if(!q||!owner)return;
    request?.abort();request=new AbortController();const signal=AbortSignal.any([request.signal,runtime.lifecycle.signal]);
    results.replaceChildren();$('#search-more').disabled=true;status.textContent='正在搜索…';
    try{
      let items=[];
      if(kind==='contacts'){
        if(!state.capabilities?.userSearch)throw Error('当前服务尚未提供联系人搜索。');
        const page=await actions.api(contactsApi.getUsersSearch({},new URLSearchParams({q,limit:'20'})),{signal});
        items=(page.items||[]).map(user=>({text:user.remark||user.displayName||user.username,url:'/me?user='+encodeURIComponent(user.id)}));
      }else if(kind==='tree'){
        const page=await actions.api(treeApi.getTreePosts({},new URLSearchParams({q,publicOnly:'true',limit:'20'})),{signal});
        items=(page.posts||[]).map(post=>({text:post.title||post.body?.slice(0,160)||'公开故事',url:'/community?post='+encodeURIComponent(post.id)+'#feed'}));
      }else{
        const query=q.toLocaleLowerCase();
        for(const message of history.messages||[]){
          if(!messageIsVisible(owner,message)||message.state==='recalled')continue;
          for(const file of message.attachments||[]){
            if(!String(file.name||file.filename||'').toLocaleLowerCase().includes(query))continue;
            if(!file.url&&!file.fileId&&!file.id)continue;
            let url;try{url=new URL(file.url||('/api/files/'+encodeURIComponent(file.fileId||file.id)),location.href);if(url.origin!==location.origin||!['http:','https:'].includes(url.protocol))continue;}catch{continue;}
            items.push({text:file.name||file.filename,url:url.pathname+url.search});
          }
        }
      }
      if(signal.aborted||revision!==serial||state.me?.id!==owner)return;
      for(const item of items){const row=node('li'),link=node('a',item.text);link.href=item.url;row.append(link);results.append(row);}
      status.textContent=kind==='files'?`当前会话已同步附件中找到 ${items.length} 项；未加载的历史与附件正文不在本次范围。`:
        items.length?`显示 ${items.length} 项；可细化关键词继续查找。`:'当前可搜索范围内没有匹配结果。';
    }catch(error){if(!signal.aborted&&revision===serial)status.textContent=error.message;}
  }
  form.addEventListener('submit',event=>{if(kind==='messages')return;event.preventDefault();event.stopImmediatePropagation();void search();},{capture:true,signal:runtime.lifecycle.signal});
  return {dispose(){request?.abort();serial++;}};
}
