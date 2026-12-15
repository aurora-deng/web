"""The actual visual DAG uses the actual resident WebView2 native read bridge."""
import argparse,http.server,json,pathlib,subprocess,tempfile,threading,urllib.parse
ROOT=pathlib.Path(__file__).resolve().parents[2]
class Site(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        if self.path=='/':self.server.documents+=1
        data=b'<!doctype html><meta charset=utf-8><p class=nav-figure>Synthetic signed in</p><article class=job-card-wrapper><a class=job-card-left href="https://www.zhipin.com/job_detail/syntheticJob1.html"><span class=job-name>Synthetic C++ job</span></a><p class=company-name>Synthetic company</p></article>'
        self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
class App(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        url=urllib.parse.urlsplit(self.path);mime='text/html'
        if url.path=='/start':data=b'<script>chrome.webview.postMessage({type:"nebula-workspace-activate",href:location.origin+"/career?tab=browser"})</script>'
        elif url.path=='/result':self.server.result=urllib.parse.parse_qs(url.query);(self.server.data/'fixture-finished').touch();data=b'ok'
        elif url.path=='/career':
            data=b'''<!doctype html><meta charset=utf-8><p>Synthetic workflow bridge</p><script type=module>
            import {createVisualWorkflow,createNativeWorkflowReads,visualWorkflowTemplate} from '/phase11/shared/AgentRuntime/VisualWorkflow.js';
            const bridge=chrome.webview,adapter=createNativeWorkflowReads(bridge);let started=false;
            bridge.addEventListener('message',async event=>{const row=event.data;if(row.type!=='nebula-browser-result'||row.requestId!=='fixture-open'||row.state!=='ready'||started)return;started=true;
              try{const result=await createVisualWorkflow({native:adapter}).run(visualWorkflowTemplate());const records=result.trace.export().traceEvents;await fetch('/result?passed=1&jobs='+result.outputs.get('step3').jobs.length+'&scope='+(result.context.browserSessionId===row.browserSessionId)+'&spans='+records.length+'&privacy='+(!JSON.stringify(records).includes('Synthetic C++ job')));}
              catch(error){await fetch('/result?passed=0&error='+encodeURIComponent(error.code||'execution_failed'));}finally{adapter.dispose();}
            });bridge.postMessage({type:'nebula-browser-command',action:'bounds',requestId:'fixture-bounds',x:0,y:.3,width:1,height:.7});bridge.postMessage({type:'nebula-browser-command',action:'open',requestId:'fixture-open'});
            </script>'''
        elif url.path.startswith('/phase11/'):
            asset=(ROOT/'frontend'/url.path.removeprefix('/')).resolve()
            if not asset.is_relative_to((ROOT/'frontend/phase11').resolve()) or not asset.is_file():self.send_error(404);return
            data=asset.read_bytes();mime='text/javascript' if asset.suffix=='.js' else 'text/css'
        else:self.send_error(404);return
        self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--binary',type=pathlib.Path,required=True);args=parser.parse_args();run=pathlib.Path(tempfile.mkdtemp(prefix='workflow-native-',dir=ROOT/'build-client/function381-browser'));data=run/'data';data.mkdir()
    site=http.server.ThreadingHTTPServer(('127.0.0.1',0),Site);site.documents=0;app=http.server.ThreadingHTTPServer(('127.0.0.1',0),App);app.data=data;app.result={};threads=[]
    for server in [site,app]:thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start();threads.append(thread)
    try:
        result=subprocess.run([str(args.binary.resolve()),f'http://127.0.0.1:{app.server_port}/start',f'http://127.0.0.1:{site.server_port}',str(ROOT/'frontend/phase11/jobs/BossAdapter.js'),str(data),str(run/'native.json')],capture_output=True,timeout=45,creationflags=subprocess.CREATE_NO_WINDOW)
        native=json.loads((run/'native.json').read_text('utf-8'));fields=app.result;passed=result.returncode==0 and native['passed'] and fields.get('passed')==['1'] and fields.get('jobs')==['1'] and fields.get('scope')==['true'] and fields.get('privacy')==['true'] and int(fields.get('spans',['0'])[0])>=8 and site.documents==1
        report={'passed':passed,'checks':{'actualNativeReads':fields.get('passed')==['1'],'jobCount':fields.get('jobs'),'sameBrowserScope':fields.get('scope')==['true'],'traceExcludesJobText':fields.get('privacy')==['true'],'websiteDocumentLoads':site.documents,'residentCareer':native['residentCareer'],'accountChangeDiscarded':native['accountChangeDiscarded']},'error':fields.get('error',[]),'artifact':str(run),'externalNetwork':False,'realSends':0}
        (run/'report.json').write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps(report));return 0 if passed else 1
    finally:
        for server in [site,app]:server.shutdown();server.server_close()
        for thread in threads:thread.join(timeout=3)
if __name__=='__main__':raise SystemExit(main())
