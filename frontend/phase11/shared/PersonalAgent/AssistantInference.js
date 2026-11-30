const id = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), number => number.toString(16).padStart(2, '0')).join('');

function waitForUpdate(signal, delay) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function assistantInference(api, messages, { model, signal, maxTokens, onText = () => {}, onFinish, web = false }) {
  if (!model) throw new Error('先在模型连接中选择一个可用模型。');
  const requestId = id();
  const payload = { requestId, aiUserId: model, messageCount: String(messages.length), maxOutputTokens: String(maxTokens) };
  if (web) payload.nonConfidentialConsent = 'true';
  messages.forEach((message, index) => {
    payload[`role${index}`] = message.role;
    payload[`content${index}`] = message.content;
  });
  let created = false;
  let answer = '';
  let after = 0;
  let terminal = false;
  let failures = 0;
  try {
    let result = await api.start(payload, signal);
    created = true;
    while (!signal.aborted) {
      if (Array.isArray(result?.pieces)) {
        const piece = result.pieces.join('');
        if (piece) { answer += piece; onText(answer); }
        after = result.next;
        terminal = !['queued', 'running'].includes(result.state);
        if (result.pieces.length < 64) {
          if (terminal) {
            if (result.state === 'completed') {
              onFinish?.(result.outputLimited ? 'length' : undefined);
              return answer;
            }
            if (result.error === 'private_generation_expired') throw new Error('模型服务等待超时，回答未完成。');
            throw new Error(result.state === 'cancelled' ? '生成已停止' : '模型未完成回答，请测试连接。');
          }
          await waitForUpdate(signal, answer ? 300 : 180);
        }
      }
      result = null;
      try {
        result = await api.poll(requestId, after, signal);
        if (!Array.isArray(result?.pieces)) throw new Error('模型服务返回了无效的生成状态。');
        failures = 0;
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof TypeError || [408, 502, 503, 504].includes(error.status)) || ++failures > 2) throw error;
        await waitForUpdate(signal, failures * 500);
      }
    }
    throw signal.reason;
  } finally {
    if (!terminal && (created || signal.aborted)) api.stop(requestId).catch(() => {});
  }
}
