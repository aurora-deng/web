import test from 'node:test';
import assert from 'node:assert/strict';
import {bossAdapter} from '../../../frontend/phase11/jobs/JobPlatforms.js';
import {classifyEmployerReply, hasSubmissionAfterOpening, shareJobCounts} from '../../../frontend/phase11/jobs/JobResponseSummary.js';

const job = (id, status = 'contacted', more = {}) => ({
  key:`boss:${id}`, url:`https://www.zhipin.com/job_detail/${id}.html`,
  company:`Example ${id}`, title:'C++ 工程师', status, ...more,
});
const reply = (key, id, content, kind = '对方消息（真人身份未核实）') => ({
  jobKey:key, id, content, kind, observedAt:'2026-11-30T08:00:00.000Z',
});

test('only dated evidence following a job handoff can confirm it', () => {
  const openedAt = Date.parse('2026-12-02T09:00:00Z');
  assert.equal(hasSubmissionAfterOpening({submission:'evidenced', submittedAt:'2026-12-02T09:00:01Z'}, openedAt), true);
  assert.equal(hasSubmissionAfterOpening({submission:'evidenced', submittedAt:'2026-12-02T08:59:59Z'}, openedAt), false);
  assert.equal(hasSubmissionAfterOpening({submission:'unverified', submittedAt:'2026-12-02T09:00:01Z'}, openedAt), false);
  assert.equal(hasSubmissionAfterOpening({submission:'evidenced', submittedAt:''}, openedAt), false);
});

test('share export contains only aggregate counts, including the completeness flag', () => {
  const data = bossAdapter.importBackup({version:1, jobs:[job('private-job')],
    replies:[reply('boss:private-job','private-reply','请联系 fixture@example.invalid')],
    profile:{name:'Synthetic name'}});
  assert.deepEqual(shareJobCounts(data), {version:1, jobs:1, submitted:0, contacted:1,
    unverified:0, replied:1, review:1, truncated:false});
});

test('classifies only conservative employer-message signals', () => {
  assert.equal(classifyEmployerReply('邀请你明天下午参加面试').kind, 'interview');
  assert.equal(classifyEmployerReply('请发送一份附件简历').kind, 'resume');
  assert.equal(classifyEmployerReply('很遗憾，您的简历不合适').kind, 'rejected');
  assert.equal(classifyEmployerReply('自动回复：消息已收到').kind, 'automatic');
  assert.equal(classifyEmployerReply('暂未安排面试，后续通知').kind, 'review');
  assert.equal(classifyEmployerReply('不是说你不合适，可以进一步沟通').kind, 'review');
  assert.equal(classifyEmployerReply('不需要简历，请发送简历').kind, 'review');
  assert.equal(classifyEmployerReply('不方便聊').kind, 'review');
  assert.equal(classifyEmployerReply('可以聊，请加微信 13812345678').needsReview, true);
  assert.equal(classifyEmployerReply('招聘方邀请你发送附件简历', '系统卡片').kind, 'resume');
});

test('backup keeps only keyed, deduplicated, lossy activity; contacted is not submitted', () => {
  const backup = {version:1, profile:{name:'Private Person', apiKey:'top-secret'}, jobs:[
    job('a', 'contacted'),
    job('b', 'submitted', {evidence:'聊天中已发现我方附件简历消息', attachmentQueueState:'sent', submittedAt:'2026-11-30T08:00:00Z'}),
    job('c', 'submitted'),
    job('d', 'existing'),
  ], replies:[
    reply('boss:a', 'one', '自动回复：已收到', '自动回执'),
    reply('boss:a', 'two', '请发送附件简历，我的电话是 13812345678'),
    reply('boss:a', 'two', '请发送附件简历，我的电话是 13812345678'),
    reply('boss:b', 'three', '邀请你参加面试'),
    reply('boss:c', 'four', '抱歉，岗位已满'),
    reply('boss:unknown', 'five', '请联系 person@example.org'),
  ]};
  const result = bossAdapter.importBackup(backup);
  assert.deepEqual(result.summary, {submitted:1, contacted:2, unverified:1, replied:3, review:3, truncated:false});
  assert.equal(result.jobs[0].activity.submission, 'contacted');
  assert.equal(result.jobs[0].activity.replyCount, 1);
  assert.equal(result.jobs[0].activity.automaticCount, 1);
  assert.equal(result.jobs[1].activity.submission, 'evidenced');
  assert.equal(result.jobs[2].activity.submission, 'unverified');
  assert.equal(result.jobs[3].activity.submission, 'contacted');
  const serialized = JSON.stringify(result);
  for (const secret of ['Private Person','top-secret','13812345678','person@example.org','请发送附件简历','邀请你参加面试'])
    assert.equal(serialized.includes(secret), false, secret);
});

test('job salary filtering and sorting use only comparable recorded units', () => {
  const {jobs} = bossAdapter.importBackup({version:1, jobs:[
    {...job('a', 'ready'), salary:'12-17K·13薪', city:'成都'},
    {...job('b', 'ready'), salary:'300-450元/天', city:'成都'},
    {...job('c', 'ready'), salary:'18-20K', city:'成都'},
    {...job('d', 'ready'), salary:'面议', city:'南京'},
  ]});
  assert.deepEqual(salaryRange('25-40元/小时'), {unit:'hour', low:25, high:40});
  assert.equal(salaryRange('20-10K'), null);
  assert.deepEqual(matchingJobs(jobs, {city:'成都', salaryUnit:'month', order:'salary'}).map(item => item.key),
    ['boss:c', 'boss:a']);
  assert.deepEqual(matchingJobs(jobs, {salaryUnit:'day'}).map(item => item.key), ['boss:b']);
  assert.equal(matchingJobs(jobs, {city:'南京'})[0]?.salary, '面议');
});

test('ambiguous source keys cannot attach a reply to the wrong job', () => {
  const data = {version:1, jobs:[job('a', 'contacted', {key:'duplicate'}), job('b', 'contacted', {key:'duplicate'})],
    replies:[reply('duplicate', 'one', '请发送附件简历')]};
  const result = bossAdapter.importBackup(data);
  assert.equal(result.summary.replied, 0);
  assert.equal(result.jobs[0].activity.replyKind, 'none');
  assert.equal(result.jobs[1].activity.replyKind, 'none');
});

test('submitted status with failure-like evidence is not treated as confirmed', () => {
  const result = bossAdapter.importBackup({version:1, jobs:[
    job('failed', 'submitted', {evidence:'附件发送结果待人工核实', attachmentQueueState:'sent', submittedAt:'2026-11-30T08:00:00Z'}),
  ]});
  assert.equal(result.summary.submitted, 0);
  assert.equal(result.jobs[0].activity.submission, 'unverified');
});

test('same message ID on different jobs is not cross-deduplicated; contradictions require review', () => {
  const result = bossAdapter.importBackup({version:1, jobs:[job('a'),job('b')], replies:[
    reply('boss:a','shared','很遗憾，不合适'),
    reply('boss:b','shared','可以进一步沟通'),
    reply('boss:a','later','邀请你参加面试'),
  ]});
  assert.equal(result.jobs[0].activity.replyCount, 2);
  assert.equal(result.jobs[0].activity.replyKind, 'interview');
  assert.equal(result.jobs[0].activity.needsReview, true);
  assert.equal(result.jobs[1].activity.replyCount, 1);
  assert.equal(result.jobs[1].activity.replyKind, 'conversation');
});

test('reply category follows the newest observation even if backup array is unordered', () => {
  const result = bossAdapter.importBackup({version:1, jobs:[job('a')], replies:[
    {...reply('boss:a','new','请发送附件简历'), observedAt:'2026-12-01T08:00:00Z'},
    {...reply('boss:a','old','可以进一步沟通'), observedAt:'2026-11-30T08:00:00Z'},
  ]});
  assert.equal(result.jobs[0].activity.replyKind, 'resume');
  assert.equal(result.jobs[0].activity.replyAt, '2026-12-01T08:00:00.000Z');
});
import { matchingJobs, salaryRange } from '../../../frontend/phase11/jobs/JobBrowse.js';
