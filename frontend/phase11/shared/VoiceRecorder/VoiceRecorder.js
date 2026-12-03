/** Capture begins only after the user presses the microphone control. */
export class VoiceRecorder {
  constructor(button,status,completed,{context=()=>true,hint='录音已准备好。'}={}) {
    Object.assign(this,{button,status,completed,context,hint});
    this.label=button.textContent;
    button.onclick=()=>this.toggle();
    addEventListener('pagehide',()=>this.stop(),{once:true});
  }
  async toggle() {
    if(this.recorder?.state==='recording'){this.stop();return;}
    if(!isSecureContext || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder!=='function'){
      this.status.textContent='当前浏览器无法录音。请使用受信任的 HTTPS 和支持录音的浏览器。';return;
    }
    const owner=this.context();
    if(!owner)return;
    const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/webm'].find(type=>MediaRecorder.isTypeSupported(type));
    if(!mime){this.status.textContent='当前浏览器不支持 WebM 或 Ogg 录音。';return;}
    this.button.disabled=true;
    try {
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(owner!==this.context()){stream.getTracks().forEach(track=>track.stop());return;}
      this.stream=stream;
      const recorder=this.recorder=new MediaRecorder(stream,{mimeType:mime});
      const chunks=[];
      let size=0;
      recorder.ondataavailable=event=>{
        if(event.data.size && size<=10*1024*1024 && owner===this.context()){
          chunks.push(event.data);size+=event.data.size;
        }
        if(size>10*1024*1024 || owner!==this.context())this.stop();
      };
      recorder.onstop=()=>{
        clearTimeout(this.timer);
        stream.getTracks().forEach(track=>track.stop());
        this.button.textContent=this.label;
        document.dispatchEvent(new CustomEvent('nebula:recording',{detail:false}));
        if(owner!==this.context()){this.status.textContent='';return;}
        if(!size||size>10*1024*1024){this.status.textContent='录音为空或超过 10 MiB，请重新录制。';return;}
        const type=recorder.mimeType.split(';')[0];
        const extension=type==='audio/ogg'?'ogg':'webm';
        this.completed(new File(chunks,'recording-'+Date.now()+'.'+extension,{type}));
        this.status.textContent=this.hint;
      };
      recorder.start(500);
      this.timer=setTimeout(()=>this.stop(),60000);
      this.button.textContent='停止录音';
      this.status.textContent='正在录音，最长 60 秒。';
      document.dispatchEvent(new CustomEvent('nebula:recording',{detail:true}));
    } catch (error) {
      this.stream?.getTracks().forEach(track=>track.stop());
      this.status.textContent=error.name==='NotAllowedError'?'未获得麦克风权限。':'无法启动录音，请检查设备后重试。';
    } finally { this.button.disabled=false; }
  }
  stop() { if(this.recorder?.state==='recording') this.recorder.stop(); }
}
