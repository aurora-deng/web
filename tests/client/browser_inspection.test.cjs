/* Pure inspection policy contracts. No SDK, browser, network or user profile is opened. */
const test=require('node:test');
const assert=require('node:assert/strict');
const {inspectionOrigin,approvedRequest,inspect,boundedText}=require('../../client/companion/McpRuntime/browser_inspect.cjs');
const origin='http://localhost:37127';
const request=(url,type='document',method='GET')=>({url:()=>url,resourceType:()=>type,method:()=>method});

test('bounded metadata preserves emoji and remains valid UTF-8 even for malformed page strings',()=>{
  const edge='x'.repeat(159)+'😀';
  assert.notEqual(edge.slice(0,160),Buffer.from(edge.slice(0,160)).toString('utf8'));
  assert.equal(boundedText(edge,160),edge);
  for(const input of [edge,'😀'.repeat(200),'a\ud800b\udfff','x'.repeat(100000)]){
    const value=boundedText(input,160);
    assert.ok([...value].length<=160);
    assert.equal(Buffer.from(value).toString('utf8'),value);
    assert.equal(/[\uD800-\uDFFF]/u.test(value),false);
  }
  assert.equal(boundedText('a\ud800b',40),'a\ufffdb');
});

test('only canonical native loopback origins with usable ports are accepted',()=>{
  for(const port of [1024,18090,37127,65535])assert.equal(inspectionOrigin('http://localhost:'+port),true);
  for(const value of [undefined,null,{},'', 'http://localhost:0','http://localhost:1023','http://localhost:65536',
    'http://localhost:037127','http://127.0.0.1:37127','http://[::1]:37127','https://localhost:37127',
    origin+'/',origin+'?x=1',origin+'#fragment','http://user@localhost:37127',
    'http://unapproved.invalid:37127',origin+'\n'])assert.equal(inspectionOrigin(value),false);
});

test('current target replaces the former fixed port',()=>{
  assert.equal(approvedRequest(origin,'/tools',request(origin+'/tools')),true);
  assert.equal(approvedRequest(origin,'/tools',request('http://localhost:18090/tools')),false);
  assert.equal(approvedRequest(origin,'/tools',request(origin+'/career')),false);
  assert.equal(approvedRequest(origin,'/tools',request(origin+'/tools?other=1')),false);
});

test('writes, API traffic, frames to other targets and external origins are blocked',()=>{
  for(const method of ['POST','PUT','PATCH','DELETE','CONNECT','HEAD'])
    assert.equal(approvedRequest(origin,'/tools',request(origin+'/tools','document',method)),false);
  for(const url of [origin+'/api/me',origin+'/phase11/../../api/me','https://unapproved.invalid/tools',
    'http://127.0.0.1:37127/tools','file:///synthetic.txt','data:text/html,test',
    'ws://localhost:37127/events','http://user@localhost:37127/tools','not a URL'])
    assert.equal(approvedRequest(origin,'/tools',request(url)),false);
  for(const type of ['fetch','xhr','websocket','eventsource','media','other'])
    assert.equal(approvedRequest(origin,'/tools',request(origin+'/tools',type)),false);
});

test('approved versioned static resources remain readable',()=>{
  for(const [suffix,type] of [['app.js','script'],['style.css','stylesheet'],['icon.svg','image'],['font.woff2','font']])
    assert.equal(approvedRequest(origin,'/tools',request(origin+'/phase11/shared/'+suffix+'?v=1474',''+type)),true);
  assert.equal(approvedRequest(origin,'/tools',request(origin+'/api/private.js','script')),false);
  assert.equal(approvedRequest(origin,'/tools',request('https://unapproved.invalid/phase11/app.js','script')),false);
});

test('invalid targets fail before any SDK or program can be loaded',async()=>{
  for(const target of ['',origin+'/','https://unapproved.invalid'])
    await assert.rejects(inspect('never-loaded.cjs','never-run.exe','/tools',target),/not bound/);
  for(const page of ['/api/me','//unapproved.invalid','/tools?origin=old','/phase11/../../private','/agent-control'])
    await assert.rejects(inspect('never-loaded.cjs','never-run.exe',page,origin),/not bound/);
});
