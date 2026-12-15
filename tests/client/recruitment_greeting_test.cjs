/* Synthetic first-contact effects only. No account, website or network access. */
const assert=require('node:assert/strict');
const {createConfirmedGreeting,NEBULA_GREETING_POLICY}=require('../../client/companion/RecruitmentExtension/greeting.js');
const args={kind:'greeting',jobId:'synthetic_first',title:'Synthetic role',company:'Synthetic company',recipient:'该岗位招聘方',message:NEBULA_GREETING_POLICY,resumeName:''};
function fixture(){
 const state={ready:true,key:'role-v1',ledger:false,clicks:0,observed:false,observe:true,blocked:false,events:[],persistError:false};
 const api=createConfirmedGreeting({
  context:(_,id)=>({ready:state.ready&&(!state.ledger||id==='a'.repeat(64)),contextKey:state.key,note:'synthetic blocked'}),
  evidence:()=>state.observed,before:()=>state.events.push('before'),after:()=>state.events.push('after'),
  reserve:async()=>{if(state.persistError)throw Error('synthetic disk failure');state.events.push('durable');state.ledger=true;return true;},
  canClick:()=>!state.blocked,click:()=>{state.events.push('click');state.clicks++;if(state.observe)state.observed=true;},
  finish:async(_,__,result)=>{state.events.push('finish');state.result=result;},pause:async()=>{}
 });return {state,api};
}
(async()=>{let count=0;
 let f=fixture(),id='a'.repeat(64),prepared=await f.api.prepare(args);assert(prepared.ready);const confirmed={...args,contextDigest:prepared.contextDigest};
 const [one,two]=await Promise.all([f.api.execute(id,confirmed),f.api.execute(id,confirmed)]);assert.equal(one.state,'observed');assert.equal(two.state,'observed');assert.equal(f.state.clicks,1);assert(f.state.events.indexOf('durable')<f.state.events.indexOf('click'));count++;
 f=fixture();assert.equal((await f.api.prepare({...args,message:'unreviewed arbitrary text'})).ready,false);assert.equal((await f.api.prepare({...args,resumeName:'not-approved.pdf'})).ready,false);assert.equal(f.state.clicks,0);count++;
 f=fixture();f.state.observed=true;assert.equal((await f.api.prepare(args)).state,'existing_contact');assert.equal((await f.api.execute(id,args)).clicked,false);count++;
 f=fixture();f.state.ledger=true;assert.equal((await f.api.execute(id,args)).clicked,false);assert.equal(f.state.clicks,0);count++;
 f=fixture();f.state.ready=false;assert.equal((await f.api.execute(id,args)).clicked,false);count++;
 f=fixture();prepared=await f.api.prepare(args);f.state.key='another-role';assert.equal((await f.api.execute(id,{...args,contextDigest:prepared.contextDigest})).clicked,false);count++;
 f=fixture();let running=f.api.execute(id,args);f.api.cancel(id);assert.equal((await running).clicked,false);assert.equal(f.state.clicks,0);count++;
 f=fixture();running=f.api.execute(id,args);f.api.cancelAll();assert.equal((await running).clicked,false);count++;
 f=fixture();f.state.persistError=true;assert.equal((await f.api.execute(id,args)).clicked,false);assert.equal(f.state.clicks,0);count++;
 f=fixture();f.state.blocked=true;assert.equal((await f.api.execute(id,args)).clicked,false);assert(f.state.ledger);assert.equal(f.state.clicks,0);count++;
 f=fixture();f.state.observe=false;assert.equal((await f.api.execute(id,args)).state,'uncertain');await f.api.execute(id,args);assert.equal(f.state.clicks,1);assert(f.state.ledger);count++;
 f=fixture();assert.equal((await f.api.execute('invalid',args)).clicked,false);count++;
 console.log(JSON.stringify({passed:true,checks:count,realGreetings:0,externalNetwork:false}));
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
