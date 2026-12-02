import test from 'node:test';
import assert from 'node:assert/strict';
import {buildJobLearningPlan} from '../../../frontend/phase11/jobs/JobLearningPlan.js';

const find = (plan, name) => plan.signals.find(item => item.name === name);

test('JD learning plan distinguishes required, optional, negated and mentioned signals', () => {
  const plan = buildJobLearningPlan('要求熟悉 C++；Python 优先；不要求 Redis；熟悉 Linux；提到 Docker');
  assert.equal(find(plan, 'C++').state, 'required');
  assert.equal(find(plan, 'Python').state, 'optional');
  assert.equal(find(plan, 'Redis').state, 'negated');
  assert.equal(find(plan, 'Linux').state, 'required');
  assert.equal(find(plan, 'Docker').state, 'mentioned');
  assert.deepEqual(plan.priority.map(item => item.name), ['C++', 'Linux', 'Docker']);
});

test('experience mention changes priority but never claims proficiency', () => {
  const plan = buildJobLearningPlan('要求 C++；要求 Linux', '做过 C++ 小项目');
  assert.equal(find(plan, 'C++').mentionedInExperience, true);
  assert.deepEqual(plan.priority.map(item => item.name), ['Linux']);
  assert.match(plan.note, /不等于已掌握/);
});

test('negation after skill and conflicting requirements avoid a hard-skill priority claim', () => {
  const plan = buildJobLearningPlan('C++ 不要求；Linux 必须；不要求 SQL；要求 SQL');
  assert.equal(find(plan, 'C++').state, 'negated');
  assert.equal(find(plan, 'Linux').state, 'required');
  assert.equal(find(plan, 'SQL').state, 'unclear');
  assert.deepEqual(plan.priority.map(item => item.name), ['Linux']);
});

test('no raw JD or experience is returned, and empty JD is handled', () => {
  const plan = buildJobLearningPlan('要求 C++；联系 person@example.org', '电话 13812345678');
  const serialized = JSON.stringify(plan);
  assert.equal(serialized.includes('person@example.org'), false);
  assert.equal(serialized.includes('13812345678'), false);
  assert.deepEqual(buildJobLearningPlan('').priority, []);
});
