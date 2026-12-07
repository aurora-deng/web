import { BusinessApi } from '../shared/BusinessApi/BusinessApi.js?v=b027d982e87f8a43';
import { enhanceSelect } from '../shared/DesignSystem/Dropdown.js?v=b027d982e87f8a43';
import { registerDialog } from '../shared/DesignSystem/DialogHistory.js?v=b027d982e87f8a43';
import { mountNavigation } from '../shared/AppNavigation/AppNavigation.js?v=b027d982e87f8a43';
import { accountEntry } from '../shared/AccountSession/AccountSession.js?v=b027d982e87f8a43';
import { treeApi } from '../tree/TreeApi/TreeApi.js?v=b027d982e87f8a43';
import { wishesApi } from './WishesApi/WishesApi.js?v=b027d982e87f8a43';
import { treeCard, playTreeCard, treeMotionReduced } from './TreeCard/TreeCard.js?v=b027d982e87f8a43';
import { defaultAppearance, hangingPlaque, mountTreeViewport } from '../tree/TreeViewport/TreeViewport.js?v=b027d982e87f8a43';
import { mountWishReference } from './WishReference.js?v=b027d982e87f8a43';

mountNavigation('profile');
const api = new BusinessApi();
const $ = selector => document.querySelector(selector);
const parameters = new URLSearchParams(location.search);
const requested = location.pathname.match(/^\/tree\/wish\/(\d+)$/)?.[1];
const list = $('#wish-list');
const status = $('#wish-status');
const editor = $('#wish-editor');
const form = $('#wish-form');
const share = $('#wish-share');
const shareForm = $('#wish-share-form');
const draw = $('#wish-draw');
const drawForm = $('#wish-draw-form');
const drawSubmit = drawForm.querySelector('[type=submit]');
const deletion = $('#wish-delete');
const treeSurface=$('#wish-tree-view');
const tree=mountTreeViewport(treeSurface);
const look=$('#wish-appearance');
const lookFields=[...look.querySelectorAll('select')];
const lookSync=lookFields.map(field=>enhanceSelect(field,field.closest('label').firstChild.textContent.trim()));
const wishEntries=new Map();
let appearance=defaultAppearance,flipping=false;
let page, account, owner, editing, sharing, deleting, createKey, shareKey, drawKey, drawn, shareCategorySync;
let drawPolicyRequest;
const selections = [
  enhanceSelect(form.elements.status, '愿望进度'),
  enhanceSelect(drawForm.elements.category, '抽卡主题'),
];
for (const dialog of [editor,share,draw,deletion]) registerDialog(dialog,{kind:'dialog'});
const reference=mountWishReference({account:()=>account,form,editor,share,shareForm});

function node(tag,text) {
  const element=document.createElement(tag);
  if(text!==undefined) element.textContent=text;
  return element;
}
function action(text,handler) {
  const button=node('button',text);
  button.type='button';
  button.onclick=handler;
  return button;
}
function link(text,href) {
  const anchor=node('a',text);
  anchor.href=href;
  return anchor;
}
async function submit(target,message,operation) {
  const button=target.querySelector('[type=submit]');
  if (button.disabled) return;
  button.disabled=true;
  message.textContent='正在处理…';
  try { await operation(); message.textContent=''; }
  catch (error) { message.textContent=error.message; }
  finally { button.disabled=false; }
}
const query = before => new URLSearchParams({owner, ...(before?{before}:{})});
function editorFor(item, seed='') {
  editing=item;
  createKey=crypto.randomUUID();
  form.reset();
  form.elements.body.value=item?.body || seed;
  form.elements.status.value=item?.status || 'active';
  form.elements.status.disabled=!item;
  selections[0]();
  $('#wish-editor-title').textContent=item?'编辑愿望':'添加愿望';
  $('[data-editor-status]').textContent='';
  reference.opened(item);
  editor.showModal();
}

function card(item) {
  const entry=node('article');
  entry.className='wish-entry';
  const body=node('p',item.body);
  body.hidden=false;
  const flag=node('small', {active:'进行中',fulfilled:'已实现',archived:'已归档'}[item.status]);
  const face=treeCard(item.body,{shape:appearance.plaque,open:()=>{
    if (!body.hidden) {body.hidden=true;face.setAttribute('aria-expanded','false');return;}
    void revealWish(item.id,face);
  }});
  face.setAttribute('aria-expanded','false');
  const footer=node('footer');
  if (item.sourcePostId!=='0')
    footer.append(link('灵感原帖','/community/post/'+encodeURIComponent(item.sourcePostId)));
  if (item.sharedPostId!=='0')
    footer.append(link('查看公开故事','/community/post/'+encodeURIComponent(item.sharedPostId)));
  if (page.self) {
    if (item.sharedPostId !== '0') footer.append(action('撤下公开故事',async () => {
      if (!confirm('从广场撤下这篇公开故事？愿望仍会留在个人树上。')) return;
      try {
        await api.request(wishesApi.deleteWishesWishShare({wish:item.id},{postId:item.sharedPostId}));
        await load();
        status.textContent='已撤下公开故事。';
      } catch(error) { status.textContent=error.message; }
    }));
    footer.append(action('编辑',()=>editorFor(item)),action('删除',()=>{
      deleting=item;
      deletion.returnValue='';
      deletion.showModal();
    }));
    if(item.status!=='archived' && item.sharedPostId==='0')
      footer.append(action('分享到广场',()=>prepareShare(item).catch(error=>{status.textContent=error.message;})));
  } else {
    const button=action(item.blessed?'已祝福':`送祝福 · ${item.blessings}`,async()=>{
      button.disabled=true;
      try {
        const updated=await api.request(wishesApi.postWishesWishBless({wish:item.id}),{data:{ownerId:owner}});
        button.textContent=`已祝福 · ${updated.blessings}`;
      } catch(error) {
        status.textContent=error.message;
        button.disabled=false;
      }
    });
    button.disabled=item.blessed;
    footer.append(button);
  }
  entry.append(flag,face,body,footer);
  wishEntries.set(item.id,{item,entry,body,face});
  return entry;
}

async function revealWish(id,trigger,fromTree=false) {
  if (flipping) return;
  const target=wishEntries.get(id);
  if (!target) return;
  flipping=true;
  try {
    await playTreeCard($('[data-tree-cg]'),trigger);
    if (!target.entry.isConnected) return;
    target.body.hidden=false;
    target.face.setAttribute('aria-expanded','true');
    if (fromTree) target.face.focus();
  } finally {flipping=false;}
}

function paintTree() {
  tree.setAppearance(appearance);
  tree.replace([...wishEntries.values()].map(({item,face})=>{
    face.dataset.plaqueShape=appearance.plaque;
    const title=[...item.body.trim().split(/\r?\n/,1)[0]].slice(0,20).join('');
    return hangingPlaque(title || '愿望',item.body,{shape:appearance.plaque,
      open:event=>void revealWish(item.id,event.currentTarget,true)});
  }));
}

function applyLook(preference={}) {
  appearance={...defaultAppearance};
  for (const [index,field] of lookFields.entries()) {
    const chosen=preference?.[field.name];
    if ([...field.options].some(option=>option.value===chosen)) appearance[field.name]=chosen;
    field.value=appearance[field.name];
    lookSync[index]();
  }
  paintTree();
}

const lookKey=()=>`nebula:wish-tree-appearance:${account.id}`;
function storeLook(preference) {
  applyLook(preference);
  try {localStorage.setItem(lookKey(),JSON.stringify(appearance));}
  catch {status.textContent='外观仍可预览，浏览器当前无法保存设置。';}
}
look.onchange=()=>{if(page?.self) storeLook(Object.fromEntries(lookFields.map(field=>[field.name,field.value])));};
$('#reset-wish-appearance').onclick=()=>{if(page?.self) storeLook(defaultAppearance);};

async function load(before) {
  status.textContent='正在读取愿望…';
  page=await api.request(requested
    ? wishesApi.getWishesWish({wish:requested},query())
    : wishesApi.getWishes({},query(before)));
  $('#wish-title').textContent=page.self?'我的许愿树':'个人许愿树';
  $('#wish-actions').hidden=!page.self;
  $('#wish-visibility').hidden=!page.self;
  $('#wish-visibility').textContent=page.self?{private:'仅自己可见',friends:'好友可见',public:'已公开'}[page.audience]:'';
  look.hidden=!page.self;
  treeSurface.hidden=false;
  if (!before) {list.replaceChildren();wishEntries.clear();}
  list.append(...page.items.map(card));
  let saved;
  if(page.self) try {saved=JSON.parse(localStorage.getItem(lookKey()) || '{}');} catch {}
  applyLook(saved);
  void tree.show();
  status.textContent=list.childElementCount?'':page.self?'添加一条愿望或目标，挂上你的第一块牌。':'这里还没有可见的愿望。';
  $('#more-wishes').hidden=page.nextCursor==='0';
}
$('#new-wish').onclick=()=>location.assign('/me/wishes?compose=1');
$('#more-wishes').onclick=()=>load(page.nextCursor).catch(error=>{status.textContent=error.message;});
$('[data-close-editor]').onclick=()=>reference.compose?location.assign('/me/wishes'):editor.close();
$('[data-close-share]').onclick=()=>share.close();
$('[data-close-draw]').onclick=()=>draw.close();
share.addEventListener('close',()=>{if(reference.compose&&!editor.open)location.assign('/me/wishes');});

form.onsubmit=event=>{
  event.preventDefault();
  void submit(form,$('[data-editor-status]'),async()=>{
    const body=form.elements.body.value;
    let saved;
    const publishAfter=reference.publicSelected();
    if (editing)
      saved=await api.request(wishesApi.patchWishesWish({wish:editing.id}),{
        data:{body,status:form.elements.status.value,version:editing.version}});
    else
      saved=await api.request(wishesApi.postWishes({}),{
        data:{body,requestId:createKey,sourcePostId:parameters.get('fromPost')||'0'}});
    reference.saved(body);
    if(publishAfter){editor.close();await load();await prepareShare(saved);return;}
    if(reference.compose){location.assign('/me/wishes');return;}
    if (requested) location.assign('/community/tree');
    else {
      parameters.delete('fromPost');
      const current=new URL(location.href);
      current.searchParams.delete('fromPost');
      history.replaceState(history.state,'',current);
      editor.close();
      await load();
    }
  });
};

async function prepareShare(item) {
  sharing=item;
  shareKey=crypto.randomUUID();
  shareForm.reset();
  shareForm.elements.body.value=item.body;
  $('[data-share-status]').textContent='';
  if (!shareCategorySync) {
    const categories=await api.request(treeApi.getTreeCategories({}));
    shareForm.elements.category.replaceChildren(...categories.map(category=>new Option(category.name,category.id)));
    shareCategorySync=enhanceSelect(shareForm.elements.category,'话题');
  }
  shareCategorySync();
  reference.sharedPreview();
  share.showModal();
}
shareForm.onsubmit=event=>{
  event.preventDefault();
  void submit(shareForm,$('[data-share-status]'),async()=>{
    const result=await api.request(wishesApi.postWishesWishShare({wish:sharing.id}),{data:{
      version:sharing.version,categoryId:shareForm.elements.category.value,
      body:shareForm.elements.body.value,requestId:shareKey,confirmPublic:String(shareForm.elements.confirmPublic.checked),
    }});
    share.close();
    await load();
    status.replaceChildren('已发布。 ',link('打开广场故事','/community/post/'+encodeURIComponent(result.postId)));
  });
};

deletion.addEventListener('close',async()=>{
  if (deletion.returnValue!=='delete' || !deleting) return;
  try {
    await api.request(wishesApi.deleteWishesWish({wish:deleting.id},new URLSearchParams({version:deleting.version})));
    if(requested) location.assign('/community/tree');
    else await load();
  } catch(error) { status.textContent=error.message; }
});

$('#open-draw').onclick=async()=>{
  drawPolicyRequest?.abort();
  const request = drawPolicyRequest = new AbortController();
  drawKey=crypto.randomUUID();
  drawn=null;
  $('[data-draw-card]').replaceChildren();
  $('#save-draw').hidden=true;
  $('[data-draw-status]').textContent='';
  $('[data-draw-policy]').textContent='正在读取抽卡规则…';
  drawSubmit.disabled=true;
  draw.showModal();
  try {
    const policy=await api.request(wishesApi.getWishesDrawPolicy({}),{signal:request.signal});
    if (request.signal.aborted || !draw.open) return;
    const {N,R,SR,dailyLimit,minorLimit,pools}=policy;
    if (![N,R,SR,dailyLimit,minorLimit].every(value=>Number.isInteger(value)&&value>=0) ||
        N+R+SR!==100 || dailyLimit<1 || minorLimit>dailyLimit || !Array.isArray(pools) || !pools.length) {
      throw new Error('暂时无法核对卡池规则，请关闭后重试。');
    }
    drawForm.elements.category.replaceChildren(...pools.map(pool=>new Option(pool.label+' · '+pool.cardCount+' 张',pool.id)));
    selections[1]();
    const quota=page.minorMode ? '当前为未成年人模式，每日 ' + minorLimit + ' 次。' : '当前每日 ' + dailyLimit + ' 次。';
    $('[data-draw-policy]').textContent=`各主题卡池：普通 ${N}% · 稀有 ${R}% · 特别 ${SR}%。${quota}抽卡免费，按北京时间零点刷新次数。`;
    drawSubmit.disabled=false;
  } catch(error) {
    if (!request.signal.aborted) $('[data-draw-policy]').textContent=error.message;
  }
};
draw.addEventListener('close',()=>drawPolicyRequest?.abort());
drawForm.onsubmit=event=>{
  event.preventDefault();
  const message=$('[data-draw-status]');
  void submit(drawForm,message,async()=>{
    const result=await api.request(wishesApi.postWishesDraw({}),{data:{
      requestId:drawKey,category:drawForm.elements.category.value,
    }});
    drawKey=crypto.randomUUID();
    drawn=result.body;
    const face=treeCard(result.body);
    face.disabled=true;
    $('[data-draw-card]').replaceChildren(face,node('p',
      `${result.minorMode?'':result.rarity+' · '}今天还可免费抽 ${result.remaining} 次`));
    $('#save-draw').hidden=false;
    if(!treeMotionReduced())
      face.animate([{transform:'rotateY(180deg)',opacity:0},{transform:'rotateY(360deg)',opacity:1}],{duration:600});
  });
};
$('#save-draw').onclick=()=>{draw.close();editorFor(null,drawn);};

try {
  account=await api.restore();
  owner=parameters.get('owner')||String(account.id);
  if(!/^\d+$/.test(owner)) throw new Error('许愿树地址无效。');
  await load();
  if(page.self&&reference.compose)editorFor(null);
  else if(page.self&&parameters.get('share')){
    const selected=await api.request(wishesApi.getWishesWish({wish:parameters.get('share')},query()));
    if(selected.items?.[0])await prepareShare(selected.items[0]);
  }
  if(page.self && !requested && parameters.get('fromPost')) editorFor(null);
} catch(error) {
  status.textContent=error.message;
  if (error.status===401) {
    const back=location.pathname+location.search;
    status.append(' ',link('登录后继续',accountEntry(back)));
  }
}
