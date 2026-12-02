import assert from 'node:assert/strict';
import test from 'node:test';
import { configuredSiteApi, delegationTask, publicTask } from '../../../frontend/phase11/shared/BrowserAiDelegation/BrowserAiDelegation.js';
import { allowedSender, approvedTask, settings } from '../../../client/browser/ai-delegation/policy.mjs';
import { handOff } from '../../../client/browser/ai-delegation/page-relay.mjs';

test('browser delegation accepts only the edited public task within its size limit', () => {
  assert.equal(publicTask('  给出两个公开的排序算法例子  '), '给出两个公开的排序算法例子');
  assert.equal(publicTask('公'.repeat(8000)).length, 8000);
  for (const prompt of ['', '公'.repeat(8001), '联系人 user@example.test', 'C:\\private\\file.txt',
    '目标 192.168.1.1', '目标 172.16.0.1', 'password: example-only', '-----BEGIN RSA PRIVATE KEY-----']) {
    assert.throws(() => publicTask(prompt), Error);
  }
});

test('only an explicit delegation command starts the separate approval flow', () => {
  assert.equal(delegationTask('需要网页ai协助：解释排序'), '解释排序');
  assert.equal(delegationTask('/协作 题目\n第二行'), '题目\n第二行');
  assert.equal(delegationTask('请桌面 AI 协助'), '');
  assert.equal(delegationTask('我们为什么需要网页AI协助？'), null);
});

test('automatic delegation is restricted to the exact official free router', () => {
  const free = {provider:'custom', endpoint:'https://openrouter.ai/api/v1/chat/completions',
    model:'openrouter/free', key:'synthetic-fixture'};
  assert.deepEqual(configuredSiteApi('openrouter', free), free);
  assert.equal(configuredSiteApi('deepseek', free), null);
  for (const change of [{key:''}, {provider:'server'}, {model:'provider/paid'},
    {endpoint:'https://openrouter.ai.example.test/api/v1/chat/completions'}, {endpoint:free.endpoint + '?test=1'}]) {
    assert.equal(configuredSiteApi('openrouter', {...free, ...change}), null);
  }
});

const home = 'http://127.0.0.1:19000';
const rows = [{name:'自管甲', url:'http://127.0.0.1:19001/ai'}, {name:'自管乙', url:'http://localhost:19002/ai'}];

test('one local extension binding serves two authorized websites and fails closed for unknown senders', () => {
  const config = settings(home, rows);
  const valid = {url:home + '/phase11/assistant/', frameId:0, tab:{id:3}};
  assert.equal(allowedSender(valid, config.origin), true);
  assert.equal(allowedSender({...valid, frameId:1}, config.origin), false);
  assert.equal(allowedSender({...valid, url:home + '/elsewhere'}, config.origin), false);
  assert.equal(allowedSender({...valid, url:home.replace('19000','19001') + '/phase11/assistant/'}, config.origin), false);
  assert.throws(() => settings(home, [{name:'网路站点', url:'https://example.test/'}]));
  assert.throws(() => settings(home, [...rows, rows[0]]));
  const task = {id:'12345678-0000-0000-0000-000000000001', confirmed:true, prompt:'公开示例', provider:'1'};
  assert.equal(approvedTask(task, config.providers).url, rows[0].url);
  assert.equal(approvedTask({...task, provider:'2'}, config.providers).url, rows[1].url);
  assert.equal(approvedTask({...task, provider:'9'}, config.providers), null);
  assert.equal(approvedTask({...task, confirmed:false}, config.providers), null);
});

test('page relay streams single-task text only to an exact opt-in page', async t => {
  const target = new URL(rows[0].url), messages = [];
  let dispatches = 0;
  let done;
  const delivered = new Promise(resolve => { done = resolve; });
  const globals = {location:target, document:{querySelector:() => true},
    chrome:{runtime:{async sendMessage(message) { messages.push(message); if(message.type === 'done') done(); }}},
    window:{postMessage({type, prompt}, origin, [port]) {
      assert.equal(origin, target.origin);
      assert.equal(type, 'nebula:ai:run:v1');
      assert.equal(prompt, '本次测试任务');
      dispatches++;
      port.postMessage({type:'text', text:'合成'});
      port.postMessage({type:'done', text:'合成答案'});
      port.close();
    }},
  };
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, {value, configurable:true});
    t.after(() => { delete globalThis[name]; });
  }
  assert.equal(handOff(rows[1].url, 'wrong-target', '本次测试任务'), false);
  globalThis.document.querySelector = () => null;
  assert.equal(handOff(target.href, 'no-opt-in', '本次测试任务'), false);
  globalThis.document.querySelector = () => true;
  assert.equal(handOff(target.href, 'correct-target', '本次测试任务'), true);
  await delivered;
  assert.equal(dispatches, 1);
  assert.deepEqual(messages.map(x => [x.jobId, x.type, x.text]),
    [['correct-target','text','合成'], ['correct-target','done','合成答案']]);
});
