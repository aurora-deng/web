import test from 'node:test';
import assert from 'node:assert/strict';
import {PublicTreeFeed} from '../../../frontend/phase11/tree/PublicTree/PublicTreeFeed.js';
const a={id:'1',categoryId:'11',treeChannel:true,visibility:'members'},b={id:'2',categoryId:'22',treeChannel:true,visibility:'members'};
function api(calls=[],delay=()=>Promise.resolve()) {return {async request({path}){
  const url=new URL(path,'http://fixture');calls.push(url);
  if(url.pathname==='/api/tree/posts'){await delay(url);return {posts:[a,b,{...a,id:'3',visibility:'private'}]};}
  if(url.pathname==='/api/tree/ranking')return {entries:[{postId:'2'}]};
  if(url.pathname==='/api/wishes/rank')return [{postId:'2',rank:1}];
  throw Error('Unexpected read');
}};}
test('category applies to the feed, rankings and ranked additions; other categories never leak back in',async()=>{
  const calls=[],reader=new PublicTreeFeed(api(calls));const result=await reader.read('11');
  assert.deepEqual(result.posts,[a]);
  for(const u of calls.filter(u=>['/api/tree/posts','/api/tree/ranking'].includes(u.pathname)))assert.equal(u.searchParams.get('category'),'11');
  assert(calls.some(u=>u.searchParams.get('ids')==='2'));
});
test('rapid category changes discard the slow old response even if transport ignores cancellation',async()=>{
  let release;const reader=new PublicTreeFeed(api([],url=>url.searchParams.get('category')==='11'&&!url.searchParams.has('ids')?new Promise(r=>release=r):Promise.resolve()));
  const old=reader.read('11');const current=await reader.read('22');assert.deepEqual(current.posts,[b]);
  release();assert.equal(await old,null);
});
test('same-category concurrent refreshes share work and switching to all restores both public categories',async()=>{
  const reader=new PublicTreeFeed(api());const first=reader.read('22');assert.equal(reader.read('22'),first);await first;
  assert.deepEqual((await reader.read('')).posts.map(p=>p.id).sort(),['1','2']);
});
