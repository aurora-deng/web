import test from 'node:test';
import assert from 'node:assert/strict';
import {bossAdapter, createPlatformRegistry, jobPlatforms} from '../../../frontend/phase11/jobs/JobPlatforms.js';

test('BOSS backup is reduced to bounded, canonical job records without private profile or replies', () => {
  const incoming = {version:1, profile:{name:'Private Person', aiKey:'secret'}, replies:[{content:'private chat'}],
    workQueues:{review:['boss:abc'], suspicious$:['x']}, jobs:[
      {company:'Example', title:'C++ 实习', city:'上海', url:'https://www.zhipin.com/job_detail/abc.html?token=private',
        description:'岗位描述 person@example.org 13812345678', status:'ready_review', assessment:{score:72}},
      {company:'Example', title:'C++ 实习', city:'上海', url:'https://www.zhipin.com/job_detail/abc.html', status:'submitted'},
      {company:'Unsafe', title:'岗位', url:'https://www.zhipin.com.evil.test/job_detail/hijack.html', status:'submitted'},
    ]};
  const result = bossAdapter.importBackup(incoming);
  assert.equal(result.jobs.length, 2);
  assert.equal(result.jobs[0].url, 'https://www.zhipin.com/job_detail/abc.html');
  assert.equal(result.jobs[0].score, 72);
  assert.equal(result.jobs[0].description.includes('person@example.org'), false);
  assert.equal(result.jobs[0].description.includes('13812345678'), false);
  assert.equal(result.jobs[1].url, '');
  assert.equal(result.queues.review, 1);
  assert.equal(result.queues.suspicious$, undefined);
  assert.equal(JSON.stringify(result).includes('Private Person'), false);
  assert.equal(JSON.stringify(result).includes('private chat'), false);
  assert.equal(jobPlatforms.fromUrl(result.jobs[0].url)?.id, 'boss');
});

test('platform registry allows a later adapter but rejects duplicate IDs and unsafe URLs', () => {
  const registry = createPlatformRegistry([bossAdapter]);
  assert.equal(bossAdapter.parseJobUrl('http://www.zhipin.com/job_detail/a.html'), null);
  assert.equal(bossAdapter.parseJobUrl('https://www.zhipin.com.evil.test/job_detail/a.html'), null);
  assert.throws(() => registry.register(bossAdapter));
  registry.register({id:'future', parseJobUrl: url => url === 'https://example.test/job' ? '1' : null,
    importBackup: data => data});
  assert.equal(registry.fromUrl('https://example.test/job')?.id, 'future');
  assert.throws(() => bossAdapter.importBackup({version:2,jobs:[]}));
});
