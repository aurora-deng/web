import {treeCard} from './TreeCard/TreeCard.js?v=b027d982e87f8a43';
const node=(tag,text,className)=>{const value=document.createElement(tag);if(text!==undefined)value.textContent=text;if(className)value.className=className;return value;};
export function mountWishReference({account,form,editor,share,shareForm}) {
  const compose=new URLSearchParams(location.search).get('compose')==='1';
  const main=document.querySelector('.wish-workspace'),tree=document.getElementById('wish-tree-view'),list=document.getElementById('wish-list');
  const layout=node('div',undefined,'v5-wish-layout');tree.before(layout);layout.append(tree,list);
  const safety=node('p','♧ 你的愿望默认仅自己可见。只有逐条预览并确认公开，才会进入广场与神树。','v5-note');layout.before(safety);
  const choices=node('fieldset',undefined,'v5-wish-visibility');choices.innerHTML='<legend>这张牌谁能看</legend><label><input type="radio" name="shareAfterSave" value="private" checked>先只留在我的许愿树上</label><label><input type="radio" name="shareAfterSave" value="public">保存后预览，确认公开到广场并挂上神树</label><p>不选公开的话，这张牌不会被任何人看到。公开前还有一次确认。</p>';
  form.querySelector('footer').before(choices);
  const counter=node('small','','v5-wish-counter');form.elements.body.after(counter);
  const draftStatus=node('p','','v5-wish-draft-status');draftStatus.setAttribute('role','status');form.querySelector('footer').before(draftStatus);
  const saveDraft=node('button','存为草稿');saveDraft.type='button';form.querySelector('footer').prepend(saveDraft);
  const key=()=>{const owner=account()?.id;if(!owner)throw new Error('登录后可保存本机草稿');return 'nebula:wish-draft:1:'+owner;};
  function store(){try{localStorage.setItem(key(),JSON.stringify({body:form.elements.body.value.slice(0,120),at:Date.now()}));draftStatus.textContent='草稿已保留在本机 · 未公开';}catch{draftStatus.textContent='本机草稿未保存，请保持页面打开。';}}
  saveDraft.onclick=store;
  const preview=node('section',undefined,'v5-wish-preview');preview.append(node('h2','牌面预览'),node('small','♧ 尚未公开'));
  const face=node('div');preview.append(face,node('p','红牌与树景沿用原有实现。保存私密愿望后，公开分享仍须逐次确认。'));
  const paint=()=>{const value=form.elements.body.value;counter.textContent=[...value].length+' / 120 字';face.replaceChildren(treeCard(value||'写下你的愿望'));face.querySelector('button').disabled=true;};
  form.elements.body.addEventListener('input',()=>{paint();store();});form.addEventListener('reset',()=>queueMicrotask(paint));
  if(compose){
    document.body.dataset.wishMode='compose';const surface=node('section',undefined,'v5-wish-compose');layout.before(surface);surface.append(editor,preview);
    editor.showModal=()=>{if(!editor.open)editor.show();};
    const info=node('aside',undefined,'v5-wish-publish-info');info.append(node('h3','公开后会发生什么'),node('p','✓ 仅预览确认的这条愿望进入广场，可被祝福，并挂在神树对应主枝。'),node('p','✓ 你的其他愿望、收藏和私密动态继续按原权限保存。'),node('p','当前公开分享会展示昵称；愿望不会出现在关键词搜索结果中。'));preview.append(info);
  }
  const sharePreview=node('div',undefined,'v5-share-preview');shareForm.querySelector('h2').after(sharePreview);
  const shareNote=node('aside',undefined,'v5-permission');shareNote.innerHTML='<p><strong>范围：</strong>只公开这张牌在上方预览中的文字</p><p><strong>目标：</strong>广场及神树对应主枝，所有登录用户可见</p><p><strong>不含：</strong>其他愿望、私密动态、收藏与本机草稿</p>';
  shareForm.querySelector('footer').before(shareNote);
  const paintShare=()=>{sharePreview.replaceChildren(treeCard(shareForm.elements.body.value||'待公开的愿望'));sharePreview.querySelector('button').disabled=true;};
  shareForm.elements.body.addEventListener('input',paintShare);
  return {
    compose,
    publicSelected:()=>form.querySelector('[name=shareAfterSave]:checked')?.value==='public',
    opened(item){choices.hidden=Boolean(item?.sharedPostId&&item.sharedPostId!=='0');draftStatus.textContent='';if(!item&&compose){try{const draft=JSON.parse(localStorage.getItem(key()));if(typeof draft?.body==='string')form.elements.body.value=draft.body.slice(0,120);}catch{}}paint();},
    sharedPreview:paintShare,
    saved(body){try{const saved=JSON.parse(localStorage.getItem(key()));if(saved?.body===body)localStorage.removeItem(key());}catch{}},
  };
}
