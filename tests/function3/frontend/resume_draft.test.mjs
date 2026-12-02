import test from 'node:test';
import assert from 'node:assert/strict';
import {evidenceLines, escapeLatex, makeResumeDraft, modelLatexItems, parseModelLatex, redactForModel, renderLatex} from '../../../frontend/phase11/jobs/ResumeDraft.js';

test('LaTeX exports only user-entered facts and escapes active syntax', () => {
  const draft = makeResumeDraft({name:'测试_用户', contact:'me@example.test', target:'C++ & 后端',
    education:'示例学校', summary:'关注系统开发', evidence:'- 实现 C++ 服务\n- 数据库优化 20% \\input{secret}',
    jd:'C++ 服务开发'}, [0, 1]);
  const tex = renderLatex(draft);
  assert.match(tex, /测试\\_用户/);
  assert.match(tex, /C\+\+ \\& 后端/);
  assert.match(tex, /20\\% \\textbackslash\{\}input\\\{secret\\\}/);
  assert.equal(tex.includes('\\input{secret}'), false);
  assert.equal(draft.facts.length, 2);
  assert.equal(tex.includes('未填写的个人信息'), false);
});

test('model LaTeX accepts only exact, unique items from the redacted candidate list', () => {
  const items = modelLatexItems(['C++ & Linux 20%', '邮箱 me@example.org']);
  const layout = '\\ResumeLayout{compact}{experience-first}';
  assert.equal(items[0], '\\item C++ \\& Linux 20\\% % fact:1');
  assert.equal(items[1], '\\item 邮箱 [邮箱已移除] % fact:2');
  const model = parseModelLatex(['```latex', layout, items[1], items[0], '```'].join('\r\n'), items);
  assert.deepEqual(model, {order:[1, 0], layout:{compact:true, experienceFirst:true}});
  const tex = renderLatex(makeResumeDraft({name:'甲', education:'教育原文', evidence:'事实原文\n第二条事实', layout:'让项目更靠前，整体挤紧一些'}, model.order, model.layout));
  assert.match(tex, /a4paper,10pt/);
  assert(tex.indexOf('事实原文') < tex.indexOf('教育原文'));
  for (const output of ['', '[2,1]', '\\item 虚构经历 % fact:1', items[0] + '\n' + items[0], items[1] + '\n\\input{x}', items[1].replace('fact:2', 'fact:3')]) {
    assert.throws(() => parseModelLatex(`${layout}\n${output}`, items));
  }
  assert.throws(() => parseModelLatex(`\\ResumeLayout{custom}{education-first}\n${items[0]}`, items));
});

test('local ranking still deduplicates facts and orders by the JD', () => {
  const evidence = evidenceLines('1. C++ 项目\n- C++ 项目\n2. Linux 服务');
  assert.deepEqual(evidence, ['C++ 项目','Linux 服务']);
  assert.deepEqual(makeResumeDraft({name:'甲', evidence:'Linux 系统\nC++ 服务', jd:'C++ 后端'}).facts[0], 'C++ 服务');
});

test('empty or invalid facts fail closed', () => {
  assert.throws(() => makeResumeDraft({name:'甲', evidence:'  '}));
  assert.throws(() => makeResumeDraft({name:'甲', evidence:'事实'}, [1]));
  assert.equal(escapeLatex('\\write18{evil}'), '\\textbackslash{}write18\\{evil\\}');
  assert.equal(redactForModel('联系 me@example.org 或 13812345678').includes('me@example.org'), false);
  assert.equal(redactForModel('联系 me@example.org 或 13812345678').includes('13812345678'), false);
});

test('natural phrasing adjusts layout without changing the source facts', () => {
  const fields = {name:'甲', education:'教育原文', evidence:'事实原文', layout:'紧凑，把项目放前面'};
  const tex = renderLatex(makeResumeDraft(fields));
  assert.match(tex, /a4paper,10pt/);
  assert(tex.indexOf('事实原文') < tex.indexOf('教育原文'));
  assert.throws(() => makeResumeDraft({...fields, layout:'补上一份不存在的实习'}));
});
