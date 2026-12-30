"""Real Windows TLS pool contracts against an owned synthetic loopback server."""
import argparse
import hashlib
import http.server
import json
import re
from pathlib import Path
import shutil
import ssl
import subprocess
import tempfile
import threading
import time

ROOT=Path(__file__).resolve().parents[2]


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--build',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    base=ROOT/'build-client/http-pool-fixture';base.mkdir(parents=True,exist_ok=True)
    work=Path(tempfile.mkdtemp(prefix='synthetic-',dir=base))
    shell=shutil.which('pwsh')
    if not shell:raise RuntimeError('Existing PowerShell 7 is required; no installation attempted')
    subprocess.run([shell,'-NoProfile','-File',str(ROOT/'tests/client/create_loopback_test_certificate.ps1'),str(work)],check=True,capture_output=True,timeout=20)
    certificate=(work/'fixture.crt').read_text(encoding='utf-8')
    digest=hashlib.sha256(ssl.PEM_cert_to_DER_cert(certificate)).hexdigest()
    read_entered=threading.Event();read_release=threading.Event()
    write_entered=threading.Event();write_release=threading.Event()

    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version='HTTP/1.1'
        writes=0
        held_writes=0
        lock=threading.Lock()
        def log_message(self,*args):pass
        def do_HEAD(self):self.do_GET()
        def do_POST(self):self.do_GET()
        def do_GET(self):
            length=int(self.headers.get('Content-Length','0'))
            if not 0<=length<=1024:self.close_connection=True;return
            self.rfile.read(length)
            if self.path=='/ambiguous':
                with self.lock:Handler.writes+=1
                self.close_connection=True;return
            if self.path=='/hold':time.sleep(.5)
            if self.path=='/cancel-read':
                read_release.clear();read_entered.set();read_release.wait(timeout=10);self.close_connection=True;return
            if self.path=='/hold-write':
                with self.lock:Handler.held_writes+=1
                write_entered.set();write_release.wait(timeout=10)
            if self.path=='/release-read':read_entered.clear();read_release.set()
            if self.path=='/release-write':write_release.set()
            value=(str(Handler.writes).encode() if self.path=='/writes' else
                   str(Handler.held_writes).encode() if self.path=='/write-count' else
                   str(int(read_entered.is_set())).encode() if self.path=='/read-waiting' else
                   str(int(write_entered.is_set())).encode() if self.path=='/write-waiting' else
                   b'x'*(2*1024*1024+1) if self.path=='/large' else b'ok')
            self.send_response(200);self.send_header('Content-Length',str(len(value)))
            if self.path=='/close':self.send_header('Connection','close')
            self.end_headers()
            try:
                if self.command!='HEAD':self.wfile.write(value);self.wfile.flush()
            except (ssl.SSLError,ConnectionError):pass
            if self.path in ('/close','/stale'):self.close_connection=True

    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
    server.daemon_threads=True;server.block_on_close=False
    context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.minimum_version=ssl.TLSVersion.TLSv1_3
    context.load_cert_chain(work/'fixture.crt',work/'fixture.key');context.set_alpn_protocols(['http/1.1'])
    server.socket=context.wrap_socket(server.socket,server_side=True)
    thread=threading.Thread(target=server.serve_forever,kwargs={'poll_interval':.05},daemon=True);thread.start()
    report={'passed':False,'syntheticOnly':True,'externalNetwork':False,'systemTrustChanged':False,'tests':[]}
    try:
        probe=(args.build/'companion_tls_probe.exe').resolve()
        for identity,fingerprint,expected in [('localhost',digest,0),('mismatch.invalid',digest,1),('localhost','0'*64,1)]:
            result=subprocess.run([str(probe),identity,str(server.server_port),fingerprint,'127.0.0.1'],capture_output=True,timeout=15)
            if bool(result.returncode)!=bool(expected):raise RuntimeError('TLS name/fingerprint verification contract failed')
        report['tlsTrustChecks']=3
        for name,arguments in [('http_pool_probe',[digest,'localhost',str(server.server_port)]),
                               ('http_pool_cancellation_probe',[digest,str(server.server_port)])]:
            binary=args.build/('companion_'+name+'.exe')
            result=subprocess.run([str(binary.resolve()),*arguments],capture_output=True,text=True,timeout=60)
            if result.returncode:
                report['failedProbe']=name
                # Only this probe's fixed assertion labels, never TLS/body/command output.
                labels=[line[10:] for line in result.stderr.splitlines() if line.startswith('contract: ')]
                if labels:report['failedContract']=labels[0][:180]
                phases=[line[7:] for line in result.stderr.splitlines() if line.startswith('phase: ')]
                if phases and phases[0] in ('setup','cancel-get','cancel-head','write-warmup','write-active','write-count','write-after-stop'):
                    report['failedPhase']=phases[0]
                metrics=re.search(r'^cancel-metrics: ([01]) ([01]) ([01]) ([0-9]{1,6})$',result.stderr,re.M)
                if metrics:report['cancelMetrics']=dict(zip(('entered','cancelled','unexpected','elapsedMs'),map(int,metrics.groups())))
                raise RuntimeError('Owned TLS pool probe failed: '+name)
            value=json.loads(result.stdout)
            if value.get('passed') is not True:raise RuntimeError('Owned TLS pool probe did not pass')
            report['tests'].append({'name':name,'binarySha256':hashlib.sha256(binary.read_bytes()).hexdigest(),'result':value})
        report['passed']=True
    finally:
        read_release.set();write_release.set();server.shutdown();server.server_close();thread.join(timeout=2)
        report['fixtureStopped']=not thread.is_alive()
        # Delete only the two freshly-created synthetic private materials, never user certificates.
        (work/'fixture.key').unlink(missing_ok=True);(work/'fixture.crt').unlink(missing_ok=True)
        if not report['fixtureStopped']:report['passed']=False
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
        print(json.dumps(report))
    if not report['passed']:raise RuntimeError('Owned TLS fixture cleanup incomplete')


if __name__=='__main__':main()
