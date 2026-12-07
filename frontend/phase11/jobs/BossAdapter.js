/* Typed, bounded DOM reads shared by the embedded browser and future script packaging.
   No cookies, storage, fetch, form filling, click, resume upload or message sending. */
(function (root) {
  'use strict';
  function createBossAdapter(doc, location) {
    const text=(node,max=160)=>{
      const source=String(node?.textContent||'').replace(/\s+/g,' ').trim();let result='',count=0;
      for(const character of source){if(count++>=max)break;const code=character.charCodeAt(0);result+=character.length===1&&code>=0xd800&&code<=0xdfff?'\ufffd':character;}
      return result;
    };
    const visible=node=>{
      if(!node||node.hidden||!node.getClientRects().length)return false;
      if(doc.defaultView)for(let current=node;current;current=current.parentElement){
        const style=doc.defaultView.getComputedStyle(current);
        if(style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse'||Number(style.opacity)===0)return false;
      }
      return true;
    };
    const element=(scope,selectors)=>[...scope.querySelectorAll(selectors)].find(visible);
    const first=(scope,selectors,max)=>text(element(scope,selectors),max);
    function loginStatus(){
      if([...doc.querySelectorAll('.geetest_panel,.verify-dialog,.captcha-box')].some(visible))return 'verification_required';
      if([...doc.querySelectorAll('.login-register-page,.login-dialog,.login-form')].some(visible))return 'login_required';
      if([...doc.querySelectorAll('.nav-figure,.header-user-info,[ka="header-user-name"]')].some(visible))return 'logged_in_hint';
      return 'unknown';
    }
    function jobLink(raw){
      try{const u=new URL(raw,location.href);const m=/^\/job_detail\/([A-Za-z0-9_-]{1,128})\.html$/.exec(u.pathname);
        return m&&u.protocol==='https:'&&u.hostname==='www.zhipin.com'&&!u.port&&!u.username&&!u.password?{jobId:m[1],url:u.origin+u.pathname}:null;
      }catch{return null;}
    }
    function collect(){
      const jobs=[],seen=new Set();
      for(const row of doc.querySelectorAll('.job-card-wrapper,.job-card-box')){
        if(!visible(row))continue;
        const href=element(row,'a.job-card-left,a.job-name,a[href*="/job_detail/"]')?.getAttribute('href');
        const link=jobLink(href);if(!link||seen.has(link.jobId))continue;
        const title=first(row,'.job-name,.job-title',160);if(!title)continue;seen.add(link.jobId);
        if(jobs.length===20)return {jobs,limit:20,truncated:true};
        jobs.push({...link,title,company:first(row,'.company-name',160),salary:first(row,'.salary',80),location:first(row,'.job-area,.job-area-wrapper',120)});
      }
      return {jobs,limit:20,truncated:false};
    }
    function detail(){
      const link=jobLink(location.href);if(!link)return {available:false,reason:'not_job_detail'};
      return {...link,available:true,title:first(doc,'.job-banner .name h1,.job-title,.job-name',160),company:first(doc,'.company-name',160),description:first(doc,'.job-sec-text,.job-description',12000)};
    }
    return {read(action){
      const login=loginStatus();
      if(action==='login_status')return {login,evidence:'visible_dom_only'};
      if(!['collect_jobs','read_job'].includes(action))throw Error('unsupported_read_action');
      if(login==='login_required'||login==='verification_required')return {login,blocked:true};
      return {login,...(action==='collect_jobs'?collect():detail())};
    }};
  }
  if(typeof document==='undefined'&&typeof module!=='undefined'&&module.exports)module.exports={createBossAdapter};
  else root.NebulaBossAdapter=createBossAdapter(document,location);
})(globalThis);
