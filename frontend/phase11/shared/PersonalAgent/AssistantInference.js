const id = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), number => number.toString(16).padStart(2, '0')).join('');

function waitForUpdate(signal, delay) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

const timeoutError = () => Object.assign(new Error('模型服务等待超时，回答未完成。'), { name: 'TimeoutError', code: 'inference_timeout' });
const protocolError = () => Object.assign(new Error('模型服务返回了无效的生成状态。'), { code: 'generation_protocol' });

async function abortable(operation, signal) {
  signal.throwIfAborted();
  let abort;
  const stopped = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    return await Promise.race([Promise.resolve().then(() => {
      signal.throwIfAborted();
      return operation(signal);
    }), stopped]);
  } finally { signal.removeEventListener('abort', abort); }
}

// Native private chat returns complete snapshots, rather than remote token pages.
export async function pollAssistantTask(poll, {
  signal = new AbortController().signal, isCurrent = () => true, onUpdate = () => {}, cancel = () => {},
  timeoutMs = 180000, requestTimeoutMs = 15000, idleTimeoutMs = 90000, intervalMs = 400,
}) {
  for (const [value, limit] of [[timeoutMs, 300000], [requestTimeoutMs, 30000],
    [idleTimeoutMs, 300000], [intervalMs, 1000]]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > limit) throw new Error('生成限制无效。');
  }
  signal.throwIfAborted();
  const deadline = new AbortController(), expiresAt = performance.now() + timeoutMs;
  const timer = setTimeout(() => deadline.abort(timeoutError()), timeoutMs);
  signal = AbortSignal.any([signal, deadline.signal]);
  let terminal = false, body = '', progressAt = performance.now();
  const current = () => {
    signal.throwIfAborted();
    if (!isCurrent()) throw new DOMException('会话已切换', 'AbortError');
  };
  try {
    while (true) {
      current();
      const remaining = Math.min(expiresAt - performance.now(), idleTimeoutMs - (performance.now() - progressAt));
      if (remaining <= 0) throw timeoutError();
      const requestDeadline = new AbortController(), duration = Math.min(requestTimeoutMs, remaining);
      const until = performance.now() + duration;
      const requestTimer = setTimeout(() => requestDeadline.abort(timeoutError()), duration);
      let result;
      try { result = await abortable(poll, AbortSignal.any([signal, requestDeadline.signal])); }
      finally { clearTimeout(requestTimer); }
      current();
      if (performance.now() >= until) throw timeoutError();
      if (!result || !['streaming', 'completed', 'failed', 'cancelled'].includes(result.state) ||
          typeof result.body !== 'string' || result.body.length > 65536 ||
          new TextEncoder().encode(result.body).length > 65536 || !result.body.startsWith(body)) throw protocolError();
      if (result.body !== body) progressAt = performance.now();
      body = result.body;
      onUpdate(result);
      if (result.state !== 'streaming') { terminal = true; return result; }
      await waitForUpdate(signal, Math.min(intervalMs, Math.max(1, idleTimeoutMs - (performance.now() - progressAt))));
    }
  } finally {
    clearTimeout(timer);
    if (!terminal) {
      try { Promise.resolve(cancel(AbortSignal.timeout(2000))).catch(() => {}); }
      catch { /* Preserve the original cancellation/timeout. */ }
    }
  }
}

export async function assistantInference(api, messages, {
  model, signal = new AbortController().signal, maxTokens, onText = () => {}, onFinish, web = false,
  timeoutMs = 300000, requestTimeoutMs = 15000, idleTimeoutMs = 90000,
  maxOutputBytes = 65536, maxPages = 4096,
}) {
  if (!model) throw new Error('先在模型连接中选择一个可用模型。');
  for (const [value, limit] of [[timeoutMs, 300000], [requestTimeoutMs, 30000],
    [idleTimeoutMs, 300000], [maxOutputBytes, 262144], [maxPages, 4096]]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > limit) throw new Error('生成限制无效。');
  }
  signal.throwIfAborted();
  const requestId = id();
  const payload = { requestId, aiUserId: model, messageCount: String(messages.length), maxOutputTokens: String(maxTokens) };
  if (web) payload.nonConfidentialConsent = 'true';
  messages.forEach((message, index) => {
    payload[`role${index}`] = message.role;
    payload[`content${index}`] = message.content;
  });
  const deadline = new AbortController();
  const expiresAt = performance.now() + timeoutMs;
  const timer = setTimeout(() => deadline.abort(timeoutError()), timeoutMs);
  signal = AbortSignal.any([signal, deadline.signal]);
  let attempted = false;
  let closed = false;
  let answer = '';
  let bytes = 0;
  let pages = 0;
  let after = 0;
  let terminal = false;
  let failures = 0;
  let progressAt = performance.now();
  const encoder = new TextEncoder();
  const stop = () => {
    // Cleanup has an independent deadline: the generation signal is already aborted.
    try { Promise.resolve(api.stop(requestId, AbortSignal.timeout(2000))).catch(() => {}); }
    catch { /* Cleanup must never replace the original generation error. */ }
  };
  const request = async operation => {
    const remaining = Math.min(idleTimeoutMs - (performance.now() - progressAt), expiresAt - performance.now());
    if (remaining <= 0) throw timeoutError();
    const deadline = new AbortController();
    const duration = Math.min(requestTimeoutMs, remaining), until = performance.now() + duration;
    const timer = setTimeout(() => deadline.abort(timeoutError()), duration);
    try {
      const result = await abortable(operation, AbortSignal.any([signal, deadline.signal]));
      if (performance.now() >= until) throw timeoutError();
      return result;
    }
    finally { clearTimeout(timer); }
  };
  try {
    let result = await request(requestSignal => {
      attempted = true;
      const pending = Promise.resolve(api.start(payload, requestSignal));
      // A late start can create work after the first cancel reached the server.
      pending.then(() => { if (closed) stop(); }, () => {});
      return pending;
    });
    if (result == null) throw protocolError();
    while (true) {
      signal.throwIfAborted();
      if (performance.now() >= expiresAt) throw timeoutError();
      if (result !== null) {
        if (++pages > maxPages || !Array.isArray(result?.pieces) || result.pieces.length > 64 ||
            !result.pieces.every(piece => typeof piece === 'string') ||
            !['queued', 'running', 'completed', 'cancelled', 'failed'].includes(result.state) ||
            !Number.isSafeInteger(result.next) || result.next !== after + result.pieces.length) throw protocolError();
        if (result.pieces.reduce((length, piece) => length + piece.length, bytes) > maxOutputBytes)
          throw Object.assign(new Error('模型输出超过本次限制。'), { code: 'generation_output_limit' });
        const piece = result.pieces.join('');
        bytes += encoder.encode(piece).length;
        if (bytes > maxOutputBytes) throw Object.assign(new Error('模型输出超过本次限制。'), { code: 'generation_output_limit' });
        if (result.next > after) progressAt = performance.now();
        if (piece) { answer += piece; onText(answer); }
        after = result.next;
        if (result.pieces.length < 64) {
          if (!['queued', 'running'].includes(result.state)) {
            terminal = true;
            if (result.state === 'completed') {
              onFinish?.(result.outputLimited ? 'length' : undefined);
              return answer;
            }
            if (result.error === 'private_generation_expired') throw new Error('模型服务等待超时，回答未完成。');
            throw new Error(result.state === 'cancelled' ? '生成已停止' : '模型未完成回答，请测试连接。');
          }
          await waitForUpdate(signal, Math.min(answer ? 300 : 180,
            Math.max(1, idleTimeoutMs - (performance.now() - progressAt))));
        }
      }
      result = null;
      try {
        result = await request(requestSignal => api.poll(requestId, after, requestSignal));
        if (result == null) throw protocolError();
        failures = 0;
      } catch (error) {
        signal.throwIfAborted();
        if (performance.now() - progressAt >= idleTimeoutMs) throw timeoutError();
        if (!(error instanceof TypeError || error.name === 'TimeoutError' || [408, 502, 503, 504].includes(error.status)) || ++failures > 2) throw error;
        await waitForUpdate(signal, failures * 500);
      }
    }
  } finally {
    closed = true;
    clearTimeout(timer);
    if (!terminal && attempted) stop();
  }
}
