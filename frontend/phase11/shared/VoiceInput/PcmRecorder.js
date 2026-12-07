/** Mono PCM, kept in memory only. There is no upload or speech service here. */
export function pcmWave(chunks, sampleRate, maxSeconds = 60) {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw new Error('录音采样率无效。');
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (!length || length > sampleRate * (maxSeconds + .5)) throw new Error('录音为空或超过时长限制。');
  const input = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) { input.set(chunk, offset); offset += chunk.length; }
  const rate = 16000, frames = Math.floor(length * rate / sampleRate);
  const buffer = new ArrayBuffer(44 + frames * 2), view = new DataView(buffer);
  const word = (at, text) => [...text].forEach((character, i) => view.setUint8(at + i, character.charCodeAt(0)));
  word(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); word(8, 'WAVE'); word(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  word(36, 'data'); view.setUint32(40, frames * 2, true);
  // Average over source samples rather than dropping samples during downsampling.
  for (let i = 0; i < frames; ++i) {
    const start = Math.floor(i * sampleRate / rate), end = Math.max(start + 1, Math.floor((i + 1) * sampleRate / rate));
    let value = 0;
    for (let j = start; j < Math.min(end, length); ++j) value += input[j];
    value = Math.max(-1, Math.min(1, value / (Math.min(end, length) - start)));
    view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export class PcmRecorder {
  async start(onLevel) {
    this.cancelled = false; this.chunks = []; this.samples = 0;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    if (this.cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
    this.stream = stream;
    try {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      this.audio = new Audio();
      await this.audio.resume();
      if (this.cancelled) { this.close(); return; }
      this.source = this.audio.createMediaStreamSource(stream);
      this.processor = this.audio.createScriptProcessor(4096, 1, 1);
      this.silent = this.audio.createGain(); this.silent.gain.value = 0;
      this.processor.onaudioprocess = event => {
        if (this.cancelled) return;
        const samples = event.inputBuffer.getChannelData(0);
        if (this.samples + samples.length > this.audio.sampleRate * 60) return;
        this.chunks.push(new Float32Array(samples)); this.samples += samples.length;
        onLevel?.(Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length));
      };
      this.source.connect(this.processor); this.processor.connect(this.silent); this.silent.connect(this.audio.destination);
    } catch (error) { this.close(); throw error; }
  }
  finish() {
    const rate = this.audio?.sampleRate, chunks = this.chunks || [];
    this.chunks = []; this.close();
    return pcmWave(chunks, rate);
  }
  close() {
    this.cancelled = true;
    if (this.processor) this.processor.onaudioprocess = null;
    for (const node of [this.source, this.processor, this.silent]) node?.disconnect();
    this.stream?.getTracks().forEach(track => track.stop()); this.stream = null;
    this.audio?.close().catch(() => {});
    this.chunks = [];
  }
}
