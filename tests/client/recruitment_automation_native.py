"""Installed extension/native command roundtrip on loopback; all writes are synthetic."""
import argparse,http.server,json,pathlib,shutil,subprocess,tempfile,threading
ROOT=pathlib.Path(__file__).resolve().parents[2]
class Site(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        if self.path=='/':self.server.documents+=1
        data=b'<!doctype html><meta charset=utf-8><div class=nav-figure>synthetic signed in</div><div id=fixture-effects data-sends=0></div>'
        self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
def main():
    p=argparse.ArgumentParser();p.add_argument('--binary',type=pathlib.Path,required=True);p.add_argument('--loader',type=pathlib.Path,required=True);p.add_argument('--extension',type=pathlib.Path,required=True);args=p.parse_args()
    parent=ROOT/'build-client/function381-browser';parent.mkdir(parents=True,exist_ok=True);run=pathlib.Path(tempfile.mkdtemp(prefix='automation-',dir=parent));ext=run/'extension';shutil.copytree(args.extension,ext)
    manifest=json.loads((ext/'manifest.json').read_text('utf-8'));matches=['http://127.0.0.1/*'];manifest['host_permissions']=matches;manifest['content_scripts'][0]['matches']=matches;manifest['web_accessible_resources'][0]['matches']=matches;(ext/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
    with (ext/'bootstrap.js').open('a',encoding='utf-8') as out:out.write("""
    (()=>{let installed=false,effects=0;const timer=setInterval(()=>{
      const m=globalThis.NebulaManagedRecruitment,el=document.getElementById('fixture-effects');if(!m||!el||document.getElementById('nebula-recruitment-state')?.dataset.ready!=='true')return;
      if(!installed){installed=true;
        m.hooks.runAutomation=async mode=>{if(!m.consumeAutomationPermit(mode))throw Error('missing fixture permit');
          for(const action of ['legacy_automation','contact','account_setting','site_confirmation','send_resume','send_message'])m.beforeAction(action);
          effects={start:1,filtered:2,watch:3}[mode];el.dataset.sends=String(effects);};
        m.hooks.runPreview=async mode=>{if(mode!=='pause'||!m.consumePreviewPermit(mode))throw Error('unexpected fixture preview');await m.revokeAutomation();effects=0;el.dataset.sends='0';};
      }
      el.dataset.sends=String(m.automationAllowed()?effects:0);
    },20);window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});})();
    """)
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Site);server.documents=0;t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
    try:
        result=subprocess.run([str(args.binary.resolve()),str(args.loader.resolve()),str(run/'data'),'http://127.0.0.1:'+str(server.server_port),str(ext),str(run/'report.json')],capture_output=True,timeout=50,creationflags=subprocess.CREATE_NO_WINDOW)
        report=json.loads((run/'report.json').read_text('utf-8'));passed=result.returncode==0 and report['passed'] and server.documents==1
        print(json.dumps({'passed':passed,'documentLoads':server.documents,'checks':report['checks'],'error':report['error'],'artifact':str(run),'realSends':0,'externalNetwork':False}));return 0 if passed else 1
    finally:server.shutdown();server.server_close();t.join(timeout=3)
if __name__=='__main__':raise SystemExit(main())
