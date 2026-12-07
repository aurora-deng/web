import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const context={module:{exports:{}},URL};vm.runInNewContext(readFileSync(new URL('../../../frontend/phase11/jobs/BossAdapter.js',import.meta.url),'utf8'),context);
const {createBossAdapter}=context.module.exports;
const node=(value)=>({textContent:value,hidden:false,getClientRects:()=>[{}]});
function fixture({login='logged_in_hint',rows=[],detail=false}={}){
 const selectors={'.nav-figure,.header-user-info,[ka="header-user-name"]':login==='logged_in_hint'?[node('private account label')]:[],'.geetest_panel,.verify-dialog,.captcha-box':login==='verification_required'?[node('captcha')]:[],'.login-register-page,.login-dialog,.login-form':login==='login_required'?[node('login')]:[],'.job-card-wrapper,.job-card-box':rows};
 const doc={querySelectorAll:s=>Object.hasOwn(selectors,s)?selectors[s]:[node(s.includes('job-sec-text')?'x'.repeat(20000):'Synthetic role')]};
 return createBossAdapter(doc,{href:detail?'https://www.zhipin.com/job_detail/abc123.html?secret=hidden#private':'https://www.zhipin.com/web/geek/job'});
}
const row=(url,title='C++ engineer')=>({...node(''),querySelectorAll:s=>[s.startsWith('a.')?{...node(title),getAttribute:()=>url}:node(title)]});
test('BOSS reads are bounded, deduplicated and omit query, account labels and DOM markup',()=>{
 const rows=[row('javascript:alert(1)'),row('https://evil/job_detail/attack.html'),...Array.from({length:25},(_,i)=>row('/job_detail/id'+i+'.html?token=hidden'))];
 const result=fixture({rows}).read('collect_jobs');assert.equal(result.jobs.length,20);assert(result.truncated);assert.equal(result.login,'logged_in_hint');
 assert(!JSON.stringify(result).includes('hidden'));assert(!JSON.stringify(result).includes('private account'));
 assert.equal(fixture({rows:[row('/job_detail/id.html'),row('/job_detail/id.html')]}).read('collect_jobs').jobs.length,1);
});
test('verification and login gates return no job data; DOM hints are distinguished from verified sessions',()=>{
 for(const login of ['login_required','verification_required'])assert.deepEqual(JSON.parse(JSON.stringify(fixture({login,rows:[row('/job_detail/id.html')]}).read('collect_jobs'))),{login,blocked:true});
 assert.deepEqual(JSON.parse(JSON.stringify(fixture({login:'unknown'}).read('login_status'))),{login:'unknown',evidence:'visible_dom_only'});
 assert.throws(()=>fixture().read('submit_application'),/unsupported_read_action/);
});
test('job detail stays on the exact public job path and caps returned text',()=>{
 assert.equal(fixture().read('read_job').available,false);
 const result=fixture({detail:true}).read('read_job');assert.equal(result.jobId,'abc123');assert.equal(result.description.length,12000);assert.equal(result.url,'https://www.zhipin.com/job_detail/abc123.html');
});

test('more-results flag counts visible unique jobs instead of duplicate containers',()=>{
 const rows=Array.from({length:20},(_,i)=>row('/job_detail/id'+i+'.html')).flatMap(value=>[value,value]);
 const hidden=row('/job_detail/hidden.html');hidden.hidden=true;
 const result=fixture({rows:[hidden,row('/job_detail/untitled.html',''),row('https://fixture@www.zhipin.com/job_detail/userinfo.html'),...rows]}).read('collect_jobs');
 assert.equal(result.jobs.length,20);assert.equal(result.truncated,false);
 assert.equal(fixture({rows:[...rows,row('/job_detail/extra.html')]}).read('collect_jobs').truncated,true);
});

test('text caps preserve complete Unicode code points within the native byte limits',()=>{
 const result=fixture({rows:[row('/job_detail/emoji.html','😀'.repeat(200))]}).read('collect_jobs');
 assert.equal([...result.jobs[0].title].length,160);assert.equal(Buffer.byteLength(result.jobs[0].title,'utf8'),640);
 const malformed=fixture({rows:[row('/job_detail/repair.html','角色\ud800')]}).read('collect_jobs');assert.equal(malformed.jobs[0].title,'角色\ufffd');
});
