"""Owned loopback TLS stall: no certificate bypass, external server or real account."""
import argparse
import hashlib
import http.client
import json
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time

from desktop_process_test import wait_shutdown, wait_state

ROOT=Path(__file__).resolve().parents[2]


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary',type=Path,required=True)
    parser.add_argument('--frontend',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    if sys.platform!='win32':parser.error('This test requires the owned Windows Companion')
    base=ROOT/'build-client/shutdown-stall';base.mkdir(parents=True,exist_ok=True)
    work=Path(tempfile.mkdtemp(prefix='synthetic-',dir=base));stop=work/'stop';data=work/'data'
    binary=args.binary.resolve();frontend=args.frontend.resolve()
    report={'passed':False,'syntheticOnly':True,'externalNetwork':False,'requestMethod':'GET',
            'deadlineSeconds':8,'upstreamPayloadRecorded':False,'forcedTermination':False,
            'binarySha256':hashlib.sha256(binary.read_bytes()).hexdigest(),
            'revision':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()}
    listener=socket.socket();listener.bind(('127.0.0.1',0));listener.listen(8);listener.settimeout(.1)
    upstream_port=listener.getsockname()[1];accepted=[];lock=threading.Lock()
    halt=threading.Event();connected=threading.Event()
    def stall():
        while not halt.is_set():
            try:connection,_=listener.accept()
            except socket.timeout:continue
            except OSError:return
            with lock:accepted.append(connection)
            connected.set()
    server=threading.Thread(target=stall,daemon=True);server.start()
    child=None;reader=None;output=None
    try:
        output=(work/'owned-console.txt').open('w',encoding='utf-8')
        child=subprocess.Popen([str(binary),'--data-dir',str(data),'--frontend',str(frontend),
            '--server','localhost','--connect-host','127.0.0.1','--tls-port',str(upstream_port),
            '--stop-file',str(stop),'--ui','console'],cwd=ROOT,stdout=output,stderr=output,
            creationflags=subprocess.CREATE_NO_WINDOW)
        state=wait_state(data/'runtime.json',child);port=state['port'];origin='http://localhost:'+str(port)
        token=None;deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            text=(work/'owned-console.txt').read_text(encoding='utf-8')
            found=re.search(r'#companion=([a-f0-9]{64})',text)
            if found:token=found[1];break
            time.sleep(.02)
        if token is None:raise RuntimeError('Owned bootstrap was not ready')
        connection=http.client.HTTPConnection('localhost',port,timeout=3)
        try:
            connection.request('POST','/api/local/session/bootstrap',json.dumps({'token':token}),
                {'Host':origin[7:],'Origin':origin,'Content-Type':'application/json'})
            response=connection.getresponse();response.read();cookie=response.getheader('Set-Cookie')
            if response.status!=200 or not cookie:raise RuntimeError('Owned bootstrap failed')
        finally:connection.close()
        def request():
            connection=http.client.HTTPConnection('localhost',port,timeout=20)
            try:
                connection.request('GET','/api/me',headers={'Host':origin[7:],'Cookie':cookie.split(';',1)[0]})
                response=connection.getresponse();response.read()
            except (OSError,http.client.HTTPException):pass
            finally:connection.close()
        reader=threading.Thread(target=request,daemon=True);reader.start()
        if not connected.wait(timeout=5):raise RuntimeError('Controlled upstream did not receive a connection')
        report['controlledUpstreamConnected']=True
        stop.touch();wait_shutdown(child,data,8,report,'stalled-read')
        if child.returncode!=0:raise RuntimeError('Owned process did not stop cleanly')
        report['passed']=True
    finally:
        previously_passed=report['passed'];halt.set();listener.close();server.join(timeout=2)
        with lock:
            for connection in accepted:
                try:connection.shutdown(socket.SHUT_RDWR)
                except OSError:pass
                connection.close()
        if child is not None and child.poll() is None:
            stop.touch()
            try:child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                report['forcedTermination']=True;child.kill();child.wait(timeout=5)
        if reader is not None:reader.join(timeout=2)
        if output is not None:output.close()
        report['allOwnedProcessesStopped']=child is not None and child.poll() is not None
        report['fixtureThreadsStopped']=not server.is_alive() and (reader is None or not reader.is_alive())
        if not report['allOwnedProcessesStopped'] or not report['fixtureThreadsStopped'] or report['forcedTermination']:
            report['passed']=False
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
        print(json.dumps(report))
        if previously_passed and not report['passed']:raise RuntimeError('Owned shutdown fixture cleanup incomplete')


if __name__=='__main__':main()
