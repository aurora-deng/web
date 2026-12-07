import test from 'node:test';
import assert from 'node:assert/strict';
import {ServerRefresh} from '../../../frontend/phase11/shared/ServerRefresh/ServerRefresh.js';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(refresh,{hidden=false,unsupported=false}={}) {
  const root=new EventTarget();root.hidden=hidden;
  const host=new EventTarget(),timers=new Map(),intervals=new Map();let id=0;
  host.setTimeout=callback=>{timers.set(++id,callback);return id;};host.clearTimeout=id=>timers.delete(id);
  host.setInterval=callback=>{intervals.set(++id,callback);return id;};host.clearInterval=id=>intervals.delete(id);
  const source=new EventTarget();let closed=false;source.close=()=>closed=true;
  const sync=new ServerRefresh({root,host,refresh,events:['tree.post.created','tree.post.updated'],
    open:()=>{if(unsupported)throw Error('not supported');return source;}});
  const flush=()=>{const work=[...timers.values()];timers.clear();for(const task of work)task();};
  return {sync,root,host,source,timers,intervals,flush,get closed(){return closed;}};
}
test('notification bursts fetch once; a change arriving during a fetch is reconciled after it',async()=>{
  let release,calls=0;
  const x=fixture(()=>{calls++;return calls===1?new Promise(r=>release=r):Promise.resolve();});
  x.source.dispatchEvent(new Event('tree.post.created'));x.source.dispatchEvent(new Event('tree.post.updated'));
  assert.equal(x.timers.size,1);x.flush();assert.equal(calls,1);
  x.source.dispatchEvent(new Event('tree.post.updated'));x.flush();assert.equal(calls,1);
  release();await tick();x.flush();await tick();assert.equal(calls,2);x.sync.dispose();
});
test('hidden pages do not fetch; returning to the page catches up',async()=>{
  let calls=0;const x=fixture(async()=>calls++,{hidden:true});
  x.source.dispatchEvent(new Event('tree.post.created'));for(const task of x.intervals.values())task();x.flush();assert.equal(calls,0);
  x.root.hidden=false;x.root.dispatchEvent(new Event('visibilitychange'));x.flush();await tick();assert.equal(calls,1);x.sync.dispose();
});
test('SSE reconnect and online recovery fetch authoritative state without reading notification bodies',async()=>{
  let calls=0;const x=fixture(async()=>calls++);
  x.source.dispatchEvent(new Event('open'));x.flush();await tick();
  x.source.dispatchEvent(new Event('open'));x.host.dispatchEvent(new Event('online'));x.flush();await tick();assert.equal(calls,2);x.sync.dispose();
});
test('unsupported SSE keeps focus and interval recovery; page exit cancels work and timers',async()=>{
  let signal;const x=fixture(async options=>{signal=options.signal;},{unsupported:true});
  x.host.dispatchEvent(new Event('focus'));x.flush();await tick();assert(signal);
  x.host.dispatchEvent(new Event('pagehide'));assert(signal.aborted);assert.equal(x.intervals.size,0);
  x.host.dispatchEvent(new Event('focus'));assert.equal(x.timers.size,0);
});
