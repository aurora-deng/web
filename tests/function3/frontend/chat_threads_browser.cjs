/* Real Edge and frontend modules with a disposable loopback API fixture. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {launch, until} = require('../../project/edge_loopback.cjs');

const project = path.resolve(__dirname, '../../..');
const frontend = path.join(project, 'frontend');
const types = {'.html':'text/html;charset=UTF-8','.js':'text/javascript;charset=UTF-8','.css':'text/css;charset=UTF-8',
  '.jpg':'image/jpeg','.png':'image/png','.json':'application/json'};

async function main() {
  const build = path.join(project, 'build-model-output-check');
  await fs.mkdir(build, {recursive:true});
  const artifact = await fs.mkdtemp(path.join(build, 'chat-thread-browser-'));
  const makeMessage = (id, body, options = {}) => ({id, sequence:id, conversationId:1, senderId:2,
    clientMessageId:`fixture-${id}`, body, state:'active', createdAt:Date.now(), attachments:[], ...options});
  const first = makeMessage(1, '合成线程根消息');
  const reply = makeMessage(2, '第一条合成回复', {threadRootId:'1'});
  const secondRoom = makeMessage(11, '另一会话的关注线程', {conversationId:2,sequence:1});
  const secondRoomReply = makeMessage(12, '另一会话的新回复', {conversationId:2,sequence:2,threadRootId:'11'});
  const messages = [first, reply];
  const writes = [], reads = [];
  let followed = false, secondUnread = true, recordedError;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const json = (body, status = 200) => res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(body));
    const decode = async () => { const items = []; for await (const part of req) items.push(part); return JSON.parse(Buffer.concat(items)); };
    try {
      switch (url.pathname) {
        case '/api/me': return json({user:{id:3, username:'fixture',displayName:'合成账号'}, csrfToken:'fixture-csrf'});
        case '/api/client-capabilities': return json({messageThreads:true,messageThreadInbox:true});
        case '/api/conversations': return json([{id:1,kind:'group',title:'合成测试群',state:'active',nextSequence:messages.length + 1},
          {id:2,kind:'group',title:'合成第二群',state:'active',nextSequence:3}]);
        case '/api/conversations/1/members':
        case '/api/conversations/2/members': return json([{userId:2,displayName:'合成成员'},{userId:3,displayName:'合成账号'}]);
        case '/api/conversations/1/preferences':
        case '/api/conversations/2/preferences': return json({notificationsMuted:false,version:'0'});
        case '/api/conversations/1/messages/1/thread':
          if (req.method === 'PATCH') { followed = (await decode()).following === 'true'; return json({following:followed}); }
          return json({root:first,items:messages.filter(row => row.threadRootId),nextCursor:'0',following:followed});
        case '/api/conversations/1/threads/followed': return json({items:followed?[first]:[],nextCursor:'0'});
        case '/api/threads/followed': {
          const onlyUnread = url.searchParams.get('unreadOnly') === 'true';
          const items = [];
          if (!onlyUnread || secondUnread) items.push({...secondRoom,threadUnread:secondUnread});
          if (!onlyUnread && followed) items.push({...first,threadUnread:false});
          return json({items,nextCursor:'0'});
        }
        case '/api/conversations/1/messages/1/thread/read': return json({read:true});
        case '/api/conversations/2/messages': return json([secondRoom,secondRoomReply]);
        case '/api/conversations/2/messages/11/thread': return json({root:secondRoom,items:[secondRoomReply],nextCursor:'0',following:true});
        case '/api/conversations/2/messages/11/thread/read': {
          const payload=await decode();
          reads.push(payload.through);
          if (payload.through === '2') secondUnread=false;
          return json({read:true});
        }
        case '/api/conversations/1/messages': {
          if (req.method !== 'POST') return json(messages);
          const data = await decode();
          writes.push(data);
          assert.equal(data.threadRootId, '1');
          let message = messages.find(row => row.clientMessageId === data.clientMessageId);
          if (!message) {
            message = makeMessage(messages.length+1, data.text, {clientMessageId:data.clientMessageId, threadRootId:'1', senderId:3});
            messages.push(message);
          }
          return json(message, 201);
        }
      }
      if (url.pathname.startsWith('/api/')) return json([]);
      if (!url.pathname.startsWith('/phase11/')) return json({}, 404);
      const file = path.resolve(frontend, '.' + decodeURIComponent(url.pathname) + (url.pathname.endsWith('/') ? 'index.html' : ''));
      if (!file.startsWith(path.join(frontend, 'phase11') + path.sep)) return json({}, 404);
      const bytes = await fs.readFile(file).catch(() => null);
      if (!bytes) return json({}, 404);
      res.writeHead(200, {'Content-Type':types[path.extname(file)] || 'application/octet-stream'}).end(bytes);
    } catch (error) { recordedError = error; if (!res.headersSent) json({}, 500); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await launch(path.join(artifact, 'profile'), origin + '/phase11/');
    const evaluate = (fn, ...args) => browser.evaluate(`(${fn})(...${JSON.stringify(args)})`);
    const waitFor = (fn, label) => until(() => evaluate(fn), label);
    const click = selector => evaluate(value => document.querySelector(value).click(), selector);
    await waitFor(() => document.querySelector('#conversation-list button') !== null, 'conversation selector');
    await evaluate(() => [...document.querySelectorAll('#conversation-list button')].find(button => button.textContent.includes('合成测试群')).click());
    await waitFor(() => document.querySelector('#message-list [data-message-id="1"] .message-citations') !== null, 'thread entry on root');
    assert.equal(await evaluate(() => document.querySelector('#message-list [data-message-id="2"]') === null), true);
    await click('#message-list [data-message-id="1"] .message-citations');
    await waitFor(() => document.querySelector('#chat-thread-rows').textContent.includes('第一条合成回复'), 'thread with replies');
    await click('#chat-thread-follow');
    await waitFor(() => document.querySelector('#chat-thread-follow').textContent === '取消关注', 'followed thread');
    await click('#chat-thread-dialog [data-close-dialog]');
    await click('#chat-thread-list');
    await waitFor(() => document.querySelector('#chat-thread-rows button') !== null, 'followed root list');
    await click('#chat-thread-rows button');
    await waitFor(() => !document.querySelector('#chat-thread-form button[type=submit]').disabled, 'enabled reply form');
    await evaluate(() => {
      const standardFetch = window.fetch;
      let loseResponse = true;
      window.fetch = async (input, options) => {
        const response = await standardFetch(input, options);
        if (loseResponse && options?.method === 'POST' && String(input) === '/api/conversations/1/messages') {
          loseResponse = false;
          await response.arrayBuffer();
          throw new TypeError('Fixture reply committed with lost response');
        }
        return response;
      };
      document.querySelector('#chat-thread-form textarea').value = '重试不重复的合成回复';
    });
    await click('#chat-thread-form button[type=submit]');
    await waitFor(() => document.querySelector('#chat-thread-status').textContent.includes('待确认'), 'uncertain POST outcome');
    await click('#chat-thread-form button[type=submit]');
    await waitFor(() => document.querySelector('#chat-thread-status').textContent.includes('已保存'), 'idempotent retransmission');
    assert.deepEqual(writes[0], writes[1]);
    assert.equal(messages.length, 3);
    if (recordedError) throw recordedError;
    await click('#chat-thread-follow');
    await waitFor(() => document.querySelector('#chat-thread-follow').textContent === '关注线程', 'unfollow');
    assert.equal(followed, false);
    await click('#chat-thread-dialog [data-close-dialog]');
    await waitFor(() => !document.querySelector('#chat-thread-badge').classList.contains('hidden'), 'cross-room unread notification');
    await click('#chat-thread-inbox');
    await waitFor(() => document.querySelector('#chat-thread-rows').textContent.includes('合成第二群'), 'all followed conversations');
    await click('#chat-thread-unread-filter input');
    await waitFor(() => document.querySelector('#chat-thread-rows').textContent.includes('未读'), 'unread-only list');
    await click('#chat-thread-rows button');
    await waitFor(() => document.querySelector('#chat-thread-rows').textContent.includes('另一会话的新回复'), 'open thread in another room');
    await waitFor(() => document.querySelector('#chat-thread-badge').classList.contains('hidden'), 'independent thread read');
    assert.deepEqual(reads,['2']);
    assert.deepEqual(browser.exceptions, []);
    console.log(JSON.stringify({passed:true, browser:'Edge', fixture:true, checks:['collapse replies','follow/reopen/unfollow',
      'retry after lost response without duplicate','cross-room unread and read scope']}));
  } catch (error) {
    const status = await browser?.evaluate('document.querySelector("#chat-thread-status")?.textContent').catch(() => undefined);
    console.error(JSON.stringify({status, exceptionCount:browser?.exceptions.length, writes:writes.length}));
    throw error;
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
