function localUrl(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash) throw Error('请填写无参数的本机 HTTP 地址。');
  return url;
}

export function settings(origin, rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 12) throw Error('请填写 1 至 12 个站点。');
  const workspace = localUrl(origin);
  if (workspace.pathname !== '/') throw Error('小研来源只填写地址和端口。');
  const names = new Set(), urls = new Set();
  const providers = rows.map(({name, url}, index) => {
    name = typeof name === 'string' ? name.trim() : '';
    const target = localUrl(url);
    if (!name || name.length > 48 || names.has(name) || urls.has(target.href) || target.origin === workspace.origin)
      throw Error('站点名称和入口不能重复，站点须与小研使用独立本机来源。');
    names.add(name); urls.add(target.href);
    return {id:String(index + 1), name, url:target.href};
  });
  return {origin:workspace.origin, providers};
}

export function allowedSender(sender, origin) {
  try {
    const url = new URL(sender?.url);
    return Boolean(sender.tab?.id >= 0 && sender.frameId === 0 && url.origin === origin && url.pathname.startsWith('/phase11/'));
  } catch { return false; }
}

export function approvedTask(message, providers) {
  if (!message || typeof message.prompt !== 'string' || typeof message.id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(message.id) || !message.prompt.trim() || message.prompt.length > 8000 || message.confirmed !== true)
    return null;
  return providers.find(provider => provider.id === message.provider) || null;
}
