/* Real Edge and the shipped model client, using synthetic prompts on the local Ollama endpoint. */
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launch, until } = require('../../project/edge_loopback.cjs');

const root = path.resolve(__dirname, '../../..');
const source = path.join(root, 'frontend/phase11/shared/ModelConnection/ModelConnection.js');
const base = 'http://127.0.0.1:11434';
const model = process.env.NEBULA_BENCH_OLLAMA_MODEL || 'qwen3:8b-q4_K_M';
const short = [
  'What does an HTTP 304 response indicate? One sentence.',
  'Define a race condition. One sentence.',
  'What is 32 plus 10? Give only the number.',
  'Give one reason to use a prepared SQL statement.',
  'What does a TCP ACK indicate? One sentence.',
  'Give a difference between a process and a thread. One sentence.',
  'What does a hash map use a hash function for? One sentence.',
  'What does a retry timeout limit? One sentence.',
  'What is the purpose of a file checksum? One sentence.',
  'Give one use of a bounded queue.',
];
const long = ['queues', 'locking', 'caching', 'networking', 'database durability'].map(topic =>
  'Write a numbered English tutorial about ' + topic +
  '. Include 20 items with at least 30 words per item, then write END_TUTORIAL on its own line. Start directly with item 1.');
const context = ['The first line contains the answer. Return only code word TOPAZ493.', ...Array.from({length: 310}, (_, i) =>
  'Record ' + i + ': the queue delivered a synthetic marker for a repeatable benchmark.'), 'What code word was in the first line?'].join('\n');
const readNumber = (raw, maximum) => {
  const number = raw === undefined ? maximum : Number(raw);
  if (!Number.isInteger(number) || number < 0 || number > maximum) throw Error('Invalid repeat count');
  return number;
};
const nShort = readNumber(process.env.NEBULA_BENCH_SHORT, short.length);
const nLong = readNumber(process.env.NEBULA_BENCH_LONG, long.length);
const selectedContext = process.env.NEBULA_BENCH_CONTEXT;
if (selectedContext && !['4096', '8192'].includes(selectedContext)) throw Error('Expected 4096 or 8192');
const contexts = selectedContext ? [Number(selectedContext)] : [8192, 4096];

async function main() {
  const metadata = await (await fetch(base + '/api/version', {signal:AbortSignal.timeout(3000)})).json();
  const tags = await (await fetch(base + '/api/tags')).json();
  const tag = tags.models.find(row => row.name === model);
  assert(tag, 'The requested model is not already installed');
  const moduleBytes = await fs.readFile(source);
  const out = path.join(root, 'build-model-output-check');
  await fs.mkdir(out, { recursive: true });
  const run = await fs.mkdtemp(path.join(out, 'edge-ollama-'));
  const reportPath = path.join(run, 'browser-ollama.json');
  const report = {
    model, modelDigest: tag.digest, ollamaVersion: metadata.version, modelClientSha256: createHash('sha256').update(moduleBytes).digest('hex'),
    measuredAt: new Date().toISOString(), contexts, requested: {short:nShort, long:nLong}, rows: [],
  };
  const service = http.createServer((request, response) => {
    if (request.url === '/ModelConnection.js') {
      response.writeHead(200, {'Content-Type': 'text/javascript'}).end(moduleBytes);
    } else response.writeHead(200, {'Content-Type': 'text/html'}).end('<title>Ollama browser benchmark</title><output id="answer"></output>');
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  let browser;
  const save = () => fs.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  try {
    browser = await launch(path.join(run, 'profile'), 'http://127.0.0.1:' + service.address().port);
    await until(() => browser.evaluate('Boolean(document.querySelector("#answer"))'), 'benchmark page');
    report.userAgent = await browser.evaluate('navigator.userAgent');
    console.log(reportPath);
    for (const ctx of contexts) {
      const longTests = long.slice(0, nLong).map(prompt => ['long', prompt]);
      const contextTest = ['context', context];
      const tests = [['warmup', 'Respond briefly with OK.'], ...short.slice(0, nShort).map(prompt => ['short', prompt]),
        ...(ctx === 4096 ? [contextTest, ...longTests] : [...longTests, contextTest])];
      for (const [kind, prompt] of tests) {
        const args = { model, endpoint:base, ctx, kind, prompt };
        const metrics = await browser.evaluate('(' + measure.toString() + ')(' + JSON.stringify(args) + ')');
        report.rows.push({ctx, kind, ...metrics});
        await save();
        console.log(JSON.stringify({ctx, kind, ...metrics}));
      }
    }
  } catch (error) {
    report.error = error.message;
    await save();
    throw error;
  } finally {
    await browser?.close();
    service.close();
  }
}

async function measure({model, endpoint, ctx, kind, prompt}) {
  const { requestOwnModel } = await import('/ModelConnection.js');
  const start = performance.now(), output = document.querySelector('#answer'), savedFetch = window.fetch;
  let first = null, finished = null, completion, pending = '';
  output.textContent = '';
  window.fetch = async (...args) => {
    if (ctx !== 8192) {
      const body = JSON.parse(args[1].body);
      body.options.num_ctx = ctx;
      args[1] = {...args[1], body:JSON.stringify(body)};
    }
    const incoming = await savedFetch.apply(window, args);
    if (!incoming.ok) return incoming;
    const stream = incoming.body.pipeThrough(new TransformStream({
      transform(bytes, controller) {
        pending += this.decoder.decode(bytes, {stream:true});
        readLines();
        controller.enqueue(bytes);
      },
      start() { this.decoder = new TextDecoder(); },
      flush() { pending += this.decoder.decode() + '\n'; readLines(); },
    }));
    return new Response(stream, {status:incoming.status, headers:incoming.headers});
  };
  function readLines() {
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (line.trim()) {
        const row = JSON.parse(line);
        if (row.done) completion = row;
      }
    }
  }
  try {
    const text = await requestOwnModel({provider:'ollama', endpoint, model, key:''}, [{role:'user', content:prompt}], {
      maxTokens:2048, signal:AbortSignal.timeout(360000),
      onText: value => { output.textContent = value; first ??= performance.now() - start; },
      onFinish: value => { finished = value; },
    });
    return {firstMs:first, totalMs:performance.now() - start, loadMs:completion?.load_duration / 1e6,
      prefillMs:completion?.prompt_eval_duration / 1e6, promptTokens:completion?.prompt_eval_count,
      answerTokens:completion?.eval_count, tokensPerSecond:completion?.eval_count / (completion?.eval_duration / 1e9),
      finish:finished, complete:kind === 'context' ? text.trim().includes('TOPAZ493') : kind === 'long' ? text.includes('END_TUTORIAL') : Boolean(text.trim())};
  } finally { window.fetch = savedFetch; }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
