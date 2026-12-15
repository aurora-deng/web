"""Serve a synthetic BOSS-shaped page solely on loopback; exercise actual WebView2."""
import argparse,http.server,json,pathlib,shutil,subprocess,tempfile,threading,urllib.parse
ROOT=pathlib.Path(__file__).resolve().parents[2]
class Fixture(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        if self.path.startswith('/extension-diagnostic?value='):
            query=urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query);value=query.get('value',[''])[0]
            if value in ('no-chrome','no-runtime','no-storage','no-local','no-getter','none','storage-rejected','storage-threw'):self.server.diagnostic={'code':value,'detail':query.get('detail',[''])[0][:180]}
            self.send_response(200);self.send_header('Content-Length','2');self.end_headers();self.wfile.write(b'ok');return
        page=b'''<!doctype html><meta charset=utf-8><style>body{font:12px sans-serif;margin:8px}.job-card-wrapper{height:20px;overflow:hidden}.chat-header{max-height:45px;overflow:hidden}.chat-message{height:45px;overflow:auto}#chat-input{width:60%;height:35px}</style><div class=nav-figure>synthetic signed-in hint</div>
        <div style="opacity:0"><form class=login-form>hidden login</form></div>
        <div class=job-card-wrapper style="display:none"><a class=job-name href="https://www.zhipin.com/job_detail/hidden.html">hidden role</a></div>
        <div class=job-card-wrapper><a class=job-name href="https://www.zhipin.com/job_detail/fixture_1.html?private=omit">TITLE_PLACEHOLDER</a><span class=company-name style="visibility:hidden">excluded stale company</span><span class=company-name>Synthetic company</span><span class=salary>test only</span></div>
        <div class=job-card-wrapper><a class=job-name href="https://www.zhipin.com/job_detail/fixture_1.html">duplicate</a></div>
        <div class=job-card-wrapper><a class=job-name href="https://untrusted.invalid/job_detail/blocked.html">excluded</a></div>
        <div class=chat-header><a href="https://www.zhipin.com/job_detail/fixture_1.html">job</a><span class=position-name>duplicate</span><span class=company-name>Synthetic company</span><span class=name-text>Fixture recruiter</span></div>
        <ul class=user-list-content><li class=active data-id=fixture-person>Fixture recruiter</li></ul>
        <div class=chat-message><ul class=im-list></ul></div><textarea id=chat-input></textarea><button class=btn-send disabled>\xe5\x8f\x91\xe9\x80\x81</button><div id=fixture-effects data-sends=0></div>
        <script>document.getElementById('chat-input').oninput=()=>document.querySelector('.btn-send').disabled=!document.getElementById('chat-input').value;document.querySelector('.btn-send').onclick=()=>{const input=document.getElementById('chat-input'),li=document.createElement('li'),text=document.createElement('span');li.className='message-item item-my';text.className='text';text.textContent=input.value;li.append(text);document.querySelector('.im-list').append(li);input.value='';document.querySelector('.btn-send').disabled=true;document.getElementById('fixture-effects').dataset.sends++;};</script>
        <div class=panel-resume><ul class=resume-list><li class="list-item selected"><span class=resume-name>synthetic-reviewed.pdf</span></li></ul><button class=btn-confirm>\xe7\xa1\xae\xe8\xae\xa4\xe5\x8f\x91\xe9\x80\x81</button></div>
        <script>document.querySelector('.btn-confirm').onclick=()=>{const li=document.createElement('li'),card=document.createElement('span');li.className='message-item item-my';card.className='file-name';card.textContent='synthetic-reviewed.pdf';li.append(card);document.querySelector('.im-list').append(li);document.getElementById('fixture-effects').dataset.sends++;};</script>
        <script>globalThis.NebulaManagedRecruitment={nativeIdentify:()=>({extensionWorld:false,version:'3.24.0',mode:'preview-only'})};let reported=false;new MutationObserver(()=>{const el=document.getElementById('nebula-recruitment-state');if(!reported&&el?.dataset.ready==='false'){reported=true;fetch('/extension-diagnostic?value='+encodeURIComponent(el.dataset.diagnostic||'none')+'&detail='+encodeURIComponent(el.dataset.detail||''));}}).observe(document.documentElement,{subtree:true,attributes:true,childList:true});setTimeout(()=>{location.href='about:blank?blocked-by-native-policy';},500);</script>'''.replace(b'TITLE_PLACEHOLDER',b'&#x1F600;'*200).replace(b'CHAT_TITLE',b'&#x1F600;'*160)
        self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(page)));self.end_headers();self.wfile.write(page)
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--binary',type=pathlib.Path,required=True);parser.add_argument('--loader',type=pathlib.Path,required=True);parser.add_argument('--extension',type=pathlib.Path);parser.add_argument('--passive-extension',action='store_true');parser.add_argument('--drop-first-binding',action='store_true',help='Synthetic loss of the first extension handshake reply in each document');parser.add_argument('--data-parent',type=pathlib.Path,help='Explicit owned build-client test directory for Windows path-length diagnosis');args=parser.parse_args()
    folder=ROOT/'build-client/function381-browser';folder.mkdir(parents=True,exist_ok=True);run=pathlib.Path(tempfile.mkdtemp(prefix='native-',dir=folder))
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Fixture);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        data=run/'data'
        if args.data_parent:
            parent=args.data_parent.resolve()
            if parent.parent.name!='build-client':parser.error('Alternate test parent must be an explicit build-client subdirectory')
            parent.mkdir(parents=True,exist_ok=True);data=pathlib.Path(tempfile.mkdtemp(prefix='',dir=parent))
        command=[str(args.binary.resolve()),str(args.loader.resolve()),str(data),str(ROOT/'frontend/phase11/jobs/BossAdapter.js'),'http://127.0.0.1:'+str(server.server_port),str(run/'report.json')]
        if args.extension:
            packaged=args.extension.resolve();assert packaged.is_relative_to((ROOT/'build-client').resolve())
            extension=run/'extension';extension.mkdir()
            for name in ('manifest.json','bootstrap.js','legacy.js','native-channel.html','native-channel.js','catalog.js'):shutil.copyfile(packaged/name,extension/name)
            manifest=json.loads((extension/'manifest.json').read_text('utf-8'));matches=['http://127.0.0.1/*'];manifest['host_permissions']=matches;manifest['content_scripts'][0]['matches']=matches;manifest['web_accessible_resources'][0]['matches']=matches;(extension/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
            bootstrap=extension/'bootstrap.js'
            seed="""sessionStorage.setItem('cpp-helper-session','fixture-shared-tab');
            if(!GM_getValue('cpp-helper-v1',null))await GM_setValue('cpp-helper-v1',{version:1,jobs:[],profile:{scorePolicyVersion:3},runner:{mode:'search',queue:['historical-query'],index:0,owner:'fixture-shared-tab',page:null,heartbeat:1,token:'historical-token',day:new Date(Date.now()+8*3600000).toISOString().slice(0,10),batchKeys:[],coarseStats:{}}});
            await import(chrome.runtime.getURL('legacy.js'))"""
            bootstrap.write_text(bootstrap.read_text(encoding='utf-8').replace("await import(chrome.runtime.getURL('legacy.js'))",seed),encoding='utf-8')
            if args.drop_first_binding:
                text=bootstrap.read_text(encoding='utf-8');boundary="if(request.method!=='cancel')nativeBusy=true;"
                assert text.count(boundary)==1
                text=text.replace(boundary,"if(request.method==='bind'&&!globalThis.__fixtureDroppedBind){globalThis.__fixtureDroppedBind=true;return;}"+boundary)
                bootstrap.write_text(text,encoding='utf-8')
            # A separate synthetic key proves engine persistence without inspecting user storage.
            with (extension/'bootstrap.js').open('a',encoding='utf-8') as out:out.write("\n(async()=>{const key='native-fixture-witness',old=await chrome.storage.local.get(key),el=document.createElement('div');el.id='nebula-fixture-witness';el.dataset.reused=String(old[key]===true);document.body.append(el);await chrome.storage.local.set({[key]:true});el.dataset.written='true';})();\n")
            command.append(str(extension))
            if args.passive_extension:command.append('passive')
        result=subprocess.run(command,capture_output=True,timeout=45,creationflags=subprocess.CREATE_NO_WINDOW)
        report=json.loads((run/'report.json').read_text('utf-8'));print(json.dumps({'artifact':str(run),'exitCode':result.returncode,'fixtureDiagnostic':getattr(server,'diagnostic',None),**report}));return result.returncode
    finally:server.shutdown();server.server_close();thread.join(timeout=3)
if __name__=='__main__':raise SystemExit(main())
