const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

async function until(check, description, ms = 12000) {
  const deadline = Date.now() + ms;
  do {
    const result = await check();
    if (result) return result;
    await wait(100);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for ' + description);
}

async function launch(profile, url, {extensionDir, privateMode = !extensionDir} = {}) {
  const executable = process.env.CHAT_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const extensions = extensionDir ? ['--disable-extensions-except=' + extensionDir, '--load-extension=' + extensionDir] : ['--disable-extensions'];
  const proc = spawn(executable, ['--headless=new', '--no-first-run', ...(privateMode ? ['--inprivate'] : []), '--disable-background-networking',
    '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', ...extensions,
    '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  let startError;
  proc.once('error', error => { startError = error; });
  let socket;
  try {
    const port = await until(async () => {
      if (startError) throw startError;
      return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split(/\r?\n/)[0];
    }, 'Chromium DevTools port');
    const info = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const page = info.find(target => target.type === 'page' && target.url === 'about:blank') || info.find(target => target.type === 'page');
    if (!page) throw new Error('Browser did not create a page');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const pending = new Map(), exceptions = [], network = [];
    let serial = 0;
    socket.addEventListener('message', ({data}) => {
      const reply = JSON.parse(data); if(reply.method==='Network.responseReceived')network.length<500&&network.push({url:reply.params.response.url.startsWith('data:')?'inline-asset':reply.params.response.url.split('?')[0].replace(/\/api\/study\/[a-f0-9]{32}/g,'/api/study/<scope>').slice(0,240),status:reply.params.response.status,type:reply.params.type});if(reply.method==='Network.loadingFailed')network.length<500&&network.push({error:reply.params.errorText,type:reply.params.type});
      if (reply.method === 'Runtime.exceptionThrown') exceptions.push(reply.params.exceptionDetails.text);
      if (!pending.has(reply.id)) return;
      const { resolve, reject } = pending.get(reply.id);
      pending.delete(reply.id);
      if (reply.error) reject(new Error(reply.error.message));
      else resolve(reply.result);
    });
    socket.addEventListener('close', () => {
      for (const { reject } of pending.values()) reject(new Error('Browser connection closed'));
      pending.clear();
    });
    const command = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++serial;
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Browser command timed out: '+method));},15000);
      pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});
      socket.send(JSON.stringify({ id, method, params }));
    });
    await command('Runtime.enable');
    await command('Page.navigate', { url });
    return {
      exceptions, network,
      command,
      async evaluate(expression) {
        const data = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout:10000 });
        if (data.exceptionDetails) throw new Error(data.exceptionDetails.exception?.description || data.exceptionDetails.text);
        return data.result.value;
      },
      async close() {
        await Promise.race([command('Browser.close').catch(() => {}), wait(1500)]);
        socket.close();
        if (proc.exitCode === null) proc.kill();
      },
    };
  } catch (error) {
    socket?.close();
    if (proc.exitCode === null) proc.kill();
    throw error;
  }
}

module.exports = { launch, until };
