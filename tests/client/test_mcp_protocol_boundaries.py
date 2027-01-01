"""Deterministic stdio boundaries: owned fixtures, no network, models or programs."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[2]
BOOTSTRAP=r'''
import atexit,builtins,importlib.util,json,ssl,socket,socketserver,http.server,urllib.request,subprocess,sys
counts={'dispatches':0,'network':0,'programs':0,'matlab':0}
def deny(kind):
    def blocked(*args,**kwargs):
        counts[kind]+=1
        raise RuntimeError('Synthetic boundary prohibits this operation')
    return blocked
socket.socket=deny('network')
socket.getaddrinfo=deny('network')
subprocess.Popen=deny('programs')
subprocess.run=deny('programs')
original_import=builtins.__import__
def checked_import(name,*args,**kwargs):
    if name=='matlab' or name.startswith('matlab.'):
        return deny('matlab')()
    return original_import(name,*args,**kwargs)
builtins.__import__=checked_import
original_find=importlib.util.find_spec
importlib.util.find_spec=lambda name,*a,**k:None if name.startswith('matlab') else original_find(name,*a,**k)
path,adapter,*arguments=sys.argv[1:]
spec=importlib.util.spec_from_file_location('owned_boundary_server',path)
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
for name in ('run_office','run_documents','run_matlab','run_crawler','run_browser'):
    original=getattr(module,name)
    def tracked(params,original=original):
        counts['dispatches']+=1
        return original(params)
    setattr(module,name,tracked)
atexit.register(lambda:sys.stderr.write('BOUNDARY '+json.dumps(counts)+'\n'))
sys.argv=[path,adapter,*arguments]
module.main()
'''


def request(identity,method,params=None):
    value={'jsonrpc':'2.0','id':identity,'method':method}
    if params is not None:value['params']=params
    return value


class ProtocolBoundaries(unittest.TestCase):
    def setUp(self):
        parent=None
        if sys.platform=='win32':
            if os.environ.get('GITHUB_ACTIONS')=='true':
                parent=Path(os.environ['RUNNER_TEMP'])
            elif Path('B:/').is_dir():
                parent=Path('B:/Nebula-cache/mcp-boundaries');parent.mkdir(parents=True,exist_ok=True)
        self.temporary=tempfile.TemporaryDirectory(prefix='nebula-mcp-boundary-',dir=parent)
        self.addCleanup(self.temporary.cleanup)
        self.root=Path(self.temporary.name)
        self.runtime=self.root/'runtime';self.runtime.mkdir()
        sources=[*[(ROOT/'client/companion/McpRuntime'/name) for name in (
            'builtin_server.py','office_documents.py','approved_documents.py','browser_inspect.cjs')],
            ROOT/'tools/matlab/worksheet.py',ROOT/'tools/crawler/safe_fetch.py']
        for source in sources:shutil.copyfile(source,self.runtime/source.name)
        self.documents=self.root/'documents';self.documents.mkdir()
        (self.documents/'sample.txt').write_text('Synthetic reference only\n',encoding='utf-8')

    def exchange(self,frames,adapter='office',terminated=True,force_linux=False):
        arguments=([str(self.documents)] if adapter=='documents' else
                   [*[str(self.root/name) for name in ('missing-node.exe','missing-pw.cjs','missing-edge.exe')],'http://localhost:37127']
                   if adapter=='browser-inspection' else [])
        raw=b'\n'.join(frame if type(frame) is bytes else json.dumps(frame,ensure_ascii=True,allow_nan=False).encode()
                       for frame in frames)+(b'\n' if terminated else b'')
        boot=BOOTSTRAP.replace('module.main()',"module.sys.platform='linux'\nmodule.main()") if force_linux else BOOTSTRAP
        process=subprocess.run([sys.executable,'-I','-B','-c',boot,
                        str(self.runtime/'builtin_server.py'),adapter,*arguments],input=raw,
                        stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=12,cwd=self.root)
        stderr=process.stderr.decode('utf-8',errors='replace')
        observations=[json.loads(line[9:]) for line in stderr.splitlines() if line.startswith('BOUNDARY ')]
        self.assertEqual(len(observations),1,'Owned guard must finish exactly once')
        self.assertEqual(process.returncode,0,'Malformed frames must not crash the tool process')
        self.assertNotIn('Traceback',stderr)
        self.assertEqual({k:v for k,v in observations[0].items() if k!='dispatches'},
                         {'network':0,'programs':0,'matlab':0})
        return [json.loads(line) for line in process.stdout.splitlines()],observations[0]

    def initialized(self):
        return [request(1,'initialize',{'protocolVersion':'2025-11-25'}),
                {'jsonrpc':'2.0','method':'notifications/initialized'}]

    def recovered(self,bad,code):
        replies,counts=self.exchange([bad,*self.initialized(),request(99,'ping')])
        self.assertEqual(len(replies),3)
        self.assertEqual(replies[0]['error']['code'],code)
        self.assertIsNone(replies[0]['id'])
        self.assertEqual([v['id'] for v in replies[1:]],[1,99])
        self.assertEqual(counts['dispatches'],0)

    def test_nonfinite_json_never_crashes_and_next_handshake_recovers(self):
        for literal in ('NaN','Infinity','-Infinity','1e309'):
            with self.subTest(literal=literal):
                self.recovered(('{"jsonrpc":"2.0","id":'+literal+',"method":"initialize"}').encode(),-32700)

    def test_duplicate_keys_are_rejected_without_changing_negotiation(self):
        self.recovered(b'{"jsonrpc":"2.0","id":1,"method":"ping","method":"initialize"}',-32700)

    def test_invalid_unicode_does_not_escape_to_stdout_encoding(self):
        self.recovered(b'{"jsonrpc":"2.0","id":"\\ud800","method":"initialize"}',-32700)

    def test_excessive_json_depth_is_bounded_and_transport_recovers(self):
        for depth in (64,1300):
            with self.subTest(depth=depth):
                bad=b'{"jsonrpc":"2.0","id":3,"method":"initialize","params":{"nested":'+b'['*depth+b'0'+b']'*depth+b'}}'
                self.recovered(bad,-32700)

    def test_json_node_budget_is_enforced_before_dispatch(self):
        self.recovered(request(3,'initialize',{'nodes':[0]*8200}),-32700)

    def test_missing_dependencies_are_discovered_without_launching_them(self):
        for adapter in ('matlab','browser-inspection'):
            with self.subTest(adapter=adapter):
                replies,counts=self.exchange([*self.initialized(),request(2,'tools/list'),request(99,'ping')],adapter)
                tools=replies[1]['result']['tools']
                self.assertEqual(len(tools),1)
                self.assertFalse(tools[0]['_meta']['nebula']['available'])
                self.assertNotIn(str(self.root),tools[0]['_meta']['nebula']['unavailableReason'])
                self.assertEqual(counts['dispatches'],0)

    def test_matlab_discovery_locates_engine_without_importing_parent_or_child(self):
        bootstrap = '''
import runpy
import sys
script, packages = sys.argv[1:]
sys.path.insert(0, packages)
sys.argv = [script, 'matlab']
runpy.run_path(script, run_name='__main__')
assert 'matlab' not in sys.modules and 'matlab.engine' not in sys.modules
'''
        frames = [*self.initialized(), request(2, 'tools/list'), request(99, 'ping')]
        source = "raise RuntimeError('A discovery probe must not import this module')\n"
        for has_engine in (True, False):
            with self.subTest(has_engine=has_engine):
                packages = self.root / f'packages-{has_engine}'
                matlab = packages / 'matlab'
                matlab.mkdir(parents=True)
                (matlab / '__init__.py').write_text(source, encoding='utf-8')
                if has_engine:
                    (matlab / 'engine.py').write_text(source, encoding='utf-8')
                else:
                    (matlab / 'engine').mkdir()  # An empty namespace has no Engine implementation.
                process = subprocess.run(
                    [sys.executable, '-I', '-B', '-c', bootstrap, str(self.runtime / 'builtin_server.py'), str(packages)],
                    input=b''.join((json.dumps(frame) + '\n').encode() for frame in frames),
                    capture_output=True, timeout=12, cwd=self.root)
                self.assertEqual(process.returncode, 0, 'Discovery executed synthetic package code')
                replies = [json.loads(line) for line in process.stdout.splitlines()]
                self.assertEqual([row['id'] for row in replies], [1, 2, 99])
                state = replies[1]['result']['tools'][0]['_meta']['nebula']
                self.assertIs(state['available'], has_engine)
                self.assertEqual(bool(state['unavailableReason']), not has_engine)

    def test_invalid_identifier_types_are_not_reflected(self):
        for value in (None,False,[],{},.5,2**60):
            with self.subTest(kind=type(value).__name__):
                self.recovered(request(value,'initialize'),-32600)

    def test_notifications_never_dispatch_any_of_the_seven_tools(self):
        tools=(('office','create_docx',{'title':'Synthetic','paragraphs':['Synthetic']}),
               ('office','create_xlsx',{'title':'Synthetic','rows':[['Synthetic']]}),
               ('documents','list_documents',{}),('documents','read_document',{'name':'sample.txt'}),
               ('matlab','polynomial',{'coefficients':[]}),
               ('public-page','collect_public_page',{'url':'http://127.0.0.1/','approvedHost':'127.0.0.1','acknowledged':False}),
               ('browser-inspection','inspect_page',{'path':'/tools'}))
        for adapter,tool,arguments in tools:
            with self.subTest(tool=tool):
                notification={'jsonrpc':'2.0','method':'tools/call','params':{'name':tool,'arguments':arguments}}
                replies,counts=self.exchange([*self.initialized(),notification,request(99,'ping')],adapter)
                self.assertEqual([v['id'] for v in replies],[1,99])
                self.assertEqual(counts['dispatches'],0)

    def test_preinit_and_bad_param_notifications_have_no_reply(self):
        frames=[{'jsonrpc':'2.0','method':'ping'},
                {'jsonrpc':'2.0','method':'notifications/initialized','params':[]},
                *self.initialized(),request(99,'ping')]
        replies,counts=self.exchange(frames)
        self.assertEqual([v['id'] for v in replies],[1,99])
        self.assertEqual(counts['dispatches'],0)

    def test_partial_final_frame_never_dispatches_a_write(self):
        replies,counts=self.exchange([*self.initialized(),request(5,'tools/call',
            {'name':'create_docx','arguments':{'title':'Synthetic','paragraphs':['Synthetic']}})],terminated=False)
        self.assertEqual([v['id'] for v in replies],[1])
        self.assertEqual(counts['dispatches'],0)

    def test_oversized_frame_closes_without_executing_or_echoing_it(self):
        replies,counts=self.exchange([*self.initialized(),b' '*65537])
        self.assertEqual([v['id'] for v in replies],[1])
        self.assertEqual(counts['dispatches'],0)

    def test_all_seven_tools_reject_invalid_parameter_matrix(self):
        tools=(('office','create_docx'),('office','create_xlsx'),('documents','list_documents'),
               ('documents','read_document'),('matlab','polynomial'),
               ('public-page','collect_public_page'),('browser-inspection','inspect_page'))
        values=[None,False,[],1,'synthetic-private-value']
        values += [{f'unknown_{i}':'synthetic-private-value'} for i in range(12)]
        for adapter,tool in tools:
            with self.subTest(tool=tool):
                cases=[request(100+i,'tools/call',{'name':tool,'arguments':value}) for i,value in enumerate(values)]
                replies,counts=self.exchange([*self.initialized(),*cases,request(99,'ping')],adapter)
                self.assertEqual(len(replies),len(cases)+2)
                self.assertEqual(replies[-1]['id'],99)
                for reply in replies[1:-1]:
                    self.assertTrue('error' in reply or reply.get('result',{}).get('isError') is True)
                self.assertNotIn('synthetic-private-value',json.dumps(replies))
                self.assertEqual(counts['dispatches'],len(cases))

    def test_valid_office_unicode_and_request_zero_still_work(self):
        frames=[request(0,'ping'),*self.initialized(),request(3,'tools/call',
            {'name':'create_docx','arguments':{'title':'合成文档 😀','paragraphs':['Synthetic only\n第二行']}})]
        replies,counts=self.exchange(frames)
        self.assertEqual([v['id'] for v in replies],[0,1,3])
        self.assertFalse(replies[-1]['result']['isError'])
        self.assertEqual(counts['dispatches'],1)

    def test_windows_only_document_tools_are_explicitly_unavailable_on_linux(self):
        replies,counts=self.exchange([*self.initialized(),request(2,'tools/list'),request(99,'ping')],
                                     adapter='documents',force_linux=True)
        tools=replies[1]['result']['tools']
        self.assertEqual({tool['name'] for tool in tools},{'list_documents','read_document'})
        for tool in tools:
            state=tool['_meta']['nebula']
            self.assertFalse(state['available'])
            self.assertIn('Windows',state['unavailableReason'])
        self.assertEqual(counts['dispatches'],0)


if __name__=='__main__':unittest.main()
