import { LocalAssistantApi } from '../LocalAssistantApi/LocalAssistantApi.js?v=43914d5e2e64ea2c';
import { PcmRecorder } from './PcmRecorder.js?v=43914d5e2e64ea2c';
let recordingOwner;
let previousRecordingLock=Promise.resolve();

/** Click to record; square converts into an editable draft; X always discards.
 * No cloud recognition fallback and no implicit language-pack installation.
 */
export class VoiceInput {
  constructor({ button, input, host = input.parentElement, status, context = () => true, api = new LocalAssistantApi() }) {
    Object.assign(this, { button, input, host, status, context, api });
    this.life = new AbortController(); this.epoch = 0;
    if (!document.getElementById('nebula-voice-input-style')) {
      const style = document.createElement('link'); style.id = 'nebula-voice-input-style'; style.rel = 'stylesheet';
      style.href = '/phase11/shared/VoiceInput/VoiceInput.css?v=43914d5e2e64ea2c'; document.head.append(style);
    }
    this.bar = document.createElement('div'); this.bar.className = 'voice-input-bar'; this.bar.hidden = true;
    this.bar.innerHTML = '<button type="button" data-voice-cancel aria-label="取消录音">×</button><div class="voice-input-wave" aria-hidden="true"></div><span class="voice-input-time" role="status">准备录音…</span><button type="button" data-voice-finish aria-label="停止录音并转文字"><span aria-hidden="true">■</span></button>';
    const wave = this.bar.querySelector('.voice-input-wave');
    for (let i = 0; i < 36; ++i) wave.append(document.createElement('i'));
    host.append(this.bar);
    this.bar.querySelector('[data-voice-cancel]').onclick = () => this.cancel();
    this.bar.querySelector('[data-voice-finish]').onclick = () => this.finish();
    button.addEventListener('click', () => this.start(), { signal: this.life.signal });
    host.addEventListener('keydown', event => { if (!this.bar.hidden && event.key === 'Escape') { event.preventDefault(); this.cancel(); } }, { signal: this.life.signal });
    globalThis.addEventListener('pagehide', () => this.cancel(), { signal: this.life.signal });
    // Account/conversation changes and a hidden inline panel revoke microphone ownership.
    this.observer = new MutationObserver(() => { if (this.active && (!this.valid() || host.closest('[hidden],.hidden'))) this.cancel(); });
    this.observer.observe(document.documentElement, { attributes: true, childList: true, subtree: true, attributeFilter: ['hidden', 'class'] });
  }
  valid() { return !this.disposed && this.owner === this.context() && this.host.isConnected; }
  show(state, text) { this.bar.dataset.state = state; this.bar.querySelector('.voice-input-time').textContent = text; }
  say(text) { if (this.status) this.status.textContent = text; }
  async start() {
    if (this.active || this.disposed || !this.context()) return;
    if(recordingOwner&&recordingOwner!==this){this.say('请先结束另一个输入框的录音。');return;}
    recordingOwner=this;
    const epoch = ++this.epoch; this.owner = this.context(); this.active = true; this.stopping = false;
    this.base = this.input.value; this.controller = new AbortController();
    this.bar.hidden = false; this.button.setAttribute('aria-pressed', 'true'); this.show('starting', '准备录音…');
    this.bar.querySelector('[data-voice-finish]').disabled = true;
    this.wasReadOnly = this.input.readOnly; this.input.readOnly = true;
    try {
      if(navigator.locks){
        // A cancelled lock is released asynchronously by the browser. Wait for
        // our previous lease before allowing an immediate stop-and-record again.
        await previousRecordingLock;if(epoch!==this.epoch)return;
        const acquired=await new Promise(resolve=>{
          const pending=navigator.locks.request('nebula-voice-input',{ifAvailable:true},lock=>{
            if(!lock||epoch!==this.epoch){resolve(false);return;}
            return new Promise(release=>{this.releaseRecordingLock=release;resolve(true);});
          });
          previousRecordingLock=pending.catch(()=>resolve(false));
        });
        if(epoch!==this.epoch)return;
        if(!acquired)throw new Error('另一个学习或聊天输入框正在录音，请先结束它的录音。');
      }
      if (!isSecureContext) throw new Error('录音需要受信任的 HTTPS 或本机入口。');
      const capability = await this.api.start().catch(() => ({ available: false }));
      if (epoch !== this.epoch) return;
      if(!this.valid()){this.cancel(false);return;}
      if (capability.available) {
        const speech = await this.api.request('/speech/input/capabilities', { signal: this.controller.signal }).catch(error=>{if(error.status===404)return {available:false};throw error;});
        if(speech.available){
          this.mode = 'native'; this.recorder = new PcmRecorder();
          await this.recorder.start(level => { this.bar.style.setProperty('--voice-level', String(Math.min(1, level * 8))); });
        }
      }
      if(this.mode!=='native') {
        const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
        if (!Recognition || !('processLocally' in Recognition.prototype) || typeof Recognition.available !== 'function' ||
            await Recognition.available({ langs: ['zh-CN'], processLocally: true }) !== 'available')
          throw new Error('此浏览器没有已安装的本机中文转写能力。请使用桌面端或系统语音输入；不会自动改用联网识别。');
        if (epoch !== this.epoch) return;
        if(!this.valid()){this.cancel(false);return;}
        this.mode = 'browser'; this.recognition = new Recognition();
        Object.assign(this.recognition, { lang: 'zh-CN', processLocally: true, continuous: true, interimResults: true });
        this.transcript = '';
        this.recognition.onresult = event => { this.transcript = Array.from(event.results, result => result[0]?.transcript || '').join(''); };
        this.recognition.onerror = () => { if (epoch === this.epoch) { this.say('本机识别失败，请检查麦克风和中文语言支持。'); this.cancel(false); } };
        this.recognition.onend = () => { if (epoch !== this.epoch) return; this.commit(this.transcript, epoch); };
        this.recognition.start();
      }
      if (epoch !== this.epoch || !this.valid()) { this.recorder?.close();if(epoch===this.epoch)this.cancel(false);return; }
      this.started = Date.now(); this.show('recording', '00:00');
      this.bar.querySelector('[data-voice-finish]').disabled = false;
      this.say('正在录音：点方框转文字，点 × 放弃。录音仅在本机处理。');
      document.dispatchEvent(new CustomEvent('nebula:recording', { detail: true }));
      this.timer = setInterval(() => { if (!this.valid()) return this.cancel(); const seconds = Math.floor((Date.now() - this.started) / 1000); this.show('recording', `00:${String(seconds).padStart(2, '0')}`); if (seconds >= 60) this.finish(); }, 250);
    } catch (error) { if (epoch === this.epoch) { this.say(error.name === 'NotAllowedError' ? '未获得麦克风权限，请允许后重试。' : error.message); this.cancel(false); } }
  }
  async finish() {
    if (!this.active || this.stopping) return;
    const epoch = this.epoch; this.stopping = true; clearInterval(this.timer);
    this.show('converting', '正在转文字…'); this.bar.querySelector('[data-voice-finish]').disabled = true;
    try {
      if (this.mode === 'browser') { this.recognition.stop(); this.browserTimeout = setTimeout(() => this.commit(this.transcript, epoch), 5000); return; }
      const wave = this.recorder.finish();
      const job = await this.api.request('/speech/input', { method: 'POST', body: wave, headers: { 'Content-Type': 'audio/wav' }, signal: this.controller.signal });
      this.job = job.id;
      if (epoch !== this.epoch || !this.valid()) { await this.api.request('/speech/input/' + job.id, { method: 'DELETE' }).catch(() => {}); return; }
      const deadline=Date.now()+40000;
      while(Date.now()<deadline) {
        const result = await this.api.request('/speech/input/' + job.id, { signal: this.controller.signal });
        if (epoch !== this.epoch || !this.valid()) return;
        if (result.state === 'completed') { this.commit(result.text, epoch); return; }
        if (result.state !== 'running') throw new Error(result.message || '录音转文字未完成，请重试。');
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      throw new Error('转写超时，已停止本次任务。');
    } catch (error) { if (epoch === this.epoch) { this.say(error.message); this.cancel(false); } }
  }
  commit(text, epoch) {
    if (epoch !== this.epoch || !this.valid()) return;
    const value = typeof text === 'string' ? text.trim() : '';
    const draft = this.base + (this.base && value ? '\n' : '') + value;
    const limit = this.input.maxLength > 0 ? this.input.maxLength : 8000;
    if (draft.length > limit) { this.say('转写后超过输入上限，原草稿已保留。请缩短后重新录音。'); this.cancel(false); return; }
    if (value) { this.input.value = draft; this.input.dispatchEvent(new Event('input', { bubbles: true })); }
    this.cancel(false); this.say(value ? '已转成文字，检查后再发送。' : '未识别到清晰语音，原草稿已保留。'); this.input.focus();
  }
  cancel(announce = true) {
    const wasActive=this.active;
    if(recordingOwner===this)recordingOwner=null;
    this.releaseRecordingLock?.();this.releaseRecordingLock=null;
    ++this.epoch; this.active = false; clearInterval(this.timer); clearTimeout(this.browserTimeout); this.controller?.abort();
    this.recorder?.close(); this.recorder = null;this.mode='';
    if (this.recognition) { this.recognition.onend = this.recognition.onerror = this.recognition.onresult = null; this.recognition.abort(); this.recognition = null; }
    if (this.job) { const job = this.job; this.job = ''; this.api.request('/speech/input/' + job, { method: 'DELETE' }).catch(() => {}); }
    this.bar.hidden = true; this.button.setAttribute('aria-pressed', 'false'); this.input.readOnly = this.wasReadOnly ?? false;
    if(wasActive)document.dispatchEvent(new CustomEvent('nebula:recording', { detail: false }));
    if (announce) this.say('录音已取消，原草稿保留。');
  }
  dispose() { this.disposed = true; this.cancel(false); this.life.abort(); this.observer.disconnect(); this.bar.remove(); }
}
