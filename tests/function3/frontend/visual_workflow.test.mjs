import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {checkedWorkflow,createNativeWorkflowReads,createVisualWorkflow,createWorkflowTrace,visualWorkflowTemplate} from '../../../frontend/phase11/shared/AgentRuntime/VisualWorkflow.js';

const values={browser_info:{nativeBrowserInfo:true,url:'https://www.zhipin.com/web/geek/job'},login_status:{login:'logged_in_hint'},collect_jobs:{jobs:[{title:'Synthetic C++ job'},{title:'Synthetic Python job'}]}};
const native=()=>({calls:[],async read(action,signal){signal?.throwIfAborted();this.calls.push(action);await wait(2);return {value:values[action],browserSessionId:'synthetic-browser-1'};}});
test('the visual graph executes real adapters in dependency order and carries one run context',async()=>{
  const adapter=native(),events=[],runner=createVisualWorkflow({native:adapter,onEvent:e=>events.push(e)}),result=await runner.run(visualWorkflowTemplate());
  assert.equal(result.state,'completed');assert.deepEqual(adapter.calls,['browser_info','login_status','collect_jobs']);assert.equal(result.outputs.get('step3').jobs.length,2);
  assert.equal(new Set(events.map(e=>e.fields.runId)).size,1);assert.equal(result.context.runId,events[0].fields.runId);assert.equal(result.context.browserSessionId,'synthetic-browser-1');
  const records=result.trace.export().traceEvents;assert(records.every(e=>e.ph==='X'&&e.dur>0));assert(records.some(e=>e.name==='native.read'&&e.args.parentCallId));assert.equal(records[0].args.runId,result.context.runId);
});
test('each run snapshots the definition and applies declared keyword/limit filters',async()=>{
  const adapter=native(),definition=visualWorkflowTemplate();definition.nodes[2].parameters={limit:1,keywords:['Python']};
  const pending=createVisualWorkflow({native:adapter}).run(definition);definition.nodes.length=0;const result=await pending;assert.equal(result.outputs.get('step3').jobs[0].title,'Synthetic Python job');
});
test('a human confirmation barrier blocks every successor without dispatching a write',async()=>{
  const definition=visualWorkflowTemplate();definition.nodes[1].type='human.confirm';definition.nodes[2].type='boss.submit_application';const adapter=native();
  await assert.rejects(createVisualWorkflow({native:adapter}).run(definition),error=>error.code==='approval_required'&&error.workflow.state==='awaiting_confirmation');assert.deepEqual(adapter.calls,['browser_info']);
});
test('cycles, duplicate edges, unknown nodes and absent identifiers fail before invocation',()=>{
  for(const mutate of [d=>d.edges.push({from:'step4',to:'step1'}),d=>d.edges.push(d.edges[0]),d=>d.nodes[0].type='eval.script',d=>delete d.nodes[0].id]){const value=visualWorkflowTemplate();mutate(value);assert.throws(()=>checkedWorkflow(value));}
});
test('only registered available read skills can reach the existing Agent invocation',async()=>{
  const calls=[],spec={name:'fleet.fleet.overview',effect:'read',version:2,availability:'configured'};
  const runner=createVisualWorkflow({skills:()=>[spec],invokeSkill:async(skill,parameters)=>{calls.push({skill,parameters});return {source:'synthetic-adapter',tasks:[]};}});
  assert.equal((await runner.run(visualWorkflowTemplate('fleet'))).state,'completed');assert.equal(calls.length,1);spec.effect='external';await assert.rejects(runner.run(visualWorkflowTemplate('fleet')),{code:'denied'});assert.equal(calls.length,1);
});
test('embodied visual controls remain an explicit simulation and default to a safety hold',async()=>{
  const definition=visualWorkflowTemplate('embody'),runner=createVisualWorkflow();let result=await runner.run(definition);assert.deepEqual([result.outputs.get('step1').simulation,result.outputs.get('step1').state],[true,'hold']);
  definition.nodes[0].parameters={frameState:'clear',approved:true};result=await runner.run(definition);assert.equal(result.outputs.get('step1').state,'proposal');assert.equal(result.outputs.get('step1').approvalRequired,true);
});
test('cancellation and duplicate admission cannot reach later nodes',async()=>{
  const controller=new AbortController(),adapter=native();adapter.read=async(action,signal)=>{adapter.calls.push(action);await wait(80,undefined,{signal});return {value:values[action],browserSessionId:'synthetic-browser-1'};};
  const runner=createVisualWorkflow({native:adapter}),pending=runner.run(visualWorkflowTemplate(),controller.signal);await assert.rejects(runner.run(visualWorkflowTemplate()),{code:'busy'});controller.abort(new DOMException('synthetic stop','AbortError'));await assert.rejects(pending,{name:'AbortError'});assert(adapter.calls.length<=1);
});
test('trace export uses observed timings and excludes parameters, errors and private content',async()=>{
  const trace=createWorkflowTrace();await trace.call('native.read',{workflowId:'workflow.v1',runId:'synthetic-run',nodeId:'step1',url:'https://private.example',Cookie:'SENSITIVE',parameters:{jd:'PRIVATE_JD'}},'',async()=>wait(4));
  const exported=JSON.stringify(trace.export());assert(!/PRIVATE|SENSITIVE|example|Cookie|parameters/.test(exported));assert(trace.export().traceEvents[0].dur>=2000);
});
test('native read adapter rejects write actions and mismatched browser sessions',async()=>{
  const listeners=new Set(),posts=[],bridge={addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn),postMessage:row=>posts.push(row)},adapter=createNativeWorkflowReads(bridge),emit=row=>listeners.forEach(fn=>fn({data:row}));
  await assert.rejects(adapter.read('greeting_confirm'),{code:'denied'});assert.equal(posts.length,0);
  let task=adapter.read('browser_info');emit({type:'nebula-browser-result',requestId:'forged',ok:true,browserSessionId:'forged'});assert.equal(posts.length,1);emit({type:'nebula-browser-result',requestId:posts[0].requestId,ok:true,browserSessionId:'synthetic-1',value:values.browser_info});await task;
  task=adapter.read('login_status');emit({type:'nebula-browser-result',requestId:posts[1].requestId,ok:true,browserSessionId:'synthetic-2',value:values.login_status});await assert.rejects(task,{code:'scope_changed'});adapter.dispose();assert.equal(listeners.size,0);
});
test('job/session changes and login failures stop reads without navigation or retries',async()=>{
  const adapter=native();adapter.read=async(action)=>{adapter.calls.push(action);return {value:action==='login_status'?{login:'verification_required'}:values[action],browserSessionId:'synthetic-browser-1'};};await assert.rejects(createVisualWorkflow({native:adapter}).run(visualWorkflowTemplate()),{code:'login_required'});assert.deepEqual(adapter.calls,['browser_info','login_status']);
  const definition=visualWorkflowTemplate();definition.nodes[0].parameters.url='https://www.liepin.com/';const other=native();await assert.rejects(createVisualWorkflow({native:other}).run(definition),{code:'site_changed'});assert.deepEqual(other.calls,['browser_info']);
});
