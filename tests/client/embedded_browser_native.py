"""Serve a synthetic BOSS-shaped page solely on loopback; exercise actual WebView2."""
import argparse,http.server,json,pathlib,subprocess,tempfile,threading
ROOT=pathlib.Path(__file__).resolve().parents[2]
class Fixture(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        page=b'''<!doctype html><meta charset=utf-8><div class=nav-figure>synthetic signed-in hint</div>
        <div style="opacity:0"><form class=login-form>hidden login</form></div>
        <div class=job-card-wrapper style="display:none"><a class=job-name href="https://www.zhipin.com/job_detail/hidden.html">hidden role</a></div>
        <div class=job-card-wrapper><a class=job-name href="https://www.zhipin.com/job_detail/fixture_1.html?private=omit">TITLE_PLACEHOLDER</a><span class=company-name style="visibility:hidden">excluded stale company</span><span class=company-name>Synthetic company</span><span class=salary>test only</span></div>
        <div class=job-card-wrapper><a class=job-name href="https://www.zhipin.com/job_detail/fixture_1.html">duplicate</a></div>
        <div class=job-card-wrapper><a class=job-name href="https://untrusted.invalid/job_detail/blocked.html">excluded</a></div>
        <script>setTimeout(()=>{location.href='about:blank?blocked-by-native-policy';},500);</script>'''.replace(b'TITLE_PLACEHOLDER',b'&#x1F600;'*200)
        self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(page)));self.end_headers();self.wfile.write(page)
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--binary',type=pathlib.Path,required=True);parser.add_argument('--loader',type=pathlib.Path,required=True);args=parser.parse_args()
    folder=ROOT/'build-client/function381-browser';folder.mkdir(parents=True,exist_ok=True);run=pathlib.Path(tempfile.mkdtemp(prefix='native-',dir=folder))
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Fixture);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        result=subprocess.run([str(args.binary.resolve()),str(args.loader.resolve()),str(run/'data'),str(ROOT/'frontend/phase11/jobs/BossAdapter.js'),'http://127.0.0.1:'+str(server.server_port),str(run/'report.json')],capture_output=True,timeout=45,creationflags=subprocess.CREATE_NO_WINDOW)
        report=json.loads((run/'report.json').read_text('utf-8'));print(json.dumps({'artifact':str(run),'exitCode':result.returncode,**report}));return result.returncode
    finally:server.shutdown();server.server_close();thread.join(timeout=3)
if __name__=='__main__':raise SystemExit(main())
