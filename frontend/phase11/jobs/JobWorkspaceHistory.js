import {hasSubmissionAfterOpening} from './JobResponseSummary.js?v=19378cc96c58ecd8';

export function jobHistoryStorageKey(owner) {
  const account=String(owner || '');
  if (!/^[1-9][0-9]{0,19}$/.test(account)) throw new Error('登录后可保存本机求职记录。');
  return 'nebula:career-local:' + account;
}

export function applicationReceiptState(record) {
  if (record.submittedAt) return {state:'application_evidence', label:'备份中已匹配投递凭证'};
  if (record.reviewedAt) return {state:'application_review', label:'待核对投递凭证'};
  return {state:'application_opened', label:'已发起'};
}

export function jobWorkspaceHistory(getOwner, registry) {
  function load() {
    const storageKey=jobHistoryStorageKey(getOwner());
    let data;
    try { data=JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch { data={}; }
    return {storageKey,saved:Array.isArray(data?.saved)?data.saved:[],opened:Array.isArray(data?.opened)?data.opened:[]};
  }

  function verified(job) {
    if (!job?.url || typeof job.key !== 'string') return false;
    const platform=registry.get(job.platform);
    const id=platform?.parseJobUrl(job.url);
    return Boolean(id && job.key===platform.id+':'+id);
  }

  function saveChange(change) {
    const {storageKey,saved,opened}=load();
    const next={saved,opened};
    change(next);
    localStorage.setItem(storageKey,JSON.stringify(next));
  }

  function card(job) {
    return {key:job.key,platform:job.platform,url:job.url,title:job.title,company:job.company,city:job.city,
      education:job.education,experience:job.experience,salary:job.salary,industry:job.industry,
      description:'',score:null,status:'ready',updatedAt:''};
  }

  return {
    saved() { return load().saved.filter(verified); },
    toggle(job) {
      if (!verified(job)) throw new Error('收藏需要可核对的原岗位链接。');
      let added=false;
      saveChange(data=>{
        added=!data.saved.some(item=>item.key===job.key);
        if (added && data.saved.length>=200) throw new Error('本机收藏已达 200 条。');
        data.saved=added?[card(job),...data.saved]:data.saved.filter(item=>item.key!==job.key);
      });
      return added;
    },
    opened(job) { return load().opened.find(item=>item.key===job.key); },
    recordOpening(job) {
      if (!verified(job)) throw new Error('投递需要可核对的原岗位链接。');
      saveChange(data=>{
        const old=data.opened.find(item=>item.key===job.key);
        if (old) return;
        data.opened=[{...card(job),openedAt:Date.now()},...data.opened.filter(item=>item.key!==job.key)].slice(0,200);
      });
    },
    reconcile(jobs) {
      const byKey=new Map(jobs.filter(verified).map(job=>[job.key,job]));
      const reviewedAt=Date.now();
      saveChange(data=>{
        data.opened=data.opened.map(record=>{
          if (record.submittedAt) return record;
          const job=byKey.get(record.key);
          if (job?.url!==record.url) return record;
          if (hasSubmissionAfterOpening(job.activity,record.openedAt)) {
            return {...record,reviewedAt,submittedAt:job.activity.submittedAt};
          }
          return {...record,reviewedAt};
        });
      });
    },
    receipts() { return load().opened.filter(verified); },
  };
}
