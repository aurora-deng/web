import {mountRelaySettings} from './RelaySettings.js?v=1de3743b18d828ed';
import { mountCallConsent } from './CallConsentControls.js?v=1de3743b18d828ed';

const failureLabels = {
  busy: '通话双方至少有一方正忙。',
  closed: '这通电话已结束。',
  forbidden: '当前会话或账号无权继续通话。',
  offline: '对方当前无法接收通话。',
  'call-consent-own': '请先在通话设置中开启此类型。',
  'call-consent-peer': '对方尚未为这段会话开启此类型。',
  'call-consent-revoked': '通话权限已关闭。',
  'call-media': '媒体类型与双方同意的通话类型不符。',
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
  const startVideo = $('#chat-call-start-video'), settings = $('#chat-call-settings');
  const title = $('#chat-call-title'), accept = $('#chat-call-accept'), hangup = $('#chat-call-hangup');
  const mute = $('#chat-call-mute'), camera = $('#chat-call-camera'), play = $('#chat-call-play');
  const remote = $('#chat-call-remote'), local = $('#chat-call-local');
  const devices = $('#chat-call-devices'), microphones = $('#chat-call-microphone-device');
  const cameras = $('#chat-call-camera-device'), cameraLabel = $('#chat-call-camera-device-label');
  let call;
  const relay=mountRelaySettings($,()=>state.me?.id);
  const permissions = mountCallConsent(context, refresh, ({conversationId, own}) => {
    if (call && String(call.conversationId) === String(conversationId) && !own[call.kind]) {
      end('已关闭本次通话权限，通话已结束。');
    }
  });

  function refresh() {
    const conversation = state.conversation;
    permissions.select(conversation);
    settings.hidden = start.hidden = startVideo.hidden = conversation?.kind !== 'direct' || !!conversation.containsAi;
    for (const [kind, button] of [['audio', start], ['video', startVideo]]) {
      button.disabled = !supported || !!call || state.socket?.readyState !== WebSocket.OPEN;
      const allowed = permissions.available(kind);
      button.setAttribute('aria-disabled', String(button.disabled || !allowed));
      button.title = supported ? (allowed ? '' : permissions.reason(kind)) : '通话需要受信任的 HTTPS 和支持 WebRTC 的浏览器';
    }
    const connected = call?.connection?.connectionState === 'connected';
    mute.hidden = !connected;
    camera.hidden = !connected || call.kind !== 'video';
    if (devices) {
      devices.hidden = !connected || !navigator.mediaDevices?.enumerateDevices;
      cameraLabel.hidden = call?.kind !== 'video';
    }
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
    if (devices) devices.open = false;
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
      watchMicrophone(item,item.mic);
      return true;
    } catch (error) {
      if (call === item) end(mediaFailure(error, '麦克风'));
      return false;
    }
  }

  function watchMicrophone(item, track) {
    track.addEventListener('ended', () => {
      if (call === item && item.mic === track) end('麦克风已断开，通话已结束。');
    });
  }

  function watchCamera(item, track) {
    track.addEventListener('ended', () => {
      if (call !== item || item.video !== track) return;
      item.video = undefined;
      local.srcObject = null;
      local.hidden = true;
      refresh();
    });
  }

  if (devices) devices.addEventListener('toggle', async () => {
    const item = call;
    if (!devices.open || item?.phase !== 'connected') return;
    try {
      const inventory = await navigator.mediaDevices.enumerateDevices();
      if (call !== item || !devices.open) return;
      for (const [select,kind,selected] of [[microphones,'audioinput',item.mic?.getSettings().deviceId],
          [cameras,'videoinput',item.cameraDevice || item.video?.getSettings().deviceId]]) {
        const entries=inventory.filter(entry=>entry.kind===kind && entry.deviceId && entry.deviceId!=='default');
        select.replaceChildren(new Option('系统默认',''),...entries.map((entry,index) =>
          new Option(entry.label || (kind==='audioinput'?'麦克风 ':'摄像头 ') + (index + 1),entry.deviceId)));
        select.value=entries.some(entry=>entry.deviceId===selected)?selected:'';
        select.disabled=!entries.length;
      }
    } catch { status.textContent='暂时无法读取本次通话设备。'; }
  });

  async function switchDevice(select, kind, event) {
    const item=call;
    if (item?.phase!=='connected' || item.cameraPending || item.devicePending) return;
    const value=event.currentTarget.value;
    const video=kind==='video';
    const oldTrack=video?item.video:item.mic;
    const sender=video?item.videoSender:item.micSender;
    const previous=video?(item.cameraDevice || oldTrack?.getSettings().deviceId || ''):oldTrack?.getSettings().deviceId || '';
    if (video && !oldTrack) { item.cameraDevice=value; return; }
    if (!sender || !oldTrack) return;
    item.devicePending=select.disabled=true;
    camera.disabled=true;
    let track;
    try {
      const constraints=value?{deviceId:{exact:value}}:true;
      const source=await navigator.mediaDevices.getUserMedia({video:video?constraints:false,audio:video?false:constraints});
      track=video?source.getVideoTracks()[0]:source.getAudioTracks()[0];
      if (!track) throw new Error('device missing');
      if (call!==item) { track.stop(); return; }
      track.enabled=oldTrack.enabled;
      await sender.replaceTrack(track);
      if (call!==item) { track.stop(); return; }
      if (video) {
        item.video=track;
        item.cameraDevice=value;
        local.srcObject=source;
        watchCamera(item,track);
      } else {
        item.mic=track;
        watchMicrophone(item,track);
      }
      oldTrack.stop();
      status.textContent='通话中 · 已切换' + (video?'摄像头':'麦克风');
    } catch (error) {
      track?.stop();
      if (call===item) {
        select.value=previous;
        status.textContent=mediaFailure(error,video?'摄像头':'麦克风');
      }
    } finally {
      item.devicePending=false;
      select.disabled=false;
      camera.disabled=false;
      if (call===item) refresh();
    }
  }

  microphones?.addEventListener('change', event=>switchDevice(microphones,'audio',event));
  cameras?.addEventListener('change', event=>switchDevice(cameras,'video',event));

  function playRemote(item) {
    remote.play().then(() => { if (call === item) play.hidden = true; })
      .catch(() => { if (call === item) play.hidden = false; });
  }

  function createPeer(item) {
    const peer = item.connection = new RTCPeerConnection(relay.configuration());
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
        item.micSender = peer.addTransceiver(item.mic, {direction:'sendrecv'}).sender;
        if (item.kind === 'video')
          item.videoSender = peer.addTransceiver('video', {direction:'sendrecv'}).sender;
        await sendDescription(item, await peer.createOffer());
      } else if (event.status === 'offer' && item.phase === 'connecting' && !item.connection && item.mic) {
        const peer = createPeer(item);
        await peer.setRemoteDescription({type:'offer', sdp:event.content});
        for (const media of peer.getTransceivers()) {
          media.direction = 'sendrecv';
          if (media.receiver.track.kind === 'audio') {
            item.micSender=media.sender;
            await media.sender.replaceTrack(item.mic);
          }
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

  async function startCall(kind, control) {
    const id = state.conversation?.id;
    const account = state.me?.id;
    if (!supported || call || !id || control.disabled || control.hidden) return;
    if (!permissions.available(kind)) await permissions.load();
    if (call || state.me?.id !== account || state.conversation?.id !== id || control.disabled) return;
    if (!permissions.available(kind)) {
      actions.toast(permissions.reason(kind));
      permissions.open();
      return;
    }
    const item = {id:crypto.randomUUID(), conversationId:id, kind, outgoing:true, cancellation:new AbortController()};
    show(item, 'outgoing', '等待对方接听…');
    if (!send(item, 'invite', kind)) end('实时连接未就绪，请稍后再试。', false);
  }

  start.addEventListener('click', () => startCall('audio', start));
  startVideo.addEventListener('click', () => startCall('video', startVideo));
  settings.addEventListener('click', () => permissions.open());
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
    if (!item?.videoSender || item.cameraPending || item.devicePending) return;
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
      const source = await navigator.mediaDevices.getUserMedia({video:item.cameraDevice?{deviceId:{exact:item.cameraDevice}}:true, audio:false});
      track = source.getVideoTracks()[0];
      if (!track) throw new Error('missing camera');
      if (call !== item) { track.stop(); return; }
      item.video = track;
      await item.videoSender.replaceTrack(track);
      if (call !== item) return;
      local.srcObject = source;
      local.hidden = false;
      status.textContent = '通话中';
      watchCamera(item,track);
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
    close: () => { end(); relay.clear(); },
    receive(event) {
      if (!supported || !state.me) return;
      if (event.status === 'invite' && event.type === 'chat.call.event' && !call) {
        if (event.content !== 'audio' && event.content !== 'video') return;
        show({id:event.id, conversationId:event.conversationId, kind:event.content, cancellation:new AbortController()},
          'incoming', event.content === 'audio' ? '对方发起了语音通话' : '对方发起了视频通话');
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
        if (event.status?.startsWith('call-consent-')) void permissions.load();
      } else if (event.status === 'end' || event.status === 'expired') {
        end(event.status === 'expired' ? '通话等待超时。' : '对方已结束通话。', false);
      } else {
        void negotiate(item, event);
      }
    },
  };
}
