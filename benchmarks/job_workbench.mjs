// Synthetic, anonymized baseline. Run with: node benchmarks/job_workbench.mjs
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {runInNewContext} from 'node:vm';
import {bossAdapter} from '../frontend/phase11/jobs/JobPlatforms.js';

const script = readFileSync(new URL('../frontend/phase11/jobs/boss-helper.user.js', import.meta.url), 'utf8');
const helper = script.slice(script.indexOf('function createPatrolMatcher()'), script.indexOf('/* Presentation only'));
const context = {};
runInNewContext(`${helper}\nglobalThis.matcher = createMatcher();`, context, {timeout:3000});
const matcher = context.matcher;
const profile = {...matcher.DEFAULT, resumeText:'C++ Linux 网络编程 多线程', graduation:2027};
const jobs = Array.from({length:10000}, (_,i) => ({company:`示例公司${i}`, title:'C++ 后端实习', city:'上海',
  url:`https://www.zhipin.com/job_detail/sample${i}.html`, description:'C++ Linux 网络编程，2027 届本科，实习三个月。',
  tags:'实习', complete:true, status:'ready'}));

function measure(name, rounds, action) {
  const times = [];
  action(); // warm up
  for (let i=0;i<rounds;i++) {
    const start = performance.now(); action(); times.push(performance.now()-start);
  }
  times.sort((a,b)=>a-b);
  const p50=times[Math.floor((times.length-1)*.5)], p95=times[Math.ceil(times.length*.95)-1];
  process.stdout.write(`${name}: P50 ${p50.toFixed(1)} ms, P95 ${p95.toFixed(1)} ms (${rounds} runs)\n`);
}

measure('import 10k BOSS records', 7, () => bossAdapter.importBackup({version:1,jobs}));
const responses = jobs.map((job, i) => ({...job, key:`boss:sample${i}`, status:i % 2 ? 'contacted' : 'submitted',
  ...(i % 2 ? {} : {attachmentQueueState:'sent', evidence:'聊天中已发现我方附件简历消息',
    submittedAt:'2026-11-30T08:00:00Z'})}));
const replies = responses.map((job, i) => ({jobKey:job.key, id:`event-${i}`,
  content:i % 3 ? '您好，可以进一步沟通' : '请发送附件简历', observedAt:'2026-11-30T08:00:00Z'}));
measure('import and classify 10k BOSS replies', 7, () => bossAdapter.importBackup({version:1,jobs:responses,replies}));
measure('evaluate 1k JD records', 7, () => {for (const job of jobs.slice(0,1000)) matcher.evaluate(job, profile);});
process.stdout.write('Synthetic benchmark only; browser DOM, real network latency and live BOSS accuracy are not measured.\n');
