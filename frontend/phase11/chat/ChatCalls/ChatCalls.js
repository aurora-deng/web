const failureLabels = {
  busy: '通话双方至少有一方正忙。',
  closed: '这通电话已结束。',
  forbidden: '当前会话或账号无权继续通话。',
  offline: '对方当前无法接收通话。',
};

function mediaFailure(error, device) {
  if (error?.name === 'NotAllowedError') return `未授权使用${device}。`;
  if (error?.name === 'NotFoundError') return `未找到可用的${device}。`;
  return `无法使用${device}，请检查设备是否被占用。`;
}

function waitForCandidates(peer, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      peer.removeEventListener('icegatheringstatechange', onChange);
    };
    const onAbort = () => { cleanup(); reject(signal.reason); };
    const onChange = () => {
      if (peer.iceGatheringState === 'complete') { cleanup(); resolve(); }
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error('ICE timeout')); }, 10000);
    peer.addEventListener('icegatheringstatechange', onChange);
    signal.addEventListener('abort', onAbort, {once:true});
  });
}

export function mountChatCalls(context) {
  const { $, state, actions } = context;
  const supported = globalThis.isSecureContext && typeof RTCPeerConnection === 'function'
    && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof crypto.randomUUID === 'function';
  const tab = supported ? crypto.randomUUID() : '';
  const start = $('#chat-call-start'), panel = $('#chat-call-panel'), status = $('#chat-call-status');
  const title = $('#chat-call-title'), accept = $('#chat-call-accept'), hangup = $('#chat-call-hangup');
  const mute = $('#chat-call-mute'), camera = $('#chat-call-camera'), play = $('#chat-call-play');
  const remote = $('#chat-call-remote'), local = $('#chat-call-local');
  let call;

  function refresh() {
    const conversation = state.conversation;
    start.hidden = conversation?.kind !== 'direct' || !!conversation.containsAi;
    start.disabled = !supported || !!call || state.socket?.readyState !== WebSocket.OPEN;
    start.title = supported ? '' : '通话需要受信任的 HTTPS 和支持 WebRTC 的浏览器';
    const connected = call?.connection?.connectionState === 'connected';
    mute.hidden = camera.hidden = !connected;
    accept.hidden = call?.phase !== 'incoming';
    hangup.hidden = !call;
    hangup.textContent = ['incoming', 'permission'].includes(call?.phase) ? '拒绝' : '挂断';
    mute.setAttribute('aria-pressed', String(!!call?.mic && !call.mic.enabled));
    camera.setAttribute('aria-pressed', String(!!call?.video));
    mute.textContent = call?.mic?.enabled ? '静音' : '取消静音';
    camera.textContent = call?.video ? '关闭摄像头' : '打开摄像头';
  }

  function send(item, action, content = '') {
    return actions.sendSocket({v:1, type:'chat.call', id:tab, replyTo:item.id,
      conversationId:item.conversationId, status:action, content});
  }

  function end(text, notify = true) {
    const item = call;
    if (!item) return;
    call = undefined;
    if (notify) send(item, ['incoming','permission'].includes(item.phase) ? 'decline' : 'end');
    item.cancellation.abort();
    clearTimeout(item.timer);
    clearTimeout(item.interruption);
    clearInterval(item.heartbeat);
    item.connection?.close();
    item.mic?.stop();
    item.video?.stop();
    local.srcObject = remote.srcObject = null;
    local.hidden = remote.hidden = play.hidden = true;
    panel.hidden = true;
    if (text) actions.toast(text);
    refresh();
  }

  function show(item, phase, label) {
    call = item;
    item.phase = phase;
    panel.hidden = false;
    title.textContent = state.conversations.find(entry => String(entry.id) === String(item.conversationId))?.title
      || (item.outgoing ? '单聊通话' : '收到单聊来电');
    status.textContent = label;
    item.timer = setTimeout(() => end('通话等待超时。'), 45000);
    refresh();
  }

  function beginNegotiation(item) {
    item.phase = 'connecting';
    status.textContent = '正在连接音视频…';
    clearTimeout(item.timer);
    item.timer = setTimeout(() => end('通话连接超时，请重试。'), 30000);
    item.heartbeat = setInterval(() => {
      if (!send(item, 'keepalive')) end('实时连接中断，通话已结束。', false);
    }, 25000);
    refresh();
  }

  async function microphone(item) {
    try {
      const source = await navigator.mediaDevices.getUserMedia({audio:true, video:false});
      if (call !== item) { source.getTracks().forEach(track => track.stop()); return false; }
      item.mic = source.getAudioTracks()[0];
      if (!item.mic) throw new Error('missing microphone');
      item.mic.addEventListener('ended', () => {
        if (call === item) end('麦克风已断开，通话已结束。');
      });
      return true;
    } catch (error) {
      if (call === item) end(mediaFailure(error, '麦克风'));
      return false;
    }
  }

  function playRemote(item) {
    remote.play().then(() => { if (call === item) play.hidden = true; })
      .catch(() => { if (call === item) play.hidden = false; });
  }

  function createPeer(item) {
    const peer = item.connection = new RTCPeerConnection({iceServers:[]});
    const stream = new MediaStream();
    remote.srcObject = stream;
    peer.ontrack = ({track}) => {
      if (call !== item) return;
      stream.addTrack(track);
      if (track.kind === 'video') {
        const visibility = () => { if (call === item) remote.hidden = track.muted; };
        track.addEventListener('mute', visibility);
        track.addEventListener('unmute', visibility);
        visibility();
      }
      playRemote(item);
    };
    peer.onconnectionstatechange = () => {
      if (call !== item) return;
      clearTimeout(item.interruption);
      switch (peer.connectionState) {
        case 'connected':
          clearTimeout(item.timer);
          item.phase = 'connected';
          status.textContent = '通话中';
          break;
        case 'disconnected':
          status.textContent = '音视频连接暂时中断…';
          item.interruption = setTimeout(() => end('音视频已断开，请重新呼叫。'), 8000);
          break;
        case 'failed':
          end('无法建立音视频连接。请检查两台设备之间的网络。');
          return;
      }
      refresh();
    };
    return peer;
  }

  async function sendDescription(item, description) {
    const peer = item.connection;
    await peer.setLocalDescription(description);
    await waitForCandidates(peer, item.cancellation.signal);
    if (call === item && !send(item, description.type, peer.localDescription.sdp)) {
      end('实时连接中断，通话已结束。', false);
    }
  }

  async function negotiate(item, event) {
    try {
      if (event.status === 'accept' && item.phase === 'outgoing') {
        beginNegotiation(item);
        if (!await microphone(item)) return;
        const peer = createPeer(item);
        peer.addTransceiver(item.mic, {direction:'sendrecv'});
        item.videoSender = peer.addTransceiver('video', {direction:'sendrecv'}).sender;
        await sendDescription(item, await peer.createOffer());
      } else if (event.status === 'offer' && item.phase === 'connecting' && !item.connection && item.mic) {
        const peer = createPeer(item);
        await peer.setRemoteDescription({type:'offer', sdp:event.content});
        for (const media of peer.getTransceivers()) {
          media.direction = 'sendrecv';
          if (media.receiver.track.kind === 'audio') await media.sender.replaceTrack(item.mic);
          if (media.receiver.track.kind === 'video') item.videoSender = media.sender;
        }
        await sendDescription(item, await peer.createAnswer());
      } else if (event.status === 'answer' && item.phase === 'connecting' && item.connection) {
        await item.connection.setRemoteDescription({type:'answer', sdp:event.content});
      }
    } catch {
      if (call === item) end('音视频协商失败，请重新呼叫。');
    }
  }

  start.addEventListener('click', () => {
    const id = state.conversation?.id;
    if (!supported || call || !id || start.disabled || start.hidden) return;
    const item = {id:crypto.randomUUID(), conversationId:id, outgoing:true, cancellation:new AbortController()};
    show(item, 'outgoing', '等待对方接听…');
    if (!send(item, 'invite')) end('实时连接未就绪，请稍后再试。', false);
  });
  accept.addEventListener('click', async () => {
    const item = call;
    if (item?.phase !== 'incoming') return;
    item.phase = 'permission';
    status.textContent = '等待麦克风授权…';
    refresh();
    if (!await microphone(item)) return;
    beginNegotiation(item);
    if (!send(item, 'accept')) end('实时连接未就绪，请稍后再试。', false);
  });
  hangup.addEventListener('click', () => end('通话已结束。'));
  mute.addEventListener('click', () => {
    if (!call?.mic) return;
    call.mic.enabled = !call.mic.enabled;
    refresh();
  });
  play.addEventListener('click', () => { if (call) playRemote(call); });
  camera.addEventListener('click', async () => {
    const item = call;
    if (!item?.videoSender || item.cameraPending) return;
    item.cameraPending = camera.disabled = true;
    let track;
    try {
      if (item.video) {
        item.video.stop();
        item.video = undefined;
        local.srcObject = null;
        local.hidden = true;
        await item.videoSender.replaceTrack(null);
        return;
      }
      const source = await navigator.mediaDevices.getUserMedia({video:true, audio:false});
      track = source.getVideoTracks()[0];
      if (!track) throw new Error('missing camera');
      if (call !== item) { track.stop(); return; }
      item.video = track;
      await item.videoSender.replaceTrack(track);
      if (call !== item) return;
      local.srcObject = source;
      local.hidden = false;
      status.textContent = '通话中';
      track.addEventListener('ended', () => {
        if (call !== item || item.video !== track) return;
        item.video = undefined;
        local.srcObject = null;
        local.hidden = true;
        refresh();
      });
    } catch (error) {
      track?.stop();
      if (item.video === track) item.video = undefined;
      if (call === item) status.textContent = mediaFailure(error, '摄像头');
    } finally {
      item.cameraPending = false;
      if (call === item) { camera.disabled = false; refresh(); }
    }
  });

  refresh();
  return {
    refresh,
    disconnect: () => { end('实时连接中断，通话已结束。', false); refresh(); },
    close: () => end(),
    receive(event) {
      if (!supported || !state.me) return;
      if (event.status === 'invite' && event.type === 'chat.call.event' && !call) {
        show({id:event.id, conversationId:event.conversationId, cancellation:new AbortController()},
          'incoming', '对方发起了语音通话');
        return;
      }
      const item = call;
      if (!item || event.id !== item.id || String(event.conversationId) !== String(item.conversationId)) return;
      if (event.status === 'accepted-here') {
        if (event.replyTo !== tab) end('已在另一窗口接听。', false);
        return;
      }
      if (event.replyTo && event.replyTo !== tab) return;
      if (event.type === 'chat.call.error') {
        end(failureLabels[event.status] || '通话请求未完成，请重试。', false);
      } else if (event.status === 'end' || event.status === 'expired') {
        end(event.status === 'expired' ? '通话等待超时。' : '对方已结束通话。', false);
      } else {
        void negotiate(item, event);
      }
    },
  };
}
