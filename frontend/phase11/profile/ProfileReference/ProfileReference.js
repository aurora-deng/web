import {wishesApi} from '../../wishes/WishesApi/WishesApi.js?v=aaa21dfee9a5e099';
import {activitiesApi} from '../../activities/ActivitiesApi/ActivitiesApi.js?v=aaa21dfee9a5e099';
const node=(tag,text,className)=>{const value=document.createElement(tag);if(text!==undefined)value.textContent=text;if(className)value.className=className;return value;};
export class ProfileReference {
  constructor(api,{reload,onError}){
    this.api=api;this.reload=reload;this.onError=onError;this.revision=0;
    const main=document.querySelector('.profile-workspace'),content=document.querySelector('.profile-content');
    this.columns=node('div',undefined,'v5-profile-columns');content.before(this.columns);this.aside=node('aside',undefined,'v5-profile-aside');this.columns.append(content,this.aside);
    this.badge=node('span','','v5-state');document.querySelector('.profile-identity-copy').append(this.badge);
    this.stats=node('dl',undefined,'v5-profile-stats');document.querySelector('.profile-identity').after(this.stats);
    this.composer=node('section',undefined,'v5-profile-publish');this.composer.hidden=true;content.prepend(this.composer);
    const modes=node('nav');modes.setAttribute('aria-label','发布内容');
    const activity=node('button','发动态'),wish=node('a','发许愿牌');activity.type='button';wish.href='/me/wishes?compose=1';modes.append(activity,wish);this.composer.append(modes);
    this.form=document.getElementById('profile-publish-form');this.composer.append(this.form);this.form.querySelector('header').hidden=true;
    activity.onclick=()=>this.form.elements.body.focus();
    this.form.elements.body.placeholder='分享今天的进展，或一句想说的话…';this.form.elements.body.rows=3;
    this.drafts=node('section',undefined,'information-card v5-profile-drafts');this.aside.append(this.drafts);
    this.permissions=node('section',undefined,'information-card');this.aside.prepend(this.permissions);
    this.wishes=node('section',undefined,'v5-profile-wishes information-card');this.wishes.hidden=true;document.getElementById('timeline-section').append(this.wishes);
    this.form.addEventListener('input',()=>this.paintDraft());this.form.addEventListener('activity:published',()=>this.paintDraft());
    this.form.addEventListener('click',event=>{if(event.target.closest('.publisher-draft'))queueMicrotask(()=>this.paintDraft());});
    this.note=node('p','ⓘ 许愿牌默认私密，逐条预览并确认公开后才会进入广场与神树。私密愿望、收藏和其他私密动态不会随之公开。','v5-note');this.aside.append(this.note);
    document.getElementById('publish-activity').onclick=()=>{this.composer.scrollIntoView({block:'center',behavior:'smooth'});this.form.elements.body.focus();};
  }
  update(profile){
    this.profile=profile;this.composer.hidden=!profile.self||(this.activeSection&&this.activeSection!=='timeline');this.drafts.hidden=!profile.self;this.form.hidden=!profile.self;
    this.badge.textContent=profile.self?'本人视角 · 可管理':profile.friendship?'好友视角 · 按权限显示':'访客视角 · 仅公开内容';
    this.stats.replaceChildren();for(const [name,title]of [['following','关注'],['followers','粉丝'],['activities','可见动态'],['stories','公开神树内容'],['publicWishes','公开愿望']]){
      const group=node('div');group.append(node('dd',profile.stats?.[name]??'—'),node('dt',title));this.stats.append(group);
    }
    this.permissions.replaceChildren(node('h3',profile.self?'谁能看到什么':'你现在能看到'));
    for(const text of profile.self?['动态：每条设置公开、仅好友或仅自己','许愿牌：默认私密，确认公开前不同步','收藏与本机草稿：仅自己']:['基本资料与已公开的简介','公开动态'+(profile.friendship?'与仅好友动态':''),'公开的神树故事与已公开许愿牌'])this.permissions.append(node('p','✓ '+text));
    this.paintDraft();void this.loadWishes();
  }
  section(id){this.activeSection=id;this.composer.hidden=!this.profile?.self||id!=='timeline';this.aside.hidden=id==='settings';this.columns.dataset.section=id;this.stats.hidden=this.badge.hidden=id==='settings';document.body.dataset.ui='v5';}
  paintDraft(){
    if(!this.profile?.self)return;this.drafts.replaceChildren(node('h3','未发布草稿'));
    let saved;try{saved=JSON.parse(localStorage.getItem('nebula:activity-draft:1:'+this.api.user.id+':profile'));}catch{}
    if(!saved?.body){this.drafts.append(node('p','没有已保存的本机动态草稿。输入区里的内容会保持，发布前请检查可见范围。'));return;}
    this.drafts.append(node('p',String(saved.body).slice(0,80)));
    const restore=node('button','继续写');restore.type='button';restore.onclick=()=>{this.form.querySelector('.publisher-draft button:nth-child(2)')?.click();this.form.elements.body.focus();};
    const remove=node('button','丢弃草稿');remove.type='button';remove.onclick=()=>{if(!confirm('丢弃这份已保存的本机动态草稿？'))return;localStorage.removeItem('nebula:activity-draft:1:'+this.api.user.id+':profile');this.paintDraft();};this.drafts.append(restore,remove);
  }
  async loadWishes(){
    const profile=this.profile,revision=++this.revision;this.wishes.hidden=true;
    try{
      const page=await this.api.request(wishesApi.getWishes({},new URLSearchParams({owner:profile.id})));
      if(revision!==this.revision||this.profile!==profile)return;
      const items=(page.items||[]).filter(item=>profile.self||String(item.sharedPostId)!=='0');
      if(!items.length&&!profile.self)return;
      this.wishes.replaceChildren(node('h2',profile.self?'我的许愿牌':'TA 公开的许愿牌'));
      for(const item of items){
        const row=node('article',undefined,'v5-profile-wish');row.append(node('span','▮','v5-wish-glyph'),node('p',item.body));
        const shared=String(item.sharedPostId)!=='0';row.append(node('small',shared?'◎ 已公开':'♧ 仅自己'));
        const link=node('a',shared?'查看公开故事':profile.self?'预览并公开到广场':'');link.href=shared?'/community/post/'+encodeURIComponent(item.sharedPostId):'/me/wishes?share='+encodeURIComponent(item.id);row.append(link);this.wishes.append(row);
      }
      if(profile.self){const link=node('a',items.length?'管理我的许愿树':'写下一个新愿望');link.href='/me/wishes';this.wishes.append(link);}
      this.wishes.hidden=false;
    }catch(error){if(![403,404].includes(error.status)&&revision===this.revision)this.onError(error);}
  }
  visibilityControl(post){
    const button=node('button','改可见性');button.type='button';
    button.onclick=()=>{
      const dialog=node('dialog',undefined,'v5-visibility-dialog'),form=node('form');
      form.innerHTML='<h2>谁可以看这条动态</h2><label>可见范围<select name="visibility"><option value="members">公开（所有登录用户）</option><option value="friends">仅好友</option><option value="private">仅自己</option></select></label><p class="v5-note">改变范围会立即影响主页和对应的广场故事；其他愿望与动态不会改变。</p><p role="status"></p><footer><button type="button" data-cancel>取消</button><button type="submit">保存范围</button></footer>';
      form.elements.visibility.value=post.visibility;form.querySelector('[data-cancel]').onclick=()=>dialog.close();
      form.onsubmit=async event=>{event.preventDefault();const visibility=form.elements.visibility.value;if(visibility==='members'&&post.visibility!=='members'&&!confirm('确认公开这条动态？所有登录用户都能查看。'))return;const submit=form.querySelector('[type=submit]');submit.disabled=true;
        try{await this.api.request(activitiesApi.patchActivitiesPost({post:post.id}),{data:{visibility,version:String(post.version),publicConfirmed:String(visibility==='members')}});dialog.close();await this.reload();}
        catch(error){form.querySelector('[role=status]').textContent=error.status===404||error.status===405?'当前服务尚未提供逐条修改范围，请先更新服务。':error.message;}finally{submit.disabled=false;}};
      dialog.append(form);document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
    };return button;
  }
}
