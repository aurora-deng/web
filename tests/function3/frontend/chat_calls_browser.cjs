const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {launch, until} = require('../../project/edge_loopback.cjs');

async function main() {
  const project = path.resolve(__dirname, '../../..');
  const output = await fs.mkdtemp(path.join(project, 'build-model-output-check', 'chat-calls-browser-'));
  const source = await fs.readFile(path.join(project, 'frontend/phase11/chat/ChatCalls/ChatCalls.js'));
  const page = await fs.readFile(path.join(project, 'frontend/phase11/index.html'), 'utf8');
  const panel = page.match(/<section id="chat-call-panel"[\s\S]*?<\/section>/)[0];
  const start = page.match(/<button id="chat-call-start"[\s\S]*?<\/button>/)[0];
  const fixture = `<!doctype html><meta charset="utf-8"><body></body>
    <script type="module">
    import {mountChatCalls} from '/calls.js';
    const root = document.body;
    const views = [];
    const active = [];
    const commands = [];
    const notices = [[], []];
    const granted = [];
    const engines = [];
    const tracks = [];
    const timers = [];
    const OriginalRTC = RTCPeerConnection;
    window.RTCPeerConnection = class extends OriginalRTC {
      constructor(config) { super(config); engines.push(this); }
    };
    let denyMic = false;
    navigator.mediaDevices.getUserMedia = async constraints => {
      granted.push(constraints);
      if (constraints.audio && denyMic)
        throw new DOMException('fixture permission denied', 'NotAllowedError');
      let stream;
      if (constraints.audio) {
        const context = new AudioContext();
        await context.resume();
        const tone = context.createOscillator();
        const output = context.createMediaStreamDestination();
        tone.connect(output);
        tone.start();
        stream = output.stream;
      } else {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 120;
        const context = canvas.getContext('2d');
        let frame = 0;
        const draw = () => {
          context.fillStyle = frame++ % 2 ? '#0bd' : '#f83';
          context.fillRect(0, 0, canvas.width, canvas.height);
        };
        draw();
        timers.push(setInterval(draw, 66));
        stream = canvas.captureStream(15);
      }
      tracks.push(...stream.getTracks());
      return stream;
    };
    const pending = new Map();
    function signal(index, command) {
      if (typeof command.content !== 'string') throw new Error('call frame must carry an explicit content field');
      commands.push(command.status);
      const {id:tab, replyTo:call, status, conversationId, content} = command;
      const event = {type:'chat.call.event', id:call, status, conversationId, from:index + 1, content};
      const target = 1 - index;
      const otherTab = pending.get(call)?.[target];
      if (status === 'invite') {
        pending.set(call, {[index]:tab});
      } else if (status === 'accept') {
        pending.get(call)[index] = tab;
        queueMicrotask(() => active[index].receive({...event, status:'accepted-here', replyTo:tab}));
      }
      if (status !== 'keepalive') queueMicrotask(() => active[target].receive({
        ...event, replyTo:otherTab, status:status === 'decline' ? 'end' : status
      }));
      return true;
    }
    for (let index = 0; index < 2; index++) {
      const element = document.createElement('div');
      root.append(element);
      const tree = element.attachShadow({mode:'open'});
      views.push(tree);
      tree.innerHTML = ${JSON.stringify(start + panel)};
      const conversation = {id:45, title:'合成测试', kind:'direct'};
      active.push(mountChatCalls({$:selector => tree.querySelector(selector),
        state:{me:{id:index + 1}, conversation, conversations:[conversation], socket:{readyState:1}},
        actions:{sendSocket: command => signal(index, command), toast: text => notices[index].push(text)}}));
    }
    window.fixture = {
      commands, notices, granted, tracks,
      node:(i, id) => views[i].getElementById('chat-call-' + id),
      denyMic:() => {denyMic = true;},
      disconnect:() => {active[0].disconnect(); active[1].disconnect();},
      stats:async () => Promise.all(engines.map(async peer => {
        const records = [...(await peer.getStats()).values()].filter(record => record.type === 'inbound-rtp');
        return {state:peer.connectionState,
          audio:records.find(record => record.kind === 'audio')?.bytesReceived || 0,
          video:records.find(record => record.kind === 'video')?.framesDecoded || 0};
      }))
    };
    </script>`;
  const httpServer = http.createServer((request, response) => {
    if (request.url === '/calls.js') response.writeHead(200, {'Content-Type':'text/javascript'}).end(source);
    else response.writeHead(200, {'Content-Type':'text/html;charset=utf-8'}).end(fixture);
  });
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await launch(path.join(output, 'profile'), 'http://127.0.0.1:' + httpServer.address().port);
    await until(() => browser.evaluate('Boolean(window.fixture)'), 'call controls initialized');
    const read = expression => browser.evaluate(expression);
    const click = async (side, id) => {
      const reply = await browser.command('Runtime.evaluate', {
        expression:`fixture.node(${side}, ${JSON.stringify(id)}).click()`, userGesture:true
      });
      assert.equal(reply.exceptionDetails, undefined);
    };
    await click(0, 'start');
    await until(() => read('!fixture.node(1, "accept").hidden'), 'incoming call');
    assert.deepEqual(await read('fixture.granted'), []);
    await click(1, 'accept');
    await until(async () => (await read('fixture.stats()')).filter(peer => peer.state === 'connected' && peer.audio).length === 2,
      'bidirectional audio', 18000);
    assert.deepEqual(await read('fixture.granted'), [{audio:true, video:false}, {audio:true, video:false}]);
    assert.equal(await read('fixture.node(0, "local").hidden && fixture.node(1, "remote").hidden'), true);
    await click(0, 'mute');
    assert.equal(await read('fixture.node(0, "mute").getAttribute("aria-pressed")'), 'true');
    await click(0, 'camera');
    await click(1, 'camera');
    const media = await until(async () => {
      const stats = await read('fixture.stats()');
      return stats.length === 2 && stats.every(peer => peer.video > 0) ? stats : null;
    }, 'bidirectional camera frames');
    await click(0, 'camera');
    assert.equal(await read('fixture.node(0, "local").hidden && fixture.tracks.some(t => t.kind === "video" && t.readyState === "ended")'), true);
    await click(0, 'hangup');
    await until(() => read('fixture.node(0, "panel").hidden && fixture.node(1, "panel").hidden'), 'hangup reaches both sides');
    assert.equal(await read('fixture.tracks.every(track => track.readyState === "ended")'), true);

    await click(0, 'start');
    await until(() => read('!fixture.node(1, "accept").hidden'), 'second incoming call');
    await read('fixture.denyMic()');
    await click(1, 'accept');
    await until(() => read('fixture.notices[1].some(text => text.includes("未授权")) && fixture.node(0, "panel").hidden'),
      'permission rejection closes the invite');
    await click(0, 'start');
    await until(() => read('!fixture.node(1, "accept").hidden'), 'third incoming call');
    await read('fixture.disconnect()');
    assert.equal(await read('fixture.node(0, "panel").hidden && fixture.node(1, "panel").hidden'), true);
    assert.deepEqual(await read('fixture.commands'),
      ['invite','accept','offer','answer','end','invite','decline','invite']);
    const report = path.join(output, 'result.json');
    await fs.writeFile(report, JSON.stringify({passed:true, signaling:'local fixture', media,
      checked:['accept','default camera off','mute','bidirectional audio and video','camera release','hangup',
        'microphone denial','disconnect']}, null, 2));
    console.log(report);
  } finally {
    await browser?.close();
    httpServer.closeAllConnections();
    await new Promise(resolve => httpServer.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
