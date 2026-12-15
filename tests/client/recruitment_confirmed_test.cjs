/* Synthetic native-only executor behavior. No website or network calls. */
const assert=require('node:assert/strict');
const {createConfirmedRecruitment}=require('../../client/companion/RecruitmentExtension/confirmed.js');
const base={kind:'message',jobId:'synthetic_one',title:'Synthetic role',company:'Synthetic company',recipient:'Synthetic recruiter',message:'Synthetic reviewed text',resumeName:''};
function fixture(){const state={context:'first',draft:'',sends:0,evidence:0,selected:true,observe:true};const api=createConfirmedRecruitment({
 context:()=>({ready:true,contextKey:state.context}),draft:()=>state.draft,fill:text=>state.draft=text,
 canSendMessage:()=>true,sendMessage:()=>{state.sends++;if(state.observe)state.evidence++;},
 canSendResume:()=>state.selected,sendResume:()=>{state.sends++;if(state.observe)state.evidence++;},evidence:()=>state.evidence,pause:async()=>{}
});return {state,api};}
(async()=>{const checks=[];
 let f=fixture();const reviewed=await f.api.prepare(base);assert(reviewed.ready);const args={...base,contextDigest:reviewed.contextDigest};const id='a'.repeat(64);
 const results=await Promise.all([f.api.execute(id,args),f.api.execute(id,args)]);assert.equal(f.state.sends,1);assert.equal(results[0].state,'observed');assert.equal(results[1].state,'observed');checks.push('the exact confirmed action executes once even with concurrent repeats');
 f=fixture();const pending=f.api.execute(id,base);f.api.cancel(id);assert.equal((await pending).clicked,false);assert.equal(f.state.sends,0);checks.push('cancellation before impact prevents a send');
 f=fixture();const hidden=f.api.execute(id,base);f.api.cancelAll();assert.equal((await hidden).clicked,false);assert.equal(f.state.sends,0);checks.push('leaving or caching the page cancels pending effects before it can be restored');
 f=fixture();const changed=f.api.execute(id,base);f.state.draft='New unsent user draft';assert.equal((await changed).clicked,false);assert.equal(f.state.draft,'New unsent user draft');assert.equal(f.state.sends,0);checks.push('new user text appearing during preparation is preserved');
 f=fixture();const old=await f.api.prepare(base);f.state.context='different-recipient';const mismatch=await f.api.execute(id,{...base,contextDigest:old.contextDigest});assert.equal(mismatch.clicked,false);assert.equal(f.state.sends,0);checks.push('a different conversation cannot reuse the reviewed context digest');
 f=fixture();f.state.observe=false;const unknown=await f.api.execute(id,base);assert.equal(unknown.state,'uncertain');await f.api.execute(id,base);assert.equal(f.state.sends,1);checks.push('a missing website result stays uncertain without automatic retry');
 f=fixture();f.state.selected=false;const resume={...base,kind:'resume',message:'',resumeName:'synthetic.pdf'};assert.equal((await f.api.prepare(resume)).ready,false);assert.equal(f.state.sends,0);checks.push('an unselected or ambiguous attachment cannot be sent');
 f=fixture();const receipt=await f.api.execute(id,{...base,kind:'resume',message:'',resumeName:'synthetic.pdf'});assert.equal(receipt.state,'observed');assert.equal(f.state.sends,1);checks.push('an explicitly selected attachment uses one final confirmation click');
 console.log(JSON.stringify({passed:true,checks,realSends:0,externalNetwork:false}));
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
