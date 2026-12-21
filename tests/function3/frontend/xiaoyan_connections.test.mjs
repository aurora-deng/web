import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { WebAssistantHistory } from '../../../frontend/phase11/shared/WebAssistantPanel/WebAssistantHistory.js';
import { modelConnection, requestOwnModel, restoreModelMode, validateConnection } from '../../../frontend/phase11/shared/ModelConnection/ModelConnection.js';
import { assistantInference, pollAssistantTask } from '../../../frontend/phase11/shared/PersonalAgent/AssistantInference.js';
import { storyText } from '../../../frontend/phase11/tree/StoryPreview/StoryPreview.js';

test('study history is isolated and answer provenance never retains connection secrets',()=>{
  const records=new Map(),storage={getItem:key=>records.get(key),setItem:(key,value)=>records.set(key,value)};
  const friend=new WebAssistantHistory('78',storage);friend.create('friend-one');friend.append(friend.current,{role:'user',content:'好友对话'});
  const study=new WebAssistantHistory('78',storage,'origin','study');assert.equal(study.threads.length,0);study.create('study-one');
  study.append(study.current,{role:'assistant',content:'学习回答',provenance:{provider:'server',model:'model-a',scope:'selected input',key:'never-store',endpoint:'https://never-store.invalid'}});
  assert.equal(new WebAssistantHistory('78',storage).current.id,'friend-one');
  const reopened=new WebAssistantHistory('78',storage,'origin','study');assert.equal(reopened.current.id,'study-one');
  assert.equal(reopened.current.messages[0].provenance.model,'model-a');assert(!storage.getItem(study.key).includes('never-store'));
  assert.equal(new WebAssistantHistory('79',storage,'origin','study').threads.length,0);
});

test('XiaoYan keeps both legacy threads and shares the selected conversation across entry points', () => {
  const records = new Map();
  const storage = { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value) };
  const message = content => ({ role:'user', content });
  for (const surface of ['friend', 'sidebar']) storage.setItem(`nebula:web-chat:78:${surface}`, JSON.stringify([message(surface)]));
  const drawer = new WebAssistantHistory('78', storage);
  assert.equal(drawer.threads.length, 2);
  drawer.select('legacy-sidebar');
  drawer.append(drawer.current, message('继续在同一会话'));
  assert.deepEqual(new WebAssistantHistory('78', storage).current.messages.map(item => item.content), ['sidebar', '继续在同一会话']);
  assert.equal(new WebAssistantHistory('79', storage).threads.length, 0);
  drawer.setConnection({provider:'ollama',endpoint:'http://127.0.0.1:11434',model:'reference',key:'never-store'});
  const reopened = new WebAssistantHistory('78', storage);
  restoreModelMode(reopened.mode, reopened.ollama);
  assert.deepEqual(modelConnection(), {provider:'ollama',endpoint:'http://127.0.0.1:11434',model:'reference',key:''});
  drawer.setConnection({provider:'custom',endpoint:'https://secret-address.invalid',model:'custom',key:'never-store'});
  assert(!storage.getItem(drawer.key).includes('secret-address'));
  assert(!storage.getItem(drawer.key).includes('never-store'));
  restoreModelMode('custom');
  assert.equal(modelConnection().endpoint, '');
});

test('XiaoYan reopens saved partial and long answers while excluding interrupted text from model context', () => {
  const records = new Map();
  const storage = { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value) };
  const history = new WebAssistantHistory('78', storage);
  const thread = history.create('fixture');
  history.append(thread, { role:'user', content:'question' });
  history.append(thread, { role:'assistant', content:'first part', finish:'stopped' });
  history.append(thread, { role:'assistant', content:'offline part', finish:'interrupted' });
  const long = 'words '.repeat(1500);
  history.append(thread, { role:'assistant', content:long, finish:'length' });
  const restored = new WebAssistantHistory('78', storage);
  assert.deepEqual(restored.current.messages.map(({finish}) => finish), [undefined, 'stopped', 'interrupted', 'length']);
  assert.deepEqual(restored.modelContext(restored.current).map(({content}) => content), ['question', long]);
  assert.equal(new WebAssistantHistory('79', storage).current, undefined);
});

test('Ollama uses its native loopback wire and compatible providers receive only their own credentials', async context => {
  const calls = [];
  context.mock.method(globalThis, 'fetch', async (target, options) => {
    calls.push({target, options, body:JSON.parse(options.body)});
    return Response.json(target.endsWith('/api/chat') ? {message:{content:'local reply'}} : {choices:[{message:{content:'api reply'}}]});
  });
  const local = {provider:'ollama',endpoint:'http://127.0.0.1:11434',model:'test-local',key:'unused'};
  const api = {provider:'custom',endpoint:'https://provider.invalid/v1/chat/completions',model:'test-api',key:'sample-key'};
  const history = [{role:'user',content:'test message'}];
  assert.equal(await requestOwnModel(local, history), 'local reply');
  assert.equal(calls[0].target, 'http://127.0.0.1:11434/api/chat');
  assert.deepEqual(calls[0].body.options, {num_predict:1024, num_ctx:8192});
  assert.equal(calls[0].body.think, false);
  assert.equal(calls[0].body.keep_alive, '30m');
  assert.equal(calls[0].body.stream, false);
  assert.equal(calls[0].options.headers.Authorization, undefined);
  assert.equal(await requestOwnModel(api, history), 'api reply');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer sample-key');
  assert.equal(calls[1].options.redirect, 'error');
  assert.throws(() => validateConnection({...local,endpoint:'https://other.invalid/api/chat'}), /本机/);
  assert.throws(() => validateConnection({...api,endpoint:'https://user:secret@provider.invalid/v1/chat/completions'}), /地址/);
});

test('Ollama emits the answer before completion and survives split UTF-8 and NDJSON records', async context => {
  const updates = [], finishes = [];
  let controller;
  const stream = new ReadableStream({ start: value => { controller = value; } });
  context.mock.method(globalThis, 'fetch', async (_, options) => {
    const request = JSON.parse(options.body);
    assert.equal(request.stream, true);
    assert.equal(request.options.num_predict, 2048);
    return new Response(stream);
  });
  let sawFirst;
  const first = new Promise(resolve => { sawFirst = resolve; });
  const generation = requestOwnModel({provider:'ollama',endpoint:'http://127.0.0.1:11434',model:'fixture',key:''}, [], {
    maxTokens:2048, onText: text => { updates.push(text); sawFirst(); }, onFinish: reason => finishes.push(reason),
  });
  const encoder = new TextEncoder();
  const reasoning = encoder.encode('{"message":{"thinking":"private"}}\n');
  const firstPiece = encoder.encode('{"message":{"content":"你"}}\n');
  const split = firstPiece.indexOf(0xe4) + 1;
  controller.enqueue(reasoning);
  controller.enqueue(firstPiece.slice(0, split));
  controller.enqueue(firstPiece.slice(split));
  await first;
  assert.deepEqual(updates, ['你']);
  assert.deepEqual(finishes, []);
  controller.enqueue(encoder.encode('{"message":{"content":"好"},"done":true,"done_reason":"length"}'));
  controller.close();
  assert.equal(await generation, '你好');
  assert.deepEqual(finishes, ['length']);
});

test('Ollama retains the emitted prefix when the transport closes before done', async context => {
  context.mock.method(globalThis, 'fetch', async () => new Response('{"message":{"content":"prefix"}}\n'));
  const updates = [];
  await assert.rejects(requestOwnModel({provider:'ollama',endpoint:'http://127.0.0.1',model:'fixture',key:''}, [], {
    onText: text => updates.push(text),
  }), /提前关闭/);
  assert.deepEqual(updates, ['prefix']);
});

test('server generation drains finished pages and retries a transient poll from the same cursor', async () => {
  const signal = new AbortController().signal;
  const cursors = [];
  const chunk = Array(64).fill('x');
  const answer = await assistantInference({
    start: async () => ({ state:'completed', next:64, pieces:chunk }),
    poll: async (_, after) => {
      cursors.push(after);
      if (cursors.length === 1) throw new TypeError('connection reset');
      return { state:'completed', next:65, pieces:['tail'] };
    },
    stop: async () => assert.fail('completed generations do not need a cancel request'),
  }, [], { model:'1', signal, maxTokens:2048 });
  assert.deepEqual(cursors, [64, 64]);
  assert.equal(answer, `${'x'.repeat(64)}tail`);
});

test('generation has a total deadline even when start ignores cancellation; late creation is cancelled again', async () => {
  let release, started, stopId;
  const ready = new Promise(resolve => { started = resolve; });
  const stops = [], updates = [];
  const controller = new AbortController();
  const pending = assistantInference({
    start: data => { stopId = data.requestId; started(); return new Promise(resolve => { release = resolve; }); },
    poll: () => assert.fail('cancelled start cannot poll'),
    stop: (id, signal) => { stops.push(id); assert(!signal.aborted); },
  }, [], { model:'1', signal:controller.signal, maxTokens:64, timeoutMs:40, onText:text=>updates.push(text) });
  await ready;
  await assert.rejects(pending, { name:'TimeoutError', code:'inference_timeout' });
  assert.deepEqual(stops, [stopId]);
  release({ state:'completed', next:1, pieces:['late result'] });
  await wait(0);
  assert.deepEqual(stops, [stopId, stopId]);
  assert.deepEqual(updates, []);
});

test('an aborted generation cannot append a late poll, even if the adapter ignores its signal', async () => {
  const controller = new AbortController();
  let release, started;
  const ready = new Promise(resolve => { started = resolve; });
  const updates = [], stops = [];
  const pending = assistantInference({
    start: async () => ({ state:'running', next:64, pieces:Array(64).fill('a') }),
    poll: () => { started(); return new Promise(resolve => { release = resolve; }); },
    stop: id => stops.push(id),
  }, [], { model:'1', signal:controller.signal, maxTokens:128, onText:text=>updates.push(text) });
  await ready;
  controller.abort();
  await assert.rejects(pending, { name:'AbortError' });
  release({ state:'completed', next:65, pieces:['late'] });
  await wait(0);
  assert.deepEqual(updates, ['a'.repeat(64)]);
  assert.equal(stops.length, 1);
});

test('queued generations cannot renew their idle budget with empty replies', async context => {
  let polls = 0, stops = 0, elapsed = 0;
  // 用可控时钟验证空回应没有续期，避免依赖系统定时器恰好在 20 毫秒触发。
  context.mock.method(performance, 'now', () => elapsed);
  await assert.rejects(assistantInference({
    start: async () => ({ state:'queued', next:0, pieces:[] }),
    poll: async () => {
      assert(elapsed < 20, 'expired idle budget must not dispatch another poll');
      polls++; elapsed += 5;
      return { state:'queued', next:0, pieces:[] };
    },
    stop: () => { stops++; },
  }, [], { model:'1', maxTokens:64, idleTimeoutMs:20, timeoutMs:1000 }), { code:'inference_timeout' });
  assert.equal(polls, 4);
  assert.equal(elapsed, 20);
  assert.equal(stops, 1);
});

test('generation rejects malformed snapshots and repeated or skipped cursors without replaying text', async () => {
  for (const invalid of [null, {}, {state:'unknown',next:0,pieces:[]},
    {state:'completed',next:1,pieces:[{}]}, {state:'completed',next:2,pieces:['bad']},
    {state:'completed',next:'1',pieces:['bad']}]) {
    let stops = 0;
    await assert.rejects(assistantInference({
      start: async () => invalid,
      poll: () => assert.fail('invalid first page cannot poll'),
      stop: () => { stops++; },
    }, [], { model:'1', maxTokens:64 }), { code:'generation_protocol' });
    assert.equal(stops, 1);
  }
  const updates = [];
  await assert.rejects(assistantInference({
    start: async () => ({state:'completed',next:64,pieces:Array(64).fill('a')}),
    poll: async () => ({state:'completed',next:64,pieces:['a']}),
    stop: () => {},
  }, [], {model:'1',maxTokens:128,onText:text=>updates.push(text)}), {code:'generation_protocol'});
  assert.deepEqual(updates, ['a'.repeat(64)]);
});

test('UTF-8 output and page budgets stop unbounded draining before publishing the excessive page', async () => {
  let stops = 0;
  const updates = [];
  await assert.rejects(assistantInference({
    start: async () => ({state:'completed',next:1,pieces:['你好']}),
    poll: () => assert.fail('oversize output cannot poll'), stop: () => { stops++; },
  }, [], {model:'1',maxTokens:64,maxOutputBytes:5,onText:text=>updates.push(text)}), {code:'generation_output_limit'});
  assert.deepEqual(updates, []);
  assert.equal(stops, 1);
  await assert.rejects(assistantInference({
    start: async () => ({state:'completed',next:64,pieces:Array(64).fill('a')}),
    poll: async () => ({state:'completed',next:128,pieces:Array(64).fill('b')}), stop: () => {},
  }, [], {model:'1',maxTokens:128,maxPages:1}), {code:'generation_protocol'});
});

test('pre-aborted generation dispatches nothing and cleanup errors cannot hide start failure', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(assistantInference({
    start: () => assert.fail('pre-aborted start'), poll: () => assert.fail('pre-aborted poll'),
    stop: () => assert.fail('nothing was dispatched'),
  }, [], {model:'1',maxTokens:64,signal:controller.signal}), {name:'AbortError'});
  const original = new Error('start transport failure');
  await assert.rejects(assistantInference({
    start: async () => { throw original; }, poll: () => assert.fail('start is never retried'),
    stop: () => { throw new Error('cleanup failure'); },
  }, [], {model:'1',maxTokens:64}), error => error === original);
});

test('a synchronous adapter cannot outrun the deadline and publish a completed answer', async () => {
  const updates = [];
  let stops = 0;
  await assert.rejects(assistantInference({
    start: () => {
      const until = performance.now() + 25;
      while (performance.now() < until) { /* Synthetic event-loop stall. */ }
      return {state:'completed',next:1,pieces:['late']};
    },
    poll: () => assert.fail('deadline elapsed'), stop: () => { stops++; },
  }, [], {model:'1',maxTokens:64,timeoutMs:10,onText:text=>updates.push(text)}), {code:'inference_timeout'});
  assert.deepEqual(updates, []);
  assert.equal(stops, 1);
});

test('private task snapshots are fenced after an account or conversation switch', async () => {
  let release, current = true, started;
  const ready = new Promise(resolve => { started = resolve; });
  const updates = [];
  let cancels = 0;
  const pending = pollAssistantTask(() => { started(); return new Promise(resolve => { release = resolve; }); }, {
    isCurrent:()=>current, onUpdate:result=>updates.push(result), cancel:()=>{cancels++;},
  });
  await ready;
  current = false;
  release({state:'completed',body:'old account result'});
  await assert.rejects(pending, {name:'AbortError'});
  assert.deepEqual(updates, []);
  assert.equal(cancels, 1);
});

test('private restored tasks have deadlines and a cancel request when a fetch ignores abort', async () => {
  let cancels = 0;
  await assert.rejects(pollAssistantTask(() => new Promise(()=>{}), {
    timeoutMs:25, requestTimeoutMs:100, cancel:()=>{cancels++;},
  }), {code:'inference_timeout'});
  assert.equal(cancels, 1);
});

test('repeated private snapshots cannot renew the idle budget', async context => {
  let polls = 0, cancels = 0, clock = 0;
  context.mock.method(performance, 'now', () => clock);
  await assert.rejects(pollAssistantTask(async()=>{
    polls++;
    if (polls > 1) clock += 4;
    return {state:'streaming',body:'same prefix'};
  }, {idleTimeoutMs:5,intervalMs:1,timeoutMs:1000,cancel:()=>{cancels++;}}), {code:'inference_timeout'});
  assert.equal(polls, 3);
  assert.equal(cancels, 1);
});

test('private terminal failures remain failures and changed prefixes cannot overwrite the displayed answer', async () => {
  const failure = {state:'failed',body:'prefix',error:'native failure'};
  assert.equal(await pollAssistantTask(async()=>failure, {cancel:()=>assert.fail('already terminal')}), failure);
  let calls = 0;
  const updates = [];
  await assert.rejects(pollAssistantTask(async()=>++calls===1
    ? {state:'streaming',body:'prefix'} : {state:'completed',body:'different'}, {
    intervalMs:1,onUpdate:result=>updates.push(result.body),
  }), {code:'generation_protocol'});
  assert.deepEqual(updates, ['prefix']);
});

test('private oversized and malformed snapshots are rejected before publishing them', async () => {
  for (const result of [null,{state:'running',body:''},{state:'completed',body:3},
    {state:'completed',body:'题'.repeat(22000)}]) {
    await assert.rejects(pollAssistantTask(async()=>result, {
      onUpdate:()=>assert.fail('invalid native snapshot'),
    }), {code:'generation_protocol'});
  }
});

test('private synchronous polling cannot outrun a request deadline', async () => {
  await assert.rejects(pollAssistantTask(()=>{
    const until = performance.now() + 25;
    while (performance.now() < until) { /* Synthetic event-loop stall. */ }
    return {state:'completed',body:'late'};
  }, {timeoutMs:1000,requestTimeoutMs:10,onUpdate:()=>assert.fail('late result')}), {code:'inference_timeout'});
});

test('Stories preserve their authentic title and mark built-in samples without fake likes or counts', () => {
  assert.deepEqual(storyText({bundledExample:true,body:'【站内示例】学习复盘\n\n复盘内容',media:[]}), {
    example:true, image:undefined, voice:false, title:'学习复盘', excerpt:'复盘内容',
  });
  assert.equal(storyText({body:'【站内示例】普通用户发布的内容'}).example, false);
  assert.equal(storyText({body:'',media:[{kind:'audio'}]}).title, '语音故事');
});

test('compatible connections surface explicit context overflow codes for one bounded retry', async context => {
  const api = { provider:'custom', endpoint:'https://provider.invalid/v1/chat/completions', model:'fixture', key:'' };
  const request = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { code: 'context_length_exceeded' } }, { status: 400 }));
  const history = [{ role:'user', content:'test' }];
  await assert.rejects(requestOwnModel(api, history), { code: 'context_length_exceeded' });
  request.mock.mockImplementation(async () => Response.json({ error: { code: 'invalid_api_key' } }, { status: 401 }));
  await assert.rejects(requestOwnModel(api, history), error => error.code === undefined && /401/.test(error.message));
});
