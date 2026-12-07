import test from 'node:test';
import assert from 'node:assert/strict';
import {demoOperations} from '../../../frontend/phase11/study/StudyWorkspace/StudyDemoData.js';

test('showcase import only appends labelled synthetic rows and preserves existing records',()=>{
  const original={notes:[{id:'my-note',title:'Existing personal note'}]};
  const snapshot=structuredClone(original),rows=demoOperations(original,'2026-12-06');
  assert(rows.length>20);assert(rows.every(row=>row.kind==='upsert'&&row.baseExists===false&&row.fields.demo===true&&row.id.startsWith('v5-demo-')));
  assert.deepEqual(original,snapshot);assert(!rows.some(row=>row.id==='my-note'));
  const state=structuredClone(original);for(const row of rows)(state[row.collection]??=[]).push({id:row.id,...row.fields});
  state.notes.find(row=>row.id==='v5-demo-note-0').title='My edited demo note';
  assert.deepEqual(demoOperations(state,'2026-12-07'),[]);
});
