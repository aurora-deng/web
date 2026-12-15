/* Only public job fields and bounded status flags leave extension storage. */
(() => {
  'use strict';
  const store='cpp-helper-v1',states=new Set(['ready','ready_review','review','excluded','contacted','submitted','existing','pending','uncertain','jd_timeout','rejected','filtered','archived']);
  const text=(value,n=160)=>typeof value==='string'?Array.from(value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,'').trim()).slice(0,n).join('').replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g,'[手机号已移除]').replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,'[邮箱已移除]'):'';
  let cached=null;
  function project(source){
    const jobs=[],seen=new Set();
    for(const job of (Array.isArray(source?.jobs)?source.jobs:[]).slice(0,20000)){
      let id;try{const url=new URL(job.url);id=/^\/job_detail\/([A-Za-z0-9_-]{1,128})\.html$/.exec(url.pathname)?.[1];if(url.origin!=='https://www.zhipin.com'||url.username||url.password||!id||seen.has(id))continue;}catch{continue;}
      seen.add(id);const rejected=job.candidateFiltered||job.assessment?.status==='excluded'||job.assessment?.status==='rejected'||job.assessment?.reject?.length||job.complete===true&&Number.isFinite(job.assessment?.score)&&job.assessment.score<(Number(source?.profile?.minOverallScore)||0);
      const history=job.attemptedAt||job.contactedAt||job.submittedAt||['contacted','submitted','existing','pending','uncertain'].includes(job.status);
      if((rejected||['excluded','rejected','filtered'].includes(job.status))&&!history)continue;
      const status=job.archived?'archived':rejected?'filtered':states.has(job.status)?job.status:'uncertain';
      const observed=(job.status==='submitted'||job.attachmentQueueState==='sent')&&job.attachmentQueueState==='sent'&&typeof job.evidence==='string'&&job.evidence.length>0;
      jobs.push({jobId:id,url:'https://www.zhipin.com/job_detail/'+id+'.html',title:text(job.title),company:text(job.company),city:text(job.city,80),salary:text(job.salary,80),education:text(job.education,80),experience:text(job.experience,80),industry:text(job.industry,80),tags:text(Array.isArray(job.tags)?job.tags.filter(v=>typeof v==='string').join('；'):job.tags,240),description:text(job.description,12000),score:Number.isFinite(job.assessment?.score)?Math.max(0,Math.min(100,job.assessment.score)):null,status,complete:job.complete===true,updatedAt:text(job.updatedAt||job.collectedAt,40),contactedAt:text(job.contactedAt,40),submittedAt:text(job.submittedAt,40),submission:observed?'evidenced':['contacted','existing'].includes(job.status)?'contacted':job.status==='submitted'||['pending','uncertain'].includes(job.status)&&typeof job.attemptedAt==='string'&&job.attemptedAt?'unverified':'none'});
    }
    const signature=JSON.stringify(jobs);let hash=2166136261;for(let i=0;i<signature.length;i++)hash=Math.imul(hash^signature.charCodeAt(i),16777619)>>>0;
    return {jobs,revision:hash.toString(16)+'_'+jobs.length.toString(16)};
  }
  Object.defineProperty(globalThis,'NebulaJobCatalog',{value:Object.freeze({
    observe(source){const next=project(source),changed=next.revision!==cached?.revision;cached=next;return changed;},
    async read(args){
      if(!args||Object.keys(args).length!==1||!Number.isInteger(args.cursor)||args.cursor<0||args.cursor>20000)throw Error('Invalid catalog cursor');
      if(!cached){const data=await chrome.storage.local.get(store);cached=project(data[store]);}
      if(args.cursor>cached.jobs.length)throw Error('Catalog cursor out of range');
      const rows=[];let cursor=args.cursor,bytes=0;
      while(cursor<cached.jobs.length&&rows.length<20){const job=cached.jobs[cursor],size=new TextEncoder().encode(JSON.stringify(job)).byteLength;if(rows.length&&bytes+size>56000)break;if(size>56000)throw Error('Oversized job');rows.push(job);bytes+=size;cursor++;}
      return {version:1,revision:cached.revision,total:cached.jobs.length,cursor:args.cursor,next:cursor<cached.jobs.length?cursor:null,jobs:rows};
    }
  }),writable:false,configurable:false});
})();
