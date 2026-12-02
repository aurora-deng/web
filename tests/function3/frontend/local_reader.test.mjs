import test from 'node:test';
import assert from 'node:assert/strict';
import {splitChapters, speechChunks} from '../../../frontend/phase11/tools/LocalReader.js';
import {bookPrompt, renderBookDraft} from '../../../frontend/phase11/tools/BookDraft.js';

test('book draft uses selected metadata and returns bounded readable chapters', () => {
  const prompt = bookPrompt('TCP 拥塞控制', 'student', '计算机网络');
  assert.deepEqual(JSON.parse(prompt[1].content), {主题:'TCP 拥塞控制', 读者:'高校学生', 专业:'计算机网络'});
  const draft = {title:'网络入门', sections:[{heading:'概念',text:'示例第一章'}, {heading:'练习',text:'示例第二章'}]};
  assert.deepEqual(splitChapters(renderBookDraft(JSON.stringify(draft))).map(chapter => chapter.title), ['网络入门','概念','练习']);
  assert.throws(() => bookPrompt('TCP', 'unknown', '计算机网络'));
  assert.throws(() => renderBookDraft(JSON.stringify({...draft, sections:[]})));
});

test('reader separates chapter headings without evaluating markup', () => {
  const chapters = splitChapters('# 第一章\nC++ & <script>alert(1)</script>\n## 第二章\n数学内容');
  assert.deepEqual(chapters.map(chapter => chapter.title), ['第一章','第二章']);
  assert.equal(chapters[0].text, 'C++ & <script>alert(1)</script>');
  assert.throws(() => splitChapters('   '));
  assert.throws(() => splitChapters('字'.repeat(1_000_001)));
});

test('speech output is bounded chunks', () => {
  const chunks = speechChunks('这是一段文字。'.repeat(80), 60);
  assert(chunks.length > 2);
  assert(chunks.every(chunk => chunk.length <= 60));
  assert.equal(speechChunks('').length, 0);
});
