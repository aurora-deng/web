import { wishesApi } from '../../wishes/WishesApi/WishesApi.js?v=1474e7a552157b3a';
import { enhanceSelect } from '../../shared/DesignSystem/Dropdown.js?v=1474e7a552157b3a';
import { contactsApi } from '../../contacts/ContactsApi/ContactsApi.js?v=1474e7a552157b3a';
import { chatApi } from '../../chat/ChatApi/ChatApi.js?v=1474e7a552157b3a';
import { treeApi } from "../../tree/TreeApi/TreeApi.js?v=1474e7a552157b3a";
import { profilesApi } from "../ProfilesApi/ProfilesApi.js?v=1474e7a552157b3a";
import { activitiesApi } from "../../activities/ActivitiesApi/ActivitiesApi.js?v=1474e7a552157b3a";
import { mountProfileSettings } from '../ProfileSettings/ProfileSettings.js?v=1474e7a552157b3a';
import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=1474e7a552157b3a';
import { BusinessApi } from '../../shared/BusinessApi/BusinessApi.js?v=1474e7a552157b3a';
import { ActivityPublisher } from '../../shared/ActivityPublisher/ActivityPublisher.js?v=1474e7a552157b3a';
import { ActivityDetail } from '../../shared/ActivityDetail/ActivityDetail.js?v=1474e7a552157b3a';
import { AnnouncementPlayer } from '../../shared/AnnouncementPlayer/AnnouncementPlayer.js?v=1474e7a552157b3a';
import { formatShortDateTime } from '../../shared/TimeFormat/TimeFormat.js?v=1474e7a552157b3a';
import { ServerRefresh } from '../../shared/ServerRefresh/ServerRefresh.js?v=1474e7a552157b3a';
import { ProfileReference } from '../ProfileReference/ProfileReference.js?v=1474e7a552157b3a';
mountNavigation('profile');
const $=s=>document.querySelector(s),api=new BusinessApi();
const state={owner:'',self:false,channel:'all',section:'timeline',before:'0',rows:[],audience:''};
const titles={timeline:'个人动态',information:'个人资料',favorites:'我的收藏',settings:'个人设置'};
const element=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const error=e=>{$('#profile-status').textContent=e.status===401?'请先前往消息页面登录。':e.message;};
const detail=new ActivityDetail(api,()=>load());
const settings = mountProfileSettings($('#settings-section'), api, profile);
let player;
function render() {
  const list=$('#activity-list');list.replaceChildren();
  if(!state.rows.length)list.append(element('div',state.section==='favorites'?'还没有收藏，去树下发现值得珍藏的故事。':'暂时没有你可见的动态。','activity-empty'));
  for(const p of state.rows){const card=element('article',undefined,'timeline-card');
    const header=element('header'),author=element('a',p.authorName);author.href='/phase11/profile/?user='+encodeURIComponent(p.authorId);
    // dateTime 只放合法 ISO 时间；无效输入不再抛 RangeError（toISOString 对 Invalid Date 会抛）。
    const stamp=element('time',formatShortDateTime(p.createdAt));
    if(Number(p.createdAt)>0&&!Number.isNaN(new Date(Number(p.createdAt)).getTime()))stamp.dateTime=new Date(Number(p.createdAt)).toISOString();
    header.append(author,stamp);
    const body=element('button',p.body||'分享了一段生活记录','timeline-body');body.onclick=()=>detail.open(p.id).catch(error);
    const media=element('div',undefined,'timeline-media');for(const m of p.media||[]){const item=element(m.kind==='image'?'img':'audio');item.src=m.url;if(m.kind==='image'){item.loading='lazy';item.alt='动态图片';item.onclick=()=>detail.open(p.id).catch(error);}else{item.controls=true;item.preload='none';}media.append(item);}
    const footer=element('footer');footer.append(element('span',p.treeChannel?'✿ 树上故事':p.visibility==='friends'?'♧ 好友可见':p.visibility==='private'?'♢ 仅自己':'◎ 登录用户可见'));
    const open=element('button',`♡ ${p.likes}　回应 ${p.repliers}`);open.onclick=()=>detail.open(p.id).catch(error);footer.append(open);if(state.self)footer.append(reference.visibilityControl(p));card.append(header,body,media,footer);list.append(card);
  }
}
let version=0;
async function load(older=false,{quiet=false}={}) {
  if (!state.owner || (state.section !== 'timeline' && state.section !== 'favorites')) return;
  const current=++version;if(!quiet)$('#profile-status').textContent=older?'正在加载更多动态…':'正在加载动态…';
  const before=older?state.before:'0';let rows,next;
  if(state.section==='favorites'){const result=await api.request(activitiesApi.getActivitiesFavorites({}, "before=" + String(before)));rows=result.items;next=result.nextCursor;}
  else{rows=await api.request(activitiesApi.getActivities({}, "author=" + String(state.owner) + "&before=" + String(before) + "&channel=" + String(state.channel)));next=rows.length===24?rows.at(-1).id:'0';}
  if(version!==current)return;
  $('#profile-status').textContent='';
  state.rows=older?[...state.rows,...rows]:rows;state.before=String(next);$('#older-activities').hidden=!next||String(next)==='0';render();
}
document.querySelectorAll('[data-channel]').forEach(b=>b.onclick=()=>{state.channel=b.dataset.channel;document.querySelectorAll('[data-channel]').forEach(x=>x.classList.toggle('active',x===b));load().catch(error);});
function showSection(section) {
  if (!Object.hasOwn(titles, section) || !state.owner) return;
  if (!state.self && (section === 'settings' || section === 'favorites')) return;
  state.section = section;
  reference.section(section);
  ++version;
  for (const button of document.querySelectorAll('[data-section]')) {
    const selected = button.dataset.section === section;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  $('#information-section').hidden = section !== 'information';
  $('#timeline-section').hidden = section !== 'timeline' && section !== 'favorites';
  $('#settings-section').hidden = section !== 'settings';
  $('.timeline-filters').hidden = section === 'favorites' || state.audience === 'tree-only';
  $('#section-title').textContent = section === 'timeline' && state.audience === 'tree-only'
    ? '公开的树上故事' : titles[section];
  player?.setControlsHost(section === 'settings' ? settings.notificationPanel : null);
}
document.querySelectorAll('[data-section]').forEach(button => button.onclick = () => {
  showSection(button.dataset.section);
  const url = new URL(location.href);
  const next = state.section === 'settings' ? '#settings' : '';
  if (url.pathname === '/me/settings') url.pathname = '/me';
  url.hash = next;
  if (url.href !== location.href) history.replaceState(null, '', url);
  load().catch(error);
});
window.addEventListener('hashchange', () => {
  if (settingsHash()) showSection('settings');
  else if (state.section === 'settings') { showSection('timeline'); load().catch(error); }
});
$('#older-activities').onclick=()=>load(true).catch(error);
$('#publish-activity').onclick=()=>$('#profile-publish-dialog').showModal();
document.querySelectorAll('[data-close-publisher]').forEach(b=>b.onclick=()=>$('#profile-publish-dialog').close());
new ActivityPublisher($('#profile-publish-form'),api,{files:()=>[...$('#profile-media-files').files],status:$('#profile-publish-status'),onPublished:async()=>{$('#profile-publish-dialog').close();await load();}});
const reference=new ProfileReference(api,{reload:()=>load(),onError:error});
async function loadRelationship(profile) {
  const follow = $('#profile-follow');
  const message = $('#profile-message');
  const status = $('#profile-relation-status');
  const target = { id: String(profile.id) };
  try {
    const relation = await api.request(contactsApi.getFollowsId(target));
    follow.hidden = profile.canFollow !== true;
    message.hidden = relation.canMessage !== true;
    follow.textContent = relation.following ? (relation.follower ? '互相关注' : '已关注')
      : relation.follower ? '回关' : '关注';
    follow.setAttribute('aria-pressed', String(Boolean(relation.following)));
    follow.title = relation.following ? '点击取消关注' : '';
    follow.onclick = async () => {
      follow.disabled = true;
      status.textContent = '';
      try {
        await api.request(relation.following ? contactsApi.deleteFollowsId(target) : contactsApi.postFollowsId(target));
        await loadRelationship(profile);
      } catch (error) {
        status.textContent = error.message;
        if (error.uncertain) await loadRelationship(profile);
      } finally {
        follow.disabled = false;
      }
    };
    message.onclick = async () => {
      message.disabled = true;
      status.textContent = '';
      try {
        const conversation = await api.request(chatApi.postConversations({}), {
          data: { kind: 'direct', peerId: target.id },
        });
        location.assign('/phase11/?conversation=' + encodeURIComponent(conversation.id));
      } catch (error) {
        status.textContent = error.message;
        if (error.status === 403) await loadRelationship(profile);
      } finally {
        message.disabled = false;
      }
    };
  } catch (error) {
    follow.hidden = true;
    message.hidden = true;
    status.textContent = error.message;
  }
}

const settingsHash = () => location.pathname === '/me/settings'
  || ['#settings','#wish-privacy'].includes(location.hash);
const wishPolicy = $('#wish-privacy-form');
const refreshWishAudience = enhanceSelect(wishPolicy.elements.audience,'许愿树可见范围');
function displayWishPolicy(policy) {
  wishPolicy.elements.audience.value=policy.audience;
  wishPolicy.elements.minorMode.checked=policy.minorMode;
  for (const control of wishPolicy.elements) control.disabled=false;
  refreshWishAudience();
}

async function setupWishTree(profile) {
  const button = $('#profile-wish-tree');
  if (profile.self) {
    button.hidden=false;
    try {
      displayWishPolicy(await api.request(wishesApi.getWishes({})));
    } catch (error) {
      $('[data-wish-policy-status]').textContent=error.message;
    }
  } else {
    try {
      await api.request(wishesApi.getWishes({},new URLSearchParams({owner:profile.id})));
      button.href='/community/tree?owner='+encodeURIComponent(profile.id);
      button.hidden=false;
    } catch { button.hidden=true; }
  }
}

wishPolicy.onsubmit=async event=>{
  event.preventDefault();
  const status=$('[data-wish-policy-status]');
  const button=wishPolicy.querySelector('[type=submit]');
  if(button.disabled || !state.self) return;
  button.disabled=true;
  status.textContent='正在保存…';
  try {
    const policy=await api.request(wishesApi.patchWishesSettings({}),{data:{
      audience:wishPolicy.elements.audience.value,
      minorMode:String(wishPolicy.elements.minorMode.checked),
    }});
    displayWishPolicy(policy);
    status.textContent='已保存。';
  } catch(error) { status.textContent=error.message; }
  finally {button.disabled=false;}
};

async function profile({background=false}={}) {
  const p=await api.request(profilesApi.getProfilesUser({"user":(state.owner)}));$('#public-name').textContent=p.displayName;$('#public-handle').textContent='@'+p.username;const biography = $('#public-biography');
  biography.textContent = p.biography || '';
  biography.hidden = !p.biography;
  const avatar=$('#public-avatar');avatar.replaceChildren();if(p.avatarUrl){const img=element('img');img.src=p.avatarUrl;img.alt=p.displayName;avatar.append(img);}else avatar.textContent=[...p.displayName][0]||'N';
  state.self = p.self === true && String(p.id) === String(api.user?.id);
  state.audience = p.audience;
  reference.update({...p,self:state.self});
  if (p.audience === 'tree-only') state.channel='tree';
  $('#favorites-tab').hidden = !state.self;
  $('#publish-activity').hidden = !state.self;
  $('#profile-edit').hidden = !state.self;
  $('.profile-tabs').hidden = false;
  if (!state.self) void loadRelationship(p);
  $('#settings-tab').hidden = !state.self;
  if(!background){settings.setProfile(state.self ? p : null);void setupWishTree({...p,self:state.self});}
  const list=$('#public-information');list.replaceChildren();for(const [label,value] of [['显示名称',p.displayName],['用户名','@'+p.username],['简介',p.biography||'未公开']])list.append(element('dt',label),element('dd',value));
}
async function start() {
  try {
    const me = await api.restore();
    const url = new URL(location.href);
    const owner = url.searchParams.get('user') || String(me.id);
    if (!/^\d+$/.test(owner)) throw new Error('无效用户');
    state.owner = owner;
    await profile();
    player = new AnnouncementPlayer(api,$('#profile-announcements'));
    showSection(state.self && settingsHash() ? 'settings' : 'timeline');
    if(state.self && location.hash==='#wish-privacy') $('#wish-privacy').scrollIntoView();
    player.start();
    if (state.self) {
      const categories = await api.request(treeApi.getTreeCategories({}));
      for (const category of categories) {
        const option = element('option', category.name);
        option.value = category.id;
        $('#profile-publish-category').append(option);
      }
    }
    await load();
    new ServerRefresh({events:['tree.post.created','tree.post.updated','tree.post.removed'],onError:error,
      refresh:async({signal})=>{
        // Never overwrite an unfinished settings form or collapse loaded history.
        if(state.section==='settings'||$('#profile-publish-dialog').open)return;
        await profile({background:true});
        if(state.rows.length<=24)await load(false,{quiet:true});
        if(detail.dialog.open){
          try{await detail.refresh({notify:false,signal});if(!signal.aborted)await detail.comments();}
          catch(failure){if([401,403,404].includes(failure.status))detail.dialog.close();throw failure;}
        }
      }});
    const post = url.searchParams.get('post');
    if (post && state.section === 'timeline') await detail.open(post);
  } catch (e) { error(e); }
}
start();
