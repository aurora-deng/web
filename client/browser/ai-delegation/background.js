import { allowedSender, approvedTask, settings } from './policy.mjs';
import { handOff } from './page-relay.mjs';

const jobs = new Map();

function closeJob(job, state, text = '') {
  if (!jobs.delete(job.id)) return;
  clearTimeout(job.timer);
  try { job.port.postMessage({id:job.id, state, text}); } catch { /* The requester closed. */ }
  if (job.tabId !== undefined) chrome.tabs.remove(job.tabId).catch(() => {});
}

function runOnReady(job) {
  if (job.injected || !jobs.has(job.id)) return;
  job.injected = true;
  chrome.scripting.executeScript({target:{tabId:job.tabId}, func:handOff,
    args:[job.url, job.id, job.prompt]}).then(results => {
    if (results[0]?.result !== true) closeJob(job, 'provider-unavailable');
  }).catch(() => closeJob(job, 'provider-unavailable'));
}

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== 'complete') return;
  const job = Array.from(jobs.values()).find(candidate => candidate.tabId === tabId);
  if (job) runOnReady(job);
});
chrome.tabs.onRemoved.addListener(tabId => {
  const job = Array.from(jobs.values()).find(candidate => candidate.tabId === tabId);
  if (job) closeJob(job, 'interrupted');
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.channel !== 'nebula-provider-v1' || sender.frameId !== 0) return;
  const job = jobs.get(message.jobId);
  if (!job || sender.tab?.id !== job.tabId || sender.url !== job.url) return;
  if (message.type === 'error') { closeJob(job, 'interrupted'); return; }
  if (typeof message.text !== 'string' || message.text.length > 65536) return;
  if (message.type === 'done') closeJob(job, 'completed', message.text);
  else if (message.type === 'text') {
    try { job.port.postMessage({id:job.id, state:'running', text:message.text}); }
    catch { closeJob(job, 'stopped'); }
  }
});

chrome.runtime.onConnectExternal.addListener(port => {
  if (port.name !== 'nebula-ai-relay-v1') { port.disconnect(); return; }
  let closed = false;
  port.onDisconnect.addListener(() => {
    closed = true;
    for (const job of jobs.values()) if (job.port === port) closeJob(job, 'stopped');
  });
  port.onMessage.addListener(async message => {
    if (message?.kind === 'ping') return;
    try {
      const {binding} = await chrome.storage.local.get('binding');
      if (closed) return;
      const config = binding && settings(binding.origin, binding.providers);
      if (!config || !allowedSender(port.sender, config.origin)) { port.disconnect(); return; }
      if (message?.kind === 'catalog') { port.postMessage({catalog:config.providers}); return; }
      if (message?.kind === 'stop') {
        const job = jobs.get(message.id);
        if (job?.port === port) closeJob(job, 'stopped');
        return;
      }
      if (message?.kind !== 'run') return;
      const provider = approvedTask(message, config.providers);
      if (!provider || provider.url !== message.url || jobs.size >= 4 || jobs.has(message.id) ||
          Array.from(jobs.values()).some(job => job.port === port)) {
        port.postMessage({id:message.id, state:'rejected'}); return;
      }
      const job = {id:message.id, port, url:provider.url, prompt:message.prompt,
        timer:setTimeout(() => closeJob(job, 'timeout'), 125000)};
      jobs.set(job.id, job);
      try {
        const tab = await chrome.tabs.create({url:job.url, active:false, windowId:port.sender.tab.windowId});
        if (!jobs.has(job.id)) { await chrome.tabs.remove(tab.id); return; }
        job.tabId = tab.id;
        const current = await chrome.tabs.get(tab.id);
        if (current.status === 'complete') runOnReady(job);
      } catch { closeJob(job, 'provider-unavailable'); }
    } catch { if (!closed) port.disconnect(); }
  });
});
