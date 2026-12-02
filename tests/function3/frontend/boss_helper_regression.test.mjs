import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../../../frontend/phase11/jobs/boss-helper.user.js', import.meta.url), 'utf8');
const pureHelpers = source.slice(source.indexOf('function createPatrolMatcher()'), source.indexOf('/* Presentation only'));
const context = {};
runInNewContext(`${pureHelpers}\nglobalThis.matcher = createMatcher();`, context, {timeout:3000});
const matcher = context.matcher;

test('published BOSS helper starts without personal defaults or fabricated greeting facts', () => {
  assert.equal(matcher.DEFAULT.name, '');
  assert.equal(matcher.DEFAULT.school, '');
  assert.equal(matcher.DEFAULT.graduation, null);
  assert.equal(matcher.DEFAULT.resumeFile, '');
  assert.equal(matcher.DEFAULT.internshipExperience, '');
  const greeting = matcher.greeting({title:'软件工程实习'}, matcher.DEFAULT);
  assert.match(greeting, /软件工程实习/);
  assert.doesNotMatch(greeting, /undefined|CCPC|ICPC|金奖|银奖|本科生/);
  const own = matcher.greeting({title:'后端实习'}, {...matcher.DEFAULT,name:'测试用户',projectExperience:'做过可验证的后端项目'});
  assert.match(own, /测试用户/);
  assert.match(own, /做过可验证的后端项目/);
});

test('matcher keeps high-risk replies out of ordinary automatic follow-up', () => {
  assert.equal(matcher.classifyReply('系统消息：自动回复').kind, 'automatic');
  assert.equal(matcher.classifyReply('目前暂不招聘该岗位').kind, 'rejected');
  const resume = matcher.classifyReply('请发送一份附件简历');
  assert.equal(resume.resumeRequested, true);
  assert.equal(resume.actionable, true);
  const interview = matcher.classifyReply('方便明天下午面试吗？');
  assert.equal(interview.interview, 'invited');
  assert.equal(interview.needsHumanReview, true);
});

test('explicit internship rejection or negated C++ cannot be automatically eligible', () => {
  const profile = {...matcher.DEFAULT,resumeText:'C++ Linux',graduation:2027};
  const job = {company:'示例公司',title:'C++ 实习工程师',city:'上海',tags:'C++ 实习',
    description:'C++ Linux 开发，2027届本科，实习三个月。',complete:true};
  assert.equal(matcher.evaluate({...job,description:job.description+' 不招实习生。'},profile).eligible, false);
  const ambiguous = matcher.evaluate({...job,description:job.description+' 但不要求 C++。'},profile);
  assert.equal(ambiguous.eligible, false);
  assert(ambiguous.review.some(reason => reason.includes('C++ 要求存在否定')));
});

test('external reply draft receives coarse intent without original recruiting message', () => {
  const raw='方便明天下午面试吗？回复 fixture@example.invalid 预约。';
  assert.deepEqual(JSON.parse(JSON.stringify(matcher.externalReplyFacts(raw))),
    {招聘方回复类别:'面试线索', 处理要求:'仅拟定通用、礼貌且不含个人经历的回复'});
});

test('baseline BOSS workflow entry points are retained', () => {
  for (const name of ['createResumeReader','function collect(','function begin(','function hold(',
    'function resumeHeldTask(','function captureReplies(','function sendResumeOnce(',
    'function importBackup(','function safeAiEndpoint(','导出完整备份','导出岗位CSV']) {
    assert(source.includes(name), `missing ${name}`);
  }
});
