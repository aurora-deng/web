"""Disposable WebView2 profiles prove environment isolation and no reload on return."""
import argparse,http.server,json,pathlib,shutil,subprocess,tempfile,threading
ROOT=pathlib.Path(__file__).resolve().parents[2]
class Site(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        if self.path=='/':self.server.documents+=1
        data=b'<!doctype html><meta charset=utf-8><div class=nav-figure>synthetic signed in</div><p>Synthetic persistent document</p>'
        self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
def main():
    p=argparse.ArgumentParser();p.add_argument('--binary',type=pathlib.Path,required=True);p.add_argument('--loader',type=pathlib.Path,required=True);p.add_argument('--extension',type=pathlib.Path,required=True);args=p.parse_args();parent=ROOT/'build-client/function381-browser';run=pathlib.Path(tempfile.mkdtemp(prefix='environments-',dir=parent));ext=run/'extension';shutil.copytree(args.extension,ext)
    manifest=json.loads((ext/'manifest.json').read_text('utf-8'));matches=['http://127.0.0.1/*'];manifest['host_permissions']=matches;manifest['content_scripts'][0]['matches']=matches;manifest['web_accessible_resources'][0]['matches']=matches;(ext/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
    with (ext/'bootstrap.js').open('a',encoding='utf-8') as f:f.write("\n(async()=>{const key='environment-synthetic-witness',old=await chrome.storage.local.get(key),el=document.createElement('div');el.id='nebula-fixture-witness';el.dataset.reused=String(old[key]===true);document.body.append(el);await chrome.storage.local.set({[key]:true});el.dataset.written='true';})();\n")
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Site);server.documents=0;t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
    try:
        result=subprocess.run([str(args.binary.resolve()),str(args.loader.resolve()),str(run/'data'),'http://127.0.0.1:'+str(server.server_port),str(ext),str(run/'report.json')],capture_output=True,timeout=60,creationflags=subprocess.CREATE_NO_WINDOW);report=json.loads((run/'report.json').read_text('utf-8'));passed=result.returncode==0 and server.documents==3
        print(json.dumps({'passed':passed,'documentLoads':server.documents,'checks':len(report['checks']),'error':report['error'],'artifact':str(run),'externalNetwork':False}));return 0 if passed else 1
    finally:server.shutdown();server.server_close();t.join(timeout=3)
if __name__=='__main__':raise SystemExit(main())
