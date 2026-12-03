export function createLocalSpeech({ speech = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance } = {}) {
  let generation = 0;
  let playing = false;

  function stop() {
    generation++;
    const active = playing;
    playing = false;
    if (active) speech.cancel();
  }

  function start(sentences, { from = 0, rate = 1, onSentence, onAdvance, onFinish, onError } = {}) {
    stop();
    if (!speech || !Utterance) throw new Error('浏览器暂未提供系统听书能力。');
    const voices = speech.getVoices().filter(voice => voice.localService);
    const language = /[\u3400-\u9fff]/.test(sentences.slice(from, from + 4).join('')) ? 'zh' : 'en';
    const voice = voices.find(item => item.lang.toLowerCase().startsWith(language)) || voices[0];
    if (!voice) throw new Error('未找到本机语音。可继续阅读。');
    const token = generation;
    let index = from;
    playing = true;
    function next() {
      if (token !== generation) return;
      if (index >= sentences.length) {
        playing = false;
        onFinish?.();
        return;
      }
      const position = index++;
      const utterance = new Utterance(sentences[position]);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = Math.min(2, Math.max(.5, Number(rate) || 1));
      utterance.onend = () => {
        if (token !== generation) return;
        onAdvance?.(index);
        next();
      };
      utterance.onerror = () => {
        if (token !== generation) return;
        generation++;
        playing = false;
        onError?.('系统听书中断，可从当前进度继续。');
      };
      onSentence?.(position);
      if (token === generation) speech.speak(utterance);
    }
    next();
  }

  return { start, stop };
}
