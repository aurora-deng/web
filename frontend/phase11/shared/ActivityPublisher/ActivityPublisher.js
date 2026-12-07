import { activitiesApi } from "../../activities/ActivitiesApi/ActivitiesApi.js?v=43914d5e2e64ea2c";
import { MediaUploader } from '../MediaUploader/MediaUploader.js?v=43914d5e2e64ea2c';
import { paintUploadCapabilities } from '../UploadCapabilities/UploadCapabilities.js?v=43914d5e2e64ea2c';
import { attachActivityDraft, activityDraftValues } from './ActivityDraft.js?v=43914d5e2e64ea2c';
/** 树和主页共用一条发布链路；公开范围确认进入服务器契约，不能只改 UI 提示。 */
export class ActivityPublisher {
  constructor(form,api,{initialDestination='profile',files=()=>[],status,onPublished}) {
    this.form=form;this.api=api;this.files=files;this.status=status;this.onPublished=onPublished;this.uploader=new MediaUploader(api);
    // Read rules when the publisher is opened/used, after the owning page restored its login.
    form.addEventListener('focusin',()=>paintUploadCapabilities(api,form).catch(error=>{this.status.textContent=error.message;}),{once:true});
    const box=document.createElement('section');box.className='publisher-audience';
    box.innerHTML='<label>发布到<select name="destination"><option value="profile">个人主页</option><option value="tree">缘生-广场</option><option value="both">主页与缘生-广场</option></select></label><label>谁可以看<select name="visibility"><option value="friends">好友可见</option><option value="members">全站可见</option><option value="followers">关注者可见</option><option value="private">仅自己</option></select></label><label class="publisher-public-confirm" hidden><input name="publicConfirmed" type="checkbox">我确认：缘生-广场内容对所有登录用户可见</label>';
    const header=form.querySelector('header');if(header)header.after(box);else form.prepend(box);
    form.elements.destination.value=initialDestination;form.elements.visibility.value=initialDestination==='profile'?'friends':'members';
    const change=()=>{
      const publicStory=form.elements.destination.value!=='profile' && form.elements.visibility.value==='members';
      box.querySelector('.publisher-public-confirm').hidden=!publicStory;
      form.elements.publicConfirmed.required=publicStory;
    };
    form.elements.destination.addEventListener('change',()=>{form.elements.publicConfirmed.checked=false;if(form.elements.destination.value==='profile')form.elements.visibility.value='friends';change();});
    form.elements.visibility.addEventListener('change',()=>{form.elements.publicConfirmed.checked=false;change();});
    this.updateAudience=change;change();form.addEventListener('submit',event=>{event.preventDefault();this.submit();});
    const mediaInput=form.querySelector('input[type=file]');
    if(mediaInput){
      const preview=document.createElement('ul');
      preview.className='publisher-media-grid';
      preview.setAttribute('aria-label','已选择的图片');
      preview.hidden=true;
      (mediaInput.closest('label') || mediaInput).after(preview);
      let objectUrls=[];
      const resetPreview=()=>{
        for(const url of objectUrls) URL.revokeObjectURL(url);
        objectUrls=[];
        preview.replaceChildren();
        preview.hidden=true;
      };
      mediaInput.addEventListener('change',()=>{
        resetPreview();
        const images=[...mediaInput.files].filter(file=>file.type.startsWith('image/'));
        for(const file of images.slice(0,9)){
          const url=URL.createObjectURL(file);
          objectUrls.push(url);
          const item=document.createElement('li'),image=document.createElement('img');
          image.src=url;
          image.alt=file.name;
          item.append(image);
          preview.append(item);
        }
        preview.hidden=!images.length;
        if(images.length>9) this.status.textContent='一次最多选择九张图片，请重新选择。';
      });
      form.addEventListener('reset',resetPreview);
      window.addEventListener('pagehide',resetPreview,{once:true});
    }
    this.draft = attachActivityDraft(form, {
      account: () => api.user?.id, scope: initialDestination, status,
      updateAudience: change, busy: () => this.busy,
    });
  }
  async submit() {
    if(this.busy||!this.form.reportValidity())return;
    const form=this.form,values=new FormData(form),body=String(values.get('body')||'').trim();
    const draftOwner = this.api.user?.id;
    const submittedDraft = activityDraftValues(form);
    const destination=form.elements.destination.value,visibility=form.elements.visibility.value;
    if([...body].length>2000){this.status.textContent='正文最多 2,000 字。';return;}
    const data={body,destination,visibility,categoryId:String(values.get('categoryId')||'0'),mood:String(values.get('mood')||''),
      tags:String(values.get('tags')||'').trim().split(/\s+/u).filter(Boolean).join('\n'),fileIds:'',publicConfirmed:String(form.elements.publicConfirmed.checked)};
    if(destination!=='profile'&&data.categoryId==='0'){this.status.textContent='发布到缘生-广场时请选择主题分类。';return;}
    const files=this.files();
    if(files.filter(file=>file.type.startsWith('image/')).length>9 ||
       files.filter(file=>file.type.startsWith('audio/')).length>1 || files.length>10){
      this.status.textContent='可以发布最多九张图片和一条语音。';
      return;
    }
    this.status.classList.remove('error');
    const submit=form.querySelector('button[type="submit"],button:not([type])');this.busy=true;submit.disabled=true;
    try {
      const ids=[];for(const file of files){this.status.textContent=`正在上传并校验 ${file.name}`;ids.push(await this.uploader.upload(file));}
      data.fileIds=ids.join(',');const signature=JSON.stringify(data);
      if(this.signature!==signature){this.signature=signature;this.requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');}data.requestId=this.requestId;
      const post=await this.api.request(activitiesApi.postActivities({}),{method:'POST',data});
      this.draft.published(draftOwner, submittedDraft);
      this.signature='';this.status.textContent='已发布';form.reset();
      form.elements.destination.value=destination;form.elements.visibility.value=visibility;this.updateAudience();
      form.dispatchEvent(new CustomEvent('activity:published',{detail:post}));await this.onPublished(post);
    }catch(error){this.status.textContent=error.message;this.status.classList.add('error');}
    finally{this.busy=false;submit.disabled=false;}
  }
}
