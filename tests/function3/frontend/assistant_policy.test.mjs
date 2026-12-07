import test from 'node:test';
import assert from 'node:assert/strict';
import {readAssistantPolicy,saveAssistantPolicy,policyMessages,canWrite} from '../../../frontend/phase11/shared/AssistantPanel/AssistantPolicy.js';
import {completedTurns} from '../../../frontend/phase11/shared/PersonalAgent/ContextWindow.js';

test('cancelled or unanswered requests never leak into the next model turn while UI history is retained',()=>{
  const messages=[{role:'user',content:'answered'},{role:'assistant',content:'ok'},
    {role:'user',content:'cancelled'},{role:'assistant',content:'partial',finish:'stopped'},
    {role:'user',content:'no answer yet'}];
  assert.deepEqual(completedTurns(messages).map(row=>row.content),['answered','ok']);
  assert.equal(messages.length,5);
  messages.push({role:'user',content:'retry'},{role:'assistant',content:'valid',finish:'length'});
  assert.deepEqual(completedTurns(messages).map(row=>row.content),['answered','ok','retry','valid']);
});

test('assistant action limits default to read and persist separately per account and surface',()=>{
  const rows=new Map(),storage={getItem:key=>rows.get(key),setItem:(key,value)=>rows.set(key,value)};
  assert.equal(canWrite(readAssistantPolicy('1','friend',storage)),false);
  saveAssistantPolicy('1','friend',{permission:'confirm',persona:'career'},storage);
  assert.deepEqual(readAssistantPolicy('1','friend',storage),{permission:'confirm',persona:'career'});
  assert.equal(canWrite(readAssistantPolicy('2','friend',storage)),false);
  assert.equal(canWrite(readAssistantPolicy('1','study',storage)),false);
  assert.equal(canWrite(saveAssistantPolicy('1','friend',{permission:'administrator',persona:'unknown'},storage)),false);
});

test('persona and bounded action scope become actual model context without mutating conversation history',()=>{
  const original=[{role:'system',content:'Synthetic context'},{role:'user',content:'Synthetic question'}];
  const messages=policyMessages(original,{permission:'read',persona:'career'});
  assert.match(messages[0].content,/求职顾问/);assert.match(messages[0].content,/不能创建或确认写入任务/);
  assert.match(messages[0].content,/Synthetic context/);assert.equal(original[0].content,'Synthetic context');
  assert.equal(policyMessages([original[1]],{permission:'confirm',persona:'study'})[0].role,'system');
});
