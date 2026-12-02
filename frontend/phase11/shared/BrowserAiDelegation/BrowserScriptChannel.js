export function connectScriptChannel(extensionId, lifetime) {
  if (!/^[a-p]{32}$/.test(extensionId) || typeof globalThis.chrome?.runtime?.connect !== 'function')
    throw Error('请在支持扩展的本机浏览器中检查扩展 ID 和绑定。');
  lifetime.throwIfAborted();
  const port = chrome.runtime.connect(extensionId, {name:'nebula-ai-relay-v1'});
  let disconnected = false;
  port.onDisconnect.addListener(() => { disconnected = true; void chrome.runtime.lastError; });
  function close() {
    if (!disconnected) port.disconnect();
    disconnected = true;
    lifetime.removeEventListener('abort', close);
  }
  lifetime.addEventListener('abort', close, {once:true});

  function request(message, signal, accept) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      if (disconnected) { reject(Error('浏览器扩展连接已断开，请重新绑定。')); return; }
      const keepAlive = message.id ? setInterval(() => {
        try { port.postMessage({kind:'ping', id:message.id}); } catch { interrupt(); }
      }, 12000) : null;
      function settle(done, value) {
        clearInterval(keepAlive);
        port.onMessage.removeListener(receive);
        port.onDisconnect.removeListener(interrupt);
        signal.removeEventListener('abort', cancel);
        done(value);
      }
      function interrupt() {
        // Chrome 要求在断开回调中读取 lastError，避免未处理控制台错误。
        void chrome.runtime.lastError;
        settle(reject, Error('无法连接浏览器扩展，请检查小研来源与绑定。'));
      }
      function cancel() {
        if (message.id && !disconnected) {
          try { port.postMessage({kind:'stop', id:message.id}); } catch { /* Port already closed. */ }
        }
        settle(reject, signal.reason);
      }
      function receive(value) {
        try {
          const result = accept(value);
          if (result !== undefined) settle(resolve, result);
        } catch (error) { settle(reject, error); }
      }
      signal.addEventListener('abort', cancel, {once:true});
      port.onMessage.addListener(receive);
      port.onDisconnect.addListener(interrupt);
      try { port.postMessage(message); } catch { interrupt(); }
    });
  }

  return {
    close,
    catalog: signal => request({kind:'catalog'}, signal, value => Array.isArray(value?.catalog) ? value.catalog : undefined),
    run(site, prompt, onText, signal) {
      const id = crypto.randomUUID();
      let answer = '';
      return request({kind:'run', id, provider:site.provider, url:site.url, prompt, confirmed:true}, signal, value => {
        if (value?.id !== id) return;
        if (typeof value.text === 'string' && value.text.length <= 65536 && value.text) {
          answer = value.text;
          onText(answer);
        }
        if (value.state === 'running') return;
        if (value.state === 'completed' && answer.trim()) return answer;
        throw Error({
          'provider-unavailable':'网页没有启用协作协议，或登录已失效。',
          timeout:'等待网页 AI 回复超时。', interrupted:'网页协作中断。',
          rejected:'站点配置已变化或有任务在执行，请重新连接后确认。',
        }[value.state] || '网页 AI 未返回完整答案。');
      });
    },
  };
}
