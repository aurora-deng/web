"""Exercise the real resident desktop document, not a mock SPA. Synthetic HTTP only."""
import argparse,http.server,json,pathlib,subprocess,tempfile,threading,urllib.parse
ROOT=pathlib.Path(__file__).resolve().parents[2]
class Site(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        if self.path=='/':self.server.requests+=1
        data=b'<!doctype html><meta charset=utf-8><title>Synthetic persistent site</title><p class=nav-figure>synthetic signed-in</p>'
        self.send_response(200);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
class App(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        path=urllib.parse.urlsplit(self.path).path;self.server.counts[path]=self.server.counts.get(path,0)+1
        if path=='/result':
            self.server.result=urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query);(self.server.data/'fixture-finished').touch();data=b'ok'
        elif path=='/switched':self.server.switch_site_loads=self.server.site.requests;data=b'ok'
        elif path=='/start':data=b'<script>chrome.webview.postMessage({type:"nebula-workspace-activate",href:location.origin+"/career?tab=browser"})</script>'
        elif path=='/tools':data=b'<script>setTimeout(()=>chrome.webview.postMessage({type:"nebula-workspace-activate",href:location.origin+"/career"}),120)</script>'
        elif path=='/career':
            data=('''<!doctype html><meta charset=utf-8><input id=draft><main style="height:1800px">Synthetic workspace</main><script>
            let session='',cycles=0,waiting=false,stage='',normal=false;const nonce=crypto.randomUUID();draft.value=nonce;history.replaceState(null,'','?tab=saved#retained');scrollTo(0,300);
            const send=(action,requestId)=>chrome.webview.postMessage({type:'nebula-browser-command',action,requestId});
            const finish=error=>fetch('/result?cycles='+cycles+'&retained='+(draft.value===nonce&&location.hash==='#retained'&&scrollY===300)+'&normal='+normal+'&error='+encodeURIComponent(error||''));
            chrome.webview.addEventListener('message',async event=>{const d=event.data;
              if(d.type==='nebula-workspace-visible'&&session&&!waiting){waiting=true;send('login_status','check'+cycles);return;}
              if(d.type!=='nebula-browser-result')return;
              if(d.requestId==='opening'&&d.state==='ready'){session=d.browserSessionId;waiting=false;location.href='/tools';return;}
              if(d.requestId==='check'+cycles){if(!d.ok||d.browserSessionId!==session){finish('browser changed');return;}cycles++;waiting=false;if(cycles<3)location.href='/tools';else{stage='normal';waiting=true;await fetch('/switched');chrome.webview.postMessage({type:'nebula-browser-command',action:'navigate',requestId:'normalNavigation',url:location.origin+'/ordinary'});}return;}
              if(d.state==='ready'&&stage==='normal'){stage='normalReady';send('browser_info','ordinaryInfo');return;}
              if(d.requestId==='ordinaryInfo'){normal=d.value?.automation===false&&d.value?.canGoBack===true&&d.value?.url.endsWith('/ordinary');send('collect_jobs','ordinaryRead');return;}
              if(d.requestId==='ordinaryRead'){normal=normal&&!d.ok&&d.state==='navigation_blocked';stage='back';send('back','returnToBoss');return;}
              if(d.state==='ready'&&stage==='back'){stage='done';if(d.browserSessionId!==session)finish('navigation changed browser');else finish();}
            });chrome.webview.postMessage({type:'nebula-browser-command',action:'bounds',requestId:'sized',x:.1,y:.3,width:.7,height:.5});send('open','opening');
            </script>''').encode()
        else:data=b'<!doctype html><p>Synthetic other page</p>'
        self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--binary',type=pathlib.Path,required=True);args=parser.parse_args()
    parent=ROOT/'build-client/function381-browser';parent.mkdir(parents=True,exist_ok=True);run=pathlib.Path(tempfile.mkdtemp(prefix='career-native-',dir=parent));data=run/'data';data.mkdir()
    site=http.server.ThreadingHTTPServer(('127.0.0.1',0),Site);site.requests=0
    app=http.server.ThreadingHTTPServer(('127.0.0.1',0),App);app.counts={};app.data=data;app.result={};app.site=site;app.switch_site_loads=0
    servers=[site,app];threads=[threading.Thread(target=s.serve_forever,daemon=True) for s in servers]
    for t in threads:t.start()
    try:
        command=[str(args.binary.resolve()),f'http://127.0.0.1:{app.server_port}/start',f'http://127.0.0.1:{site.server_port}',str(ROOT/'frontend/phase11/jobs/BossAdapter.js'),str(data),str(run/'native.json')]
        process=subprocess.run(command,capture_output=True,timeout=40,creationflags=subprocess.CREATE_NO_WINDOW);native=json.loads((run/'native.json').read_text('utf-8'))
        passed=process.returncode==0 and native['passed'] and app.result.get('cycles')==['3'] and app.result.get('retained')==['true'] and app.result.get('normal')==['true'] and not app.result.get('error') and app.counts.get('/career')==1 and app.switch_site_loads==1
        report={'passed':passed,'native':native,'careerLoads':app.counts.get('/career',0),'siteLoadsDuringSwitching':app.switch_site_loads,'siteLoadsIncludingExplicitBack':site.requests,'ordinaryBrowsingIsolated':app.result.get('normal')==['true'],'cycles':app.result.get('cycles',[]),'retained':app.result.get('retained',[]),'error':app.result.get('error',[]),'artifact':str(run),'externalNetwork':False}
        (run/'report.json').write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps(report));return 0 if passed else 1
    finally:
        for s in servers:s.shutdown();s.server_close()
        for t in threads:t.join(timeout=3)
if __name__=='__main__':raise SystemExit(main())
