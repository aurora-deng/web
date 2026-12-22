"""Loopback test host: real account adapters/storage/worker, explicitly synthetic authority.

Not shipped as a product server. No real authentication material or accounts.
"""
import argparse
from contextlib import contextmanager
import hashlib
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
from pathlib import Path
import sys
from types import SimpleNamespace
from urllib.parse import urlsplit
from uuid import uuid4
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'client/yantu/runtime'))
from backend.study.AccountWorkspace import AgentControl
from backend.study.AccountWorkspace.AccountWorkspace import origin_key
from backend.agent.tool_runtime.control import ControlStore
from backend.agent.tool_runtime.runtime import ToolError
from backend.study.NoteWorkflowService.worker import NativeNoteWorker

spec=importlib.util.spec_from_file_location('note_http_fixture_storage',ROOT/'client/yantu/runtime/server.py')
runtime=importlib.util.module_from_spec(spec);spec.loader.exec_module(runtime)

COOKIES={'fixture-owner-00000000':'7','fixture-reviewer-00000':'9'}
CSRF='fixture-csrf-00000000000000000000'


class NativeAuthority:
    def __init__(self, port, cookie):
        value=SimpleCookie(cookie or '').get('phase11_session')
        if not value or value.value not in COOKIES:raise ToolError('denied')
        self.actor=COOKIES[value.value]
        self.access={'id':int(self.actor),'approver':self.actor=='9','administrator':False,'csrfToken':CSRF}
    def call(self, operation, parameters, deadline=None):
        if operation!='access':raise ToolError('denied')
        return self.access


class Accounts:
    def __init__(self,root):
        self.values={}
        for actor in ('7','9'):
            storage=runtime.Storage(root/('account-'+actor))
            state={'notes':[{'id':'source-1','title':'Fixture material '+actor,'content':'Selected source '+actor+'\nwith a second line'}]}
            storage.db.execute('UPDATE document SET body=? WHERE id=1',(json.dumps(state),));storage.db.commit()
            self.values[actor]=SimpleNamespace(storage=storage)
    def bind(self,actor):return actor
    @contextmanager
    def use(self,key):yield self.values.get(key)
    def close(self):
        for value in self.values.values():value.storage.db.close()


def make_server(worker_path, root, configured=True):
    root.mkdir(parents=True,exist_ok=False)
    accounts=Accounts(root)
    ledger=ControlStore(root/'control.sqlite')
    worker=NativeNoteWorker(worker_path,hashlib.sha256(worker_path.read_bytes()).hexdigest()) if configured else NativeNoteWorker()
    args=SimpleNamespace(auth_port=1)
    native_patch=patch.object(AgentControl,'NativeSession',NativeAuthority)
    native_patch.start()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*_):pass
        def reply(self,status,body,headers=None):
            data=json.dumps(body,ensure_ascii=False).encode()
            self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Content-Length',str(len(data)))
            for key,value in (headers or {}).items():self.send_header(key,value)
            self.end_headers();self.wfile.write(data)
        def do_GET(self):self.handle_request()
        def do_POST(self):self.handle_request()
        def handle_request(self):
            target=urlsplit(self.path)
            try:
                if target.path=='/api/private/agent-control/access':
                    return self.reply(200,NativeAuthority(1,self.headers.get('Cookie')).access)
                if AgentControl.dispatch(self,args,target,accounts,ledger,None,None,{origin_key(f'http://127.0.0.1:{self.server.server_port}')},origin_key,worker):return
                if target.path=='/fixture/counts':
                    actor=NativeAuthority(1,self.headers.get('Cookie')).actor
                    store=accounts.values[actor].storage
                    with store.lock:
                        state=store.snapshot()['state']
                        count=sum(x.get('source')=='agent-workflow-excerpt' for x in state['notes'])
                    return self.reply(200,{'notes':count})
                if self.command=='GET' and target.path.startswith('/phase11/'):
                    front=(ROOT/'frontend/phase11').resolve()
                    path=(front/target.path[len('/phase11/'):]).resolve()
                    if path.is_relative_to(front) and path.is_file() and path.suffix in {'.html','.js','.css','.png','.jpg','.svg','.webp','.json'}:
                        data=path.read_bytes();self.send_response(200)
                        self.send_header('Content-Type',{'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'}.get(path.suffix,'application/octet-stream'))
                        self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data);return
                self.reply(404,{'error':{'code':'not_found'}})
            except ToolError as error:self.reply(403,{'error':{'code':error.code}})
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    server.daemon_threads=True
    server.fixture_accounts=accounts
    server.fixture_ledger=ledger
    server.fixture_native_patch=native_patch
    return server


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--worker',type=Path,required=True);parser.add_argument('--unconfigured',action='store_true');args=parser.parse_args()
    directory=ROOT/'build-function3/note-http-browser'/uuid4().hex
    server=make_server(args.worker.resolve(strict=True),directory,not args.unconfigured)
    print(json.dumps({'port':server.server_port}),flush=True)
    try:server.serve_forever()
    finally:server.server_close();server.fixture_accounts.close();server.fixture_native_patch.stop()
