import { wishesApi } from '../../wishes/WishesApi/WishesApi.js?v=a57629ead48a5ad2';
import { mountPublicTree } from '../PublicTree/PublicTree.js?v=a57629ead48a5ad2';
import { TreePageNavigation } from '../TreePageNavigation/TreePageNavigation.js?v=a57629ead48a5ad2';
import { TreePageTransition } from '../TreePageTransition/TreePageTransition.js?v=a57629ead48a5ad2';
import { registerDialog } from '../../shared/DesignSystem/DialogHistory.js?v=a57629ead48a5ad2';
import { enhanceSelect } from '../../shared/DesignSystem/Dropdown.js?v=a57629ead48a5ad2';
import { readActions } from '../../shared/Reading/ReadActions.js?v=a57629ead48a5ad2';
import { treeApi } from "../TreeApi/TreeApi.js?v=a57629ead48a5ad2";
import { activitiesApi } from "../../activities/ActivitiesApi/ActivitiesApi.js?v=a57629ead48a5ad2";
import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=a57629ead48a5ad2';
import { openTreeAuthor } from '../../shared/TreeAuthorCard/TreeAuthorCard.js?v=a57629ead48a5ad2';
import { ActivityPublisher } from '../../shared/ActivityPublisher/ActivityPublisher.js?v=a57629ead48a5ad2';
import { CategoryRanking } from '../CategoryRanking/CategoryRanking.js?v=a57629ead48a5ad2';
import { trainingConsentControl } from '../TrainingConsent/TrainingConsent.js?v=a57629ead48a5ad2';
import { paintDiscussion } from '../../shared/DiscussionThreads/DiscussionThreads.js?v=a57629ead48a5ad2';
import { icon } from '../../shared/DesignSystem/Icon.js?v=a57629ead48a5ad2';
import { storyText } from '../StoryPreview/StoryPreview.js?v=a57629ead48a5ad2';
import { recordPublicCategoryView } from '../../shared/PersonalAgent/PersonalAgent.js?v=a57629ead48a5ad2';
import { preferenceSite } from '../../shared/PersonalAgent/PreferenceStore.js?v=a57629ead48a5ad2';
import { companionSession } from '../../shared/ClientBootstrap/ClientBootstrap.js?v=a57629ead48a5ad2';
import { ServerRefresh } from '../../shared/ServerRefresh/ServerRefresh.js?v=a57629ead48a5ad2';
mountNavigation('tree');
import { VoiceRecorder } from '../VoiceRecorder/VoiceRecorder.js?v=a57629ead48a5ad2';
import { BusinessApi } from '../../shared/BusinessApi/BusinessApi.js?v=a57629ead48a5ad2';
import { AnnouncementPlayer } from '../../shared/AnnouncementPlayer/AnnouncementPlayer.js?v=a57629ead48a5ad2';
import { formatChatTime } from '../../shared/TimeFormat/TimeFormat.js?v=a57629ead48a5ad2';
import { mountInterestWorkspace } from '../../interest/InterestWorkspace.js?v=a57629ead48a5ad2';

const randomId = () => globalThis.crypto?.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
const $ = selector => document.querySelector(selector);
const api = new BusinessApi();
const discussionStyle = document.createElement('link');
discussionStyle.rel = 'stylesheet';
discussionStyle.href = '/phase11/shared/DiscussionThreads/DiscussionThreads.css?v=a57629ead48a5ad2';
document.head.append(discussionStyle);
const state = { posts: [], ranks: [], rankedPosts: [], total: '0', before: '', previous: [], detail: null,
  replyBefore: '', replySort:'latest', categories: [], recorded: null, since: '', keyword: '', following: false, replies: [], authorOnly: false, replyTarget: null, reportPost: null };
let generation = 0, detailGeneration = 0, replyGeneration = 0, pendingReply, replyRequest;
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
const rankingView = new CategoryRanking(api, {
  select: $('#rank-category'), list: $('#ranking'), updated: $('#rank-time'),
  onSnapshot(ranks, posts) { state.ranks = ranks; state.rankedPosts = posts; },
  onOpen: openPost,
});
const showError = (error, target = '#status') => { $(target).textContent = error.status === 401 ? '请先登录，再来树下分享你的故事。' : error.message; $(target).classList.add('error'); };
document.querySelectorAll('[data-close]').forEach(button => button.onclick = () => document.getElementById(button.dataset.close).close());
function author(post) {
  const head = el('header'); head.append(el('span', [...post.authorName][0] || '✿', 'avatar'));
  const copy = el('div', undefined, 'author-copy');const link=el('a',post.authorName);link.href='/phase11/profile/?user='+encodeURIComponent(post.authorId);copy.append(link, el('small', formatChatTime(post.createdAt))); head.append(copy); return head;
}
function tags(post, selectable = false) {
  const box = el('div', undefined, 'tags');
  const category = state.categories.find(c => c.id === post.categoryId);
  if (category) box.append(el('span', category.name));
  if (post.mood) box.append(el('span', post.mood));
  for (const tag of (post.tags || [])) {
    if (selectable && post.bundledExample && tag === '站内示例') continue;
    if (selectable) box.append(button('# '+tag, () => { $('#tag-filter').value=tag; return firstPage(); }));
    else box.append(el('span', '# '+tag));
  }
  return box;
}
function button(text, action) { const b = el('button', text); b.type = 'button'; b.onclick = () => Promise.resolve().then(action).catch(showError); return b; }
const publicTree=mountPublicTree($('.public-tree'),api,openPost);
function render() {
  const list = $('#post-list'); list.replaceChildren();
  const filters = [state.keyword && `“${state.keyword}”`, $('#tag-filter').value && `# ${$('#tag-filter').value}`].filter(Boolean);
  $('#story-filter-summary').textContent = filters.join(' · ');
  if (!state.posts.length) {
    const empty = el('div', undefined, 'empty-state');
    empty.append(el('p', filters.length ? '没有符合条件的故事。'
      : state.following ? '你关注的人还没有发布可见的故事。' : '这里还没有故事。'));
    if (state.following) empty.append(button('前往发现', () => chooseSource('discover')));
    else empty.append(filters.length ? button('调整筛选', () => $('#open-filter').click())
      : button('发布故事', () => $('#show-publish').click()));
    list.append(empty);
  }
  state.posts.forEach(post => {
    const card = el('article', undefined, 'post-card');
    const story = storyText(post);
    card.dataset.storyId=post.id;
    if (!story.image) card.classList.add(story.voice ? 'story-voice-card' : 'story-text-card');
    if (story.image) {
      const cover = button('', () => openPost(post.id));
      cover.className = 'story-cover';
      cover.setAttribute('aria-label', `查看 ${story.title}`);
      const img = el('img'); img.src = story.image.url; img.alt = ''; img.loading = 'lazy'; img.decoding='async';
      if (Number(story.image.width) > 0 && Number(story.image.height) > 0) {
        img.width = Number(story.image.width);
        img.height = Number(story.image.height);
      }
      img.addEventListener('error', () => cover.remove(), { once:true });
      cover.append(img); card.append(cover);
    } else if (story.voice) {
      const voice = button('播放语音', () => openPost(post.id));
      voice.className = 'story-voice-cover';
      voice.insertAdjacentHTML('afterbegin', icon('play'));
      card.append(voice);
    }
    const content=el('div',undefined,'story-card-content');
    const markers=el('div',undefined,'story-markers');
    if(story.example){
      const sampleFilter=button('站内示例',()=>{$('#tag-filter').value='站内示例';return firstPage();});
      sampleFilter.className='story-example';markers.append(sampleFilter);
    }
    if(story.voice && story.image)markers.append(el('span','含语音','story-voice'));
    if(markers.childElementCount)content.append(markers);
    const body = button(story.title, () => openPost(post.id));
    body.className = 'story-title-button';
    const heading=el('h2');heading.append(body);content.append(heading);
    if(story.excerpt && !story.image)content.append(el('p',story.excerpt,'story-excerpt'));
    const footer=el('footer');
    const heart=button(String(post.likes ?? 0),()=>like(post));
    heart.insertAdjacentHTML('afterbegin', icon('heart'));
    heart.setAttribute('aria-label', post.liked ? '取消点赞' : '点赞');
    heart.setAttribute('aria-pressed', String(Boolean(post.liked)));
    footer.append(author(post), heart);
    content.append(footer);card.append(content);list.append(card);
  });
  $('#previous-page').disabled=!state.previous.length;$('#next-page').disabled=state.posts.length<24;
  $('#page-info').textContent=`第 ${state.previous.length+1} 分区 · ${state.posts.length} 枚果实`;
}
async function load({quiet=false,signal}={}) {
  const version=++generation;if(!quiet)$('#status').textContent='正在树下寻找新的故事…';$('#status').classList.remove('error');
  const list = $('#post-list');
  list.setAttribute('aria-busy','true');if(!quiet){$('#previous-page').disabled=true;$('#next-page').disabled=true;}
  if (!quiet && !state.posts.length) {
    const placeholders = Array.from({ length:4 }, () => {
      const card = el('div', undefined, 'story-placeholder');
      card.setAttribute('aria-hidden', 'true');
      return card;
    });
    list.replaceChildren(...placeholders);
  }
  const q=new URLSearchParams({limit:'24'});if(state.before)q.set('before',state.before);
  for(const [field,id] of [['category','category-filter'],['media','media-filter'],['mood','mood-filter'],['tag','tag-filter'],['author','author-filter']]){const value=$('#'+id)?.value.trim();if(value)q.set(field,value);}
  if(state.since)q.set('since',state.since);
  if(state.keyword)q.set('q',state.keyword);
  if(state.following)q.set('following','true');
  try { const data=await api.request(treeApi.getTreePosts({}, String(q)),{signal});if(version!==generation||signal?.aborted)return;const changed=JSON.stringify(state.posts)!==JSON.stringify(data.posts)||state.total!==data.total;state.posts=data.posts;state.total=data.total;if(!quiet||changed)render();$('#status').textContent=''; }
  catch(error) {
    if (version === generation) {
      if(error.name==='AbortError')return;
      if(error.status===401||error.status===403){state.posts=[];render();$('#post-dialog').close();}
      showError(error);
      $('#status').append(document.createTextNode(' '), button('重试', load));
      list.querySelectorAll('.story-placeholder').forEach(node => node.remove());
    }
  }
  finally{if(version===generation)$('#post-list').setAttribute('aria-busy','false');}
}
function ranking() { return rankingView.refresh().catch(showError); }
async function refreshPublicContent({signal}) {
  const id=state.detail?.id, detailVersion=detailGeneration;
  await Promise.all([load({quiet:true,signal}),ranking(),
    document.body.dataset.treeView==='tree'?publicTree.refresh():Promise.resolve()]);
  if(signal.aborted||!id||!$('#post-dialog').open)return;
  try {
    const updated=await api.request(activitiesApi.getActivitiesPost({post:id}),{signal});
    if(signal.aborted||detailVersion!==detailGeneration||state.detail?.id!==id||!$('#post-dialog').open)return;
    if(JSON.stringify(state.detail)!==JSON.stringify(updated)){state.detail=updated;renderDetail();}
    await resetReplies();
  } catch(error) {
    if(signal.aborted)return;
    if([401,403,404].includes(error.status)){state.detail=null;$('#post-dialog').close();}
    showError(error,'#detail-status');
  }
}
async function like(post) {
  const value=await api.request(treeApi.postTreePostsPostLike({post:post.id}),{method:'POST',data:{liked:String(!post.liked)}});
  const updated={liked:value.liked,likes:value.likes,version:value.version};
  state.posts=state.posts.map(item=>item.id===post.id?{...item,...updated}:item);
  state.rankedPosts=state.rankedPosts.map(item=>item.id===post.id?{...item,...updated}:item);
  if(state.detail?.id===post.id){state.detail={...state.detail,...updated};renderDetail();}
  render();
}
async function favorite(post) {
  const value=await api.request(activitiesApi.postActivitiesPostFavorite({post:post.id}),{method:'POST',data:{enabled:String(!post.favorited)}});
  state.posts=state.posts.map(item=>item.id===post.id?{...item,favorited:value.favorited}:item);
  if(state.detail?.id===post.id){state.detail={...state.detail,favorited:value.favorited};renderDetail();}
  render();
}
async function openPost(id, beforeDisplay) {
  const version=++detailGeneration;
  const dialog = $('#post-dialog');
  if (!dialog.open) detailReturn = { y: window.scrollY, trigger: document.activeElement };
  try {
    const post=await api.request(activitiesApi.getActivitiesPost({post:id}));
    if(version!==detailGeneration)return;
    if (typeof beforeDisplay==='function') await beforeDisplay();
    if(version!==detailGeneration)return;
    state.detail=post;state.authorOnly=false;setReplyTarget(null);
    if (post.treeChannel && post.visibility === 'members') {
      const category = state.categories.find(item => item.id === post.categoryId);
      const account = api.user?.id;
      if (category && account) companionSession().then(session =>
        recordPublicCategoryView(account, category.id, category.name, post.id, preferenceSite(session))).catch(() => {});
    }
    renderDetail();$('#detail-status').textContent='';
    if(!$('#post-dialog').open)$('#post-dialog').showModal();
    await resetReplies();
  } catch(error){if(version===detailGeneration)showError(error);}
}
let postReading, detailReturn;
$('#post-dialog').addEventListener('close', () => {
  ++detailGeneration;
  ++replyGeneration;
  state.detail = null;
  postReading?.dispose();
  postReading = null;
  const media = $('#post-media');
  media.replaceChildren();
  delete media.dataset.postId;
  detailReturn?.trigger?.focus({ preventScroll: true });
  if (detailReturn) window.scrollTo({ top: detailReturn.y, behavior: 'instant' });
  detailReturn = null;
});
function renderPostMedia(post) {
  const panel = $('#post-media');
  if (panel.dataset.postId === String(post.id)) return;
  panel.dataset.postId = post.id;
  panel.replaceChildren();
  const images = post.media.filter(item => item.kind === 'image');
  const recordings = post.media.filter(item => item.kind === 'audio');
  panel.hidden = !images.length && !recordings.length;
  if (images.length) {
    const track = el('div', undefined, 'post-gallery-track');
    track.tabIndex = images.length > 1 ? 0 : -1;
    track.setAttribute('aria-label', '故事图片');
    for (const [index, item] of images.entries()) {
      const open = button('', () => {
        const dialog = $('#image-dialog');
        dialog.querySelector('img').src = item.url;
        dialog.showModal();
      });
      open.className = 'post-gallery-item';
      open.setAttribute('aria-label', `查看第 ${index + 1} 张原图`);
      const image = el('img');
      image.src = item.url;
      image.alt = '';
      image.decoding = 'async';
      if (index) image.loading = 'lazy';
      open.append(image);
      track.append(open);
    }
    panel.append(track);
    if (images.length > 1) {
      const controls = el('div', undefined, 'post-gallery-controls');
      const count = el('span', `1 / ${images.length}`);
      count.setAttribute('aria-live', 'polite');
      const index = () => Math.min(images.length - 1, Math.round(track.scrollLeft / (track.clientWidth || 1)));
      const step = direction => track.scrollTo({ left: (index() + direction) * track.clientWidth });
      const previous = button('上一张', () => step(-1));
      const next = button('下一张', () => step(1));
      previous.disabled = true;
      track.addEventListener('scroll', () => {
        const current = index();
        count.textContent = `${current + 1} / ${images.length}`;
        previous.disabled = current === 0;
        next.disabled = current === images.length - 1;
      }, { passive: true });
      controls.append(previous, count, next);
      panel.append(controls);
    }
  }
  for (const item of recordings) {
    const audio = el('audio');
    audio.src = item.url;
    audio.controls = true;
    audio.preload = 'none';
    panel.append(audio);
  }
}
function renderDetail() {
  postReading?.dispose();
  postReading = null;
  const p=state.detail,detail=$('#post-content');
  renderPostMedia(p);
  const scope = el('article');
  scope.dataset.readScope = 'body';
  const body = el('p', p.body, 'post-body');
  body.dataset.readBlock = '0';
  scope.append(body);
  detail.replaceChildren(author(p),tags(p),scope);
  const cardButton=button('查看作者 · 好友申请',()=>openTreeAuthor(api,p));cardButton.className='author-card-entry';detail.querySelector('header').append(cardButton);
  if (typeof p.body === 'string' && p.body.trim()) {
    const owner = String(api.user?.id || '');
    postReading = readActions(scope, { title:p.body.split('\n')[0].slice(0,80), owner,
      source:'/phase11/tree/?post=' + encodeURIComponent(p.id),
      allowSave:Boolean(owner && ((p.treeChannel && p.visibility === 'members') || String(p.authorId) === owner)) });
    detail.append(postReading.panel);
  }
  const actions=$('#post-actions');
  actions.replaceChildren();
  actions.append(button(`${p.liked?'♥':'♡'} ${p.likes}`,()=>like(p)),button('举报',()=>{state.reportPost=p.id;$('#report-form').reset();$('#report-status').textContent='';$('#report-dialog').showModal();}));
  actions.append(button(p.favorited?'★ 已收藏':'☆ 收藏',()=>favorite(p)),button('分享',async()=>{const result=await api.request(activitiesApi.getActivitiesPostShare({"post":(p.id)}));const url=new URL(result.path,location.origin).href;try{await navigator.clipboard.writeText(url);$('#detail-status').textContent='链接已复制';}catch{$('#detail-status').textContent=url;}}));
  if (p.treeChannel && p.visibility==='members') {
    const inspiration=el('a','存为愿望灵感');
    inspiration.href='/community/tree?fromPost='+encodeURIComponent(p.id);
    actions.append(inspiration);
    void api.request(wishesApi.getWishesSharedPostsPost({post:p.id})).then(({ownerId,wishId})=>{
      if(wishId==='0' || state.detail!==p || !$('#post-dialog').open) return;
      const link=el('a',String(api.user?.id)===ownerId?'查看关联许愿牌':'打开许愿牌送祝福');
      link.href='/tree/wish/'+encodeURIComponent(wishId)+'?owner='+encodeURIComponent(ownerId);
      actions.append(link);
    }).catch(()=>{});
  }
  const training = p.visibility==='members' && trainingConsentControl(api, p, text => { $('#detail-status').textContent = text; });
  if (training) actions.append(training);
  if(p.capabilities?.delete)actions.append(button('删除果实',async()=>{const reason=await confirmDelete(p.capabilities.deleteReasonRequired);if(reason===null)return;await api.request(treeApi.deleteTreePostsPost({"post":(p.id)}),{method:'DELETE',data:{reason}});$('#post-dialog').close();await load();await ranking();}));
}
function setReplyTarget(reply){
  state.replyTarget=reply;pendingReply=null;$('#reply-target').hidden=!reply;
  $('#reply-target span').textContent=reply?`回复 @${reply.authorName}`:'';
  $('#reply-body').placeholder=reply?`回复 @${reply.authorName}…`:'友善交流，让故事多一份温度…';
  if(reply)$('#reply-body').focus();
}
$('#cancel-reply').onclick=()=>setReplyTarget(null);
function paintReplies(){
  const list=$('#replies');$('#reply-count').textContent=String(state.detail?.repliers||state.replies.length);
  if(!state.replies.length){list.replaceChildren(el('p',state.authorOnly?'楼主还没有回复。':'还没有讨论，欢迎留下第一条评论。','comments-empty'));return;}
  paintDiscussion(list, state.replies, r => {
    const row=el('article',undefined,'reply'+(r.parentReplyId&&r.parentReplyId!=='0'?' nested':''));row.dataset.replyId=r.id;
    const avatar=el('span',[...r.authorName][0]||'友','comment-avatar'),copy=el('div');
    const name=el('div',r.authorName,'reply-name');if(String(r.authorId)===String(state.detail.authorId))name.append(el('span','作者','author-badge'));copy.append(name);
    if(r.parentReplyId&&r.parentReplyId!=='0')copy.append(el('div',`回复 @${r.replyToName||'树下的朋友'}`,'reply-address'));
    copy.append(el('p',r.body));const tools=el('div',undefined,'reply-tools');tools.append(el('time',formatChatTime(r.createdAt)),button('回复',()=>setReplyTarget(r)));
    if(String(r.authorId)===String(api.user.id))tools.append(button('删除',async()=>{if(!globalThis.confirm('删除这条评论？'))return;await api.request(treeApi.deleteTreeRepliesReply({"reply":(r.id)}),{method:'DELETE'});state.replies=state.replies.filter(x=>x.id!==r.id);paintReplies();}));
    copy.append(tools);row.append(avatar,copy);return row;
  });
}
function resetReplies() {
  ++replyGeneration;replyRequest=null;state.replyBefore='';state.replies=[];
  document.querySelectorAll('[data-reply-author]').forEach(control=>control.setAttribute('aria-pressed',String((control.dataset.replyAuthor==='author')===state.authorOnly)));
  $('#replies').replaceChildren();$('#older-replies').hidden=true;
  return replies();
}
function replies() {
  if(!state.detail)return;
  if(replyRequest)return replyRequest;
  const id=state.detail.id, version=replyGeneration;
  const query=new URLSearchParams({before:state.replyBefore||'0',authorOnly:String(state.authorOnly),sort:state.replySort});
  const request=api.request(treeApi.getTreePostsPostReplies({post:id},String(query))).then(rows=>{
    if(version!==replyGeneration)return;
    const seen=new Set(state.replies.map(reply=>reply.id));state.replies.push(...rows.filter(reply=>!seen.has(reply.id)));paintReplies();
    state.replyBefore=rows.at(-1)?.id||state.replyBefore;$('#older-replies').hidden=rows.length<30;
  }).finally(()=>{if(replyRequest===request)replyRequest=null;});
  replyRequest=request;
  return request;
}
document.querySelectorAll('[data-reply-sort]').forEach(control=>control.onclick=()=>{
  if (!state.detail || state.replySort===control.dataset.replySort) return;
  state.replySort=control.dataset.replySort;
  document.querySelectorAll('[data-reply-sort]').forEach(item=>
    item.setAttribute('aria-pressed',String(item===control)));
  resetReplies().catch(error=>showError(error,'#detail-status'));
});
document.querySelectorAll('[data-reply-author]').forEach(control=>control.onclick=()=>{
  if(!state.detail)return;
  state.authorOnly=control.dataset.replyAuthor==='author';
  resetReplies().catch(error=>showError(error,'#detail-status'));
});
async function confirmDelete(reasonRequired=false){
  const dialog=$('#confirm-dialog');let reason=dialog.querySelector('textarea');if(!reason){reason=el('textarea');reason.maxLength=200;reason.rows=3;reason.placeholder='管理员删除原因（必填，将记录审计）';dialog.querySelector('footer').before(reason);}reason.hidden=!reasonRequired;reason.value='';
  return new Promise(resolve=>{let accepted=null;$('#confirm-delete').onclick=()=>{if(reasonRequired&&!reason.value.trim()){reason.focus();reason.setCustomValidity('请填写删除原因');reason.reportValidity();return;}reason.setCustomValidity('');accepted=reason.value.trim();dialog.close();};reason.oninput=()=>reason.setCustomValidity('');dialog.addEventListener('close',()=>resolve(accepted),{once:true});dialog.showModal();});
}
$('#report-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button[type=submit]'),fields=new FormData(form),kind=String(fields.get('reason')||''),detail=String(fields.get('detail')||'').trim();if(!kind)return;
  button.disabled=true;try{await api.request(treeApi.postTreePostsPostReports({"post":(state.reportPost)}),{method:'POST',data:{reason:kind+(detail?'：'+detail:'')}});$('#report-dialog').close();$('#detail-status').textContent='举报已提交，管理员会核实处理。';}catch(e){showError(e,'#report-status');}finally{button.disabled=false;}};
$('#older-replies').onclick=()=>replies()?.catch(e=>showError(e,'#detail-status'));
$('#reply-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,body=$('#reply-body').value.trim();if(!body)return;
  const id=state.detail.id;const parentReplyId=state.replyTarget?.id||'0';pendingReply=pendingReply?.body===body&&pendingReply.parentReplyId===parentReplyId?pendingReply:{requestId:randomId(),body,parentReplyId};const submit=form.querySelector('button[type=submit]');submit.disabled=true;
  try{await api.request(treeApi.postTreePostsPostReplies({"post":(id)}),{method:'POST',data:pendingReply});
    if(state.detail?.id===id){pendingReply=null;form.reset();setReplyTarget(null);state.authorOnly=false;await resetReplies();}
    await load();}
  catch(error){showError(error,'#detail-status');}finally{submit.disabled=false;}
};
$('#show-publish').onclick=()=>{
  if (!api.user) return location.assign('/phase11/');
  if (rankingView.category) $('#publish-category').value = rankingView.category;
  $('#publish-dialog').showModal();
};
new ActivityPublisher($('#publish-form'),api,{initialDestination:'tree',files:()=>[...$('#media-files').files,...(state.recorded?[state.recorded]:[])],status:$('#publish-status'),onPublished:async()=>{state.recorded=null;$('#record-state').textContent='';$('#publish-dialog').close();state.before='';state.previous=[];await load();await ranking();}});
const recorder = new VoiceRecorder($('#record-voice'),$('#record-state'),file=>{state.recorded=file;});
$('#publish-dialog').addEventListener('close',()=>recorder.stop());
function applyView(view){
  if(!['tree','feed','rank'].includes(view))view='feed';document.body.dataset.treeView=view;document.body.classList.remove('list-mode');
  const copy={tree:['神树','悬停预览故事，点击翻牌打开原帖。'],feed:['历代故事广场',''],rank:['七日心动榜','查看各领域过去七天的热门故事。']}[view];
  $('#view-title').textContent=copy[0];$('#view-description').textContent=copy[1];
  document.querySelectorAll('[data-tree-tab]').forEach(button=>{const active=button.dataset.treeTab===view && (!button.dataset.feedSource || (button.dataset.feedSource==='following')===state.following);button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));});
  void publicTree.show(view==='tree');
  if(view==='tree' && api.user) void publicTree.refresh();
  const current=new URL(location.href);
  current.hash=view;
  history.replaceState(history.state,'',current);
  window.dispatchEvent(new Event('nebula:tree-view'));
}
const pageTransition=new TreePageTransition({surface:$('.community-main'),current:()=>document.body.dataset.treeView,apply:applyView});
$('#view-title').tabIndex=-1;
function switchView(view,options){return pageTransition.navigate(view,options);}
document.querySelectorAll('[data-tree-tab]').forEach(button => button.onclick=()=>{
  if (button.dataset.feedSource) void chooseSource(button.dataset.feedSource);
  void switchView(button.dataset.treeTab);
});
const refreshStoryFilters = new Map();
function firstPage(){state.before='';state.previous=[];const hours=Number($('#time-filter')?.value||0);state.since=hours?String(Date.now()-hours*3600000):'';
  for (const refresh of refreshStoryFilters.values()) refresh();
  document.querySelectorAll('[data-story-media]').forEach(control=>control.setAttribute('aria-pressed',String(control.dataset.storyMedia===$('#media-filter').value)));
  if(document.body.dataset.treeView==='feed') {
    document.querySelectorAll('[data-feed-source]').forEach(control=>{
      const active=(control.dataset.feedSource==='following')===state.following;
      control.classList.toggle('active',active);
      control.setAttribute('aria-pressed',String(active));
    });
  }
  $('#clear-keyword').hidden=!state.keyword;return load();}
function chooseSource(source) {
  state.following = source === 'following';
  const url = new URL(location.href);
  if (state.following) url.searchParams.set('source', 'following');
  else url.searchParams.delete('source');
  history.replaceState(history.state, '', url);
  state.posts = [];
  return firstPage();
}
function chooseCategory(id) {
  const category = state.categories.find(item => item.id === id);
  const selection = category?.id || '';
  $('#category-filter').value = selection;
  document.querySelectorAll('[data-category]').forEach(button => {
    const selected=button.dataset.category===selection;button.classList.toggle('active',selected);button.setAttribute('aria-pressed',String(selected));
  });
  const url = new URL(location.href);
  if (category) url.searchParams.set('topic', category.name);
  else url.searchParams.delete('topic');
  history.replaceState(history.state, '', url);
  $('#rank-scope').textContent=category ? `${category.name}榜` : '全站榜';
  const ranking = rankingView.setCategory(selection).catch(showError);
  return Promise.all([ranking, firstPage(),publicTree.setCategory(selection,{reload:document.body.dataset.treeView==='tree'})]);
}
$('#rank-category').onchange = event => chooseCategory(event.target.value);
$('#apply-filter').onclick=()=>{switchView('feed');$('#filter-dialog').close();chooseCategory($('#category-filter').value);};$('#open-filter').onclick=()=>$('#filter-dialog').showModal();$('#refresh').onclick=()=>load();
function searchStories(value){
  state.keyword=[...value.trim()].slice(0,64).join('');$('#story-keyword').value=state.keyword;
  const url=new URL(location.href);if(state.keyword)url.searchParams.set('q',state.keyword);else url.searchParams.delete('q');
  history.replaceState(history.state,'',url);return firstPage();
}
$('#story-search').onsubmit=event=>{event.preventDefault();searchStories($('#story-keyword').value);};
$('#clear-keyword').onclick=()=>searchStories('');
document.querySelectorAll('[data-story-media]').forEach(control=>control.onclick=()=>{$('#media-filter').value=control.dataset.storyMedia;firstPage();});
$('#next-page').onclick=()=>{state.previous.push(state.before);state.before=state.posts.at(-1)?.id||'';load();};
$('#previous-page').onclick=()=>{state.before=state.previous.pop()||'';load();};
const pageNavigation=new TreePageNavigation({current:()=>document.body.dataset.treeView,change:switchView,progress:value=>pageTransition.progress(value)});
addEventListener('pagehide',()=>{pageNavigation.dispose();pageTransition.dispose();},{once:true});
async function start(){
  try{const user=await api.restore();$('#identity').textContent=user.displayName;
    const categories = await api.request(treeApi.getTreeCategories({}));
    state.categories=categories;
    for(const category of state.categories){const b=button(category.name,()=>chooseCategory(category.id));b.dataset.category=category.id;$('#category-tabs').append(b);}
    $('#category-tabs [data-category=""]').onclick=()=>chooseCategory('');
    for(const category of state.categories){for(const selector of ['#category-filter','#publish-category','#rank-category']){const option=el('option',category.name);option.value=category.id;$(selector).append(option);}}
    $('#rank-category').disabled = false;
    const query = new URL(location.href).searchParams;
    state.following = query.get('source') === 'following' || location.pathname==='/community/follow';
    const initialView=location.pathname==='/community/tree/all'?'tree'
      :location.pathname==='/community/rank'?'rank':location.pathname==='/phase11/tree/'?'tree':'feed';
    const fragment=location.hash.slice(1);
    applyView(['tree','feed','rank'].includes(fragment)?fragment:initialView);
    if(location.pathname==='/interest')mountInterestWorkspace({account:user.id,site:preferenceSite(await companionSession())});
    if(fragment==='top10' && initialView==='tree') void publicTree.refresh().then(()=>$('#top10').scrollIntoView());
    state.keyword=[...(query.get('q')||'')].slice(0,64).join('');$('#story-keyword').value=state.keyword;
    const topic = query.get('topic');
    const selectedCategory = categories.find(category => category.name === topic)?.id || '';
    await chooseCategory(selectedCategory);
    if (query.get('compose') === '1') {
      const current = new URL(location.href);
      current.searchParams.delete('compose');
      history.replaceState(history.state, '', current);
      $('#show-publish').click();
    }
    const selectedPost=query.get('post')||location.pathname.match(/^\/community\/post\/(\d+)$/)?.[1];if(selectedPost)openPost(selectedPost);
    new AnnouncementPlayer(api,$('#announcements'),{connectEvents:true}).start();
    new ServerRefresh({events:['tree.post.created','tree.post.updated','tree.post.removed','announcement.created'],
      refresh:refreshPublicContent,onError:showError});
  }catch(error){$('#identity').textContent='暂未登录';showError(error);$('#ranking').replaceChildren(el('li','登录后，和大家在树下相遇。'));}
}
for (const dialog of document.querySelectorAll('dialog[id]')) {
  registerDialog(dialog, { kind:dialog.id === 'filter-dialog' || dialog.id === 'publish-dialog' ? 'sheet' : 'dialog' });
}
for (const [id,label] of [['category-filter','故事分类'], ['rank-category','榜单领域'], ['media-filter','内容形式']]) {
  refreshStoryFilters.set(id, enhanceSelect(document.getElementById(id), label));
}
start();
