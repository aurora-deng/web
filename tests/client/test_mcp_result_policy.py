"""Synthetic MCP fixtures and the project's own stdio Office server; no network."""
import base64
import ctypes
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('synthetic_mcp_transport',ROOT/'client/companion/McpRuntime/mcp_client.py')
mcp=importlib.util.module_from_spec(spec);spec.loader.exec_module(mcp)


class ResultPolicy(unittest.TestCase):
    def builtin(self):
        spec=importlib.util.spec_from_file_location('synthetic_builtin_readiness',ROOT/'client/companion/McpRuntime/builtin_server.py')
        value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
        return value

    def test_nonwindows_document_denial_never_loads_windows_adapter(self):
        builtin=self.builtin()
        with patch.object(sys,'platform','linux'),patch.object(builtin,'sibling_module') as load:
            with self.assertRaisesRegex(ValueError,'Windows'):
                builtin.run_documents({'name':'list_documents','arguments':{}})
            load.assert_not_called()

    def test_browser_missing_registered_file_is_reported_by_real_stdio(self):
        messages=[{'jsonrpc':'2.0','id':1,'method':'initialize','params':{'protocolVersion':'2025-11-25'}},
                  {'jsonrpc':'2.0','method':'notifications/initialized'},
                  {'jsonrpc':'2.0','id':2,'method':'tools/list'}]
        for missing in range(3):
            with self.subTest(missing=missing), tempfile.TemporaryDirectory() as folder:
                paths=[Path(folder)/name for name in ('node.exe','playwright.cjs','edge.exe')]
                for index,path in enumerate(paths):
                    if index != missing:path.write_bytes(b'synthetic non-executable fixture')
                process=subprocess.run([sys.executable,'-I','-B',str(ROOT/'client/companion/McpRuntime/builtin_server.py'),
                                        'browser-inspection',*[str(path) for path in paths],'http://localhost:37127'],
                    input=('\n'.join(json.dumps(value) for value in messages)+'\n').encode(),
                    stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10,check=True)
                reply=next(json.loads(line) for line in process.stdout.splitlines() if json.loads(line).get('id')==2)
                metadata=reply['result']['tools'][0]['_meta']['nebula']
                self.assertFalse(metadata['available'])
                self.assertTrue(metadata['unavailableReason'])
                self.assertNotIn(folder,metadata['unavailableReason'])

    def test_browser_call_with_missing_files_never_starts_node(self):
        builtin=self.builtin()
        with tempfile.TemporaryDirectory() as folder, patch.object(sys,'argv',
                ['builtin','browser-inspection',*[str(Path(folder)/name) for name in ('node.exe','pw.cjs','edge.exe')],'http://localhost:37127']), \
                patch.object(builtin.subprocess,'run') as launch:
            with self.assertRaisesRegex(ValueError,'登记路径'):
                builtin.run_browser({'name':'inspect_page','arguments':{'path':'/tools'}})
            launch.assert_not_called()

    def test_browser_file_presence_probe_never_executes_registered_programs(self):
        builtin=self.builtin()
        with tempfile.TemporaryDirectory() as folder:
            paths=[Path(folder)/name for name in ('node.exe','pw.cjs','edge.exe')]
            for path in paths:path.write_bytes(b'synthetic fixture; presence is not live acceptance')
            with patch.object(sys,'argv',['builtin','browser-inspection',*[str(path) for path in paths],'http://localhost:37127']), \
                    patch.object(builtin.subprocess,'run') as launch:
                self.assertEqual(builtin.browser_preconditions(),(True,''))
                launch.assert_not_called()

    def test_browser_missing_registration_is_unavailable(self):
        builtin=self.builtin()
        with patch.object(sys,'argv',['builtin','browser-inspection']):
            self.assertFalse(builtin.browser_preconditions()[0])

    def test_browser_unc_registration_never_probes_remote_files(self):
        builtin=self.builtin()
        for value in (r'\\unapproved.invalid\share\node.exe','//unapproved.invalid/share/node.exe'):
            with self.subTest(path_kind=value[:2]), patch.object(sys,'argv',
                    ['builtin','browser-inspection',value,value,value,'http://localhost:37127']), patch.object(Path,'is_file') as probe:
                self.assertFalse(builtin.browser_preconditions()[0])
                probe.assert_not_called()

    def test_browser_mapped_network_drive_is_rejected_before_file_probe(self):
        builtin=self.builtin()
        with tempfile.TemporaryDirectory() as folder, patch.object(sys,'platform','win32'), \
                patch.object(sys,'argv',['builtin','browser-inspection',folder,folder,folder,'http://localhost:37127']), \
                patch.object(ctypes,'WinDLL',create=True) as library, patch.object(Path,'is_file') as probe:
            library.return_value.GetDriveTypeW.return_value=4
            self.assertFalse(builtin.browser_preconditions()[0])
            probe.assert_not_called()

    def test_browser_unbound_or_invalid_origin_never_probes_program_paths(self):
        builtin=self.builtin()
        for origin in ('','http://localhost:0','http://localhost:1023','http://localhost:65536',
                       'http://localhost:037127','http://127.0.0.1:37127','https://localhost:37127',
                       'http://localhost:37127/','http://localhost:37127?x=1',
                       'http://unapproved.invalid:37127','http://user@localhost:37127'):
            with self.subTest(origin=origin), patch.object(sys,'argv',
                    ['builtin','browser-inspection','not-probed','not-probed','not-probed',origin]), \
                    patch.object(Path,'is_file') as probe, patch.object(builtin.subprocess,'run') as launch:
                ready,reason=builtin.browser_preconditions()
                self.assertFalse(ready)
                self.assertIn('未绑定',reason)
                probe.assert_not_called();launch.assert_not_called()

    def test_browser_legacy_launch_without_current_origin_is_unavailable(self):
        builtin=self.builtin()
        with patch.object(sys,'argv',['builtin','browser-inspection','node.exe','pw.cjs','edge.exe']), \
                patch.object(Path,'is_file') as probe:
            self.assertFalse(builtin.browser_preconditions()[0])
            probe.assert_not_called()

    def test_browser_passes_native_origin_and_rejects_argument_override(self):
        builtin=self.builtin()
        with tempfile.TemporaryDirectory() as folder:
            paths=[Path(folder)/name for name in ('node.exe','pw.cjs','edge.exe')]
            for path in paths:path.write_bytes(b'owned presence fixture; never executed')
            with patch.object(sys,'argv',['builtin','browser-inspection',*[str(path) for path in paths],'http://localhost:37127']), \
                    patch.object(builtin.subprocess,'run') as launch:
                launch.return_value.stdout=b'{"path":"/tools","status":200,"title":"synthetic","items":[]}'
                result=builtin.run_browser({'name':'inspect_page','arguments':{'path':'/tools'}})
                self.assertFalse(result['isError'])
                self.assertEqual(launch.call_args.args[0][-2:],['/tools','http://localhost:37127'])
                launch.reset_mock()
                with self.assertRaises(ValueError):
                    builtin.run_browser({'name':'inspect_page','arguments':{'path':'/tools','origin':'http://localhost:18090'}})
                launch.assert_not_called()

    @unittest.skipUnless(os.name=='nt','Companion stdio process adapter targets Windows')
    def test_project_office_server_roundtrip_uses_standard_library_only(self):
        # This is the project's own program with synthetic content, not an external MCP.
        server={'transport':'stdio','program':sys.executable,
                'args':['-I','-B',str(ROOT/'client/companion/McpRuntime/builtin_server.py'),'office'],
                'tools':[{'name':'create_docx','effect':'write'},{'name':'create_xlsx','effect':'write'}]}
        catalog=mcp.operate({'server':server,'operation':'discover'})['tools']
        self.assertEqual({tool['name'] for tool in catalog},{'create_docx','create_xlsx'})
        for name,arguments,part in (
            ('create_docx',{'title':'Synthetic','paragraphs':['Synthetic body']},'word/document.xml'),
            ('create_xlsx',{'title':'Synthetic','rows':[['Synthetic',3]]},'xl/worksheets/sheet1.xml'),
        ):
            tool=next(item for item in catalog if item['name']==name)
            self.assertNotEqual(tool.get('available'),False)
            value=mcp.operate({'server':server,'operation':'call','tool':name,'schemaDigest':tool['schemaDigest'],'arguments':arguments})['result']
            self.assertFalse(value['isError'])
            resource=next(item['resource'] for item in value['content'] if item['type']=='resource')
            with ZipFile(io.BytesIO(base64.b64decode(resource['blob']))) as archive:
                self.assertIn(b'Synthetic',archive.read(part))

    def test_missing_dependency_is_reported_without_invoking_a_tool(self):
        calls=[]
        class Fake:
            def __init__(self,server):pass
            def transfer(self,message):
                calls.append(message['method'])
                if message['method']=='initialize':return {'protocolVersion':mcp.VERSIONS[0],'capabilities':{'tools':{}}}
                if message['method']=='notifications/initialized':return None
                if message['method']=='tools/list':return {'tools':[{'name':'synthetic','inputSchema':{'type':'object'},
                    '_meta':{'nebula':{'available':False,'unavailableReason':'missing synthetic dependency'}}}]}
                raise AssertionError('Unavailable tools must not execute')
            def close(self):pass
        original=mcp.Stdio;mcp.Stdio=Fake
        try:
            server={'transport':'stdio','tools':[{'name':'synthetic','effect':'read'}]}
            tool=mcp.operate({'server':server,'operation':'discover'})['tools'][0]
            self.assertFalse(tool['available'])
            with self.assertRaisesRegex(mcp.McpError,'missing synthetic dependency'):
                mcp.operate({'server':server,'operation':'call','tool':'synthetic','schemaDigest':tool['schemaDigest'],'arguments':{}})
            self.assertNotIn('tools/call',calls)
        finally:mcp.Stdio=original

    def test_legacy_sse_fallback_is_initialization_only_and_calls_once(self):
        frames=[('endpoint','/messages/?session_id=synthetic')]
        results=[{'protocolVersion':'2024-11-05','capabilities':{'tools':{}}},
            {'tools':[{'name':'echo','inputSchema':{'type':'object'}}]},
            {'content':[{'type':'text','text':'synthetic result'}]}]
        for index,result in enumerate(results,1):frames.append(('message',mcp.encode({'jsonrpc':'2.0','id':index,'result':result}).decode()))
        stream=io.BytesIO(''.join(f'event: {kind}\ndata: {body}\n\n' for kind,body in frames).encode())
        requests=[]
        class Reply:
            def __init__(self,status,media='application/json'):self.status=status;self.media=media
            def getheader(self,name,default=None):return self.media if name.lower()=='content-type' else default
            def readline(self,size):return stream.readline(size)
        class Connection:
            def request(self,method,path,body=None,headers=None):
                self.method=method;self.path=path
                requests.append((method,path,mcp.json.loads(body) if body else None))
            def getresponse(self):return Reply(200,'text/event-stream') if self.method=='GET' else Reply(405 if self.path=='/mcp' else 202)
            def close(self):pass
        original=mcp.Https._connect;mcp.Https._connect=lambda self,timeout=10:Connection()
        try:
            schema={'type':'object'};digest=mcp.hashlib.sha256(mcp.encode(schema)).hexdigest()
            result=mcp.operate({'server':{'transport':'https','url':'https://example.test/mcp','tools':[{'name':'echo','effect':'read'}]},
                'operation':'call','tool':'echo','schemaDigest':digest,'arguments':{}})
            self.assertEqual(result['result']['content'][0]['text'],'synthetic result')
            self.assertEqual(sum(body is not None and body.get('method')=='tools/call' for _,_,body in requests),1)
            self.assertEqual(sum(method=='GET' for method,_,_ in requests),1)
        finally:mcp.Https._connect=original

    def test_call_failure_never_falls_back_or_replays(self):
        requests=[]
        class Reply:
            status=405
            def getheader(self,name,default=None):return default
        class Connection:
            def request(self,method,path,**options):requests.append(method)
            def getresponse(self):return Reply()
            def close(self):pass
        original=mcp.Https._connect;mcp.Https._connect=lambda self,timeout=10:Connection()
        try:
            wire=mcp.NegotiatingHttps({'url':'https://example.test/mcp'})
            with self.assertRaises(mcp.McpError):wire.transfer({'jsonrpc':'2.0','id':3,'method':'tools/call','params':{}})
            self.assertEqual(requests,['POST'])
        finally:mcp.Https._connect=original

    def test_small_result_is_unchanged(self):
        value={'content':[{'type':'text','text':'synthetic result'}],'structuredContent':{'count':3}}
        self.assertEqual(mcp.bounded_result(value),value)

    def test_large_utf8_result_remains_valid_and_within_limit(self):
        value={'content':[{'type':'text','text':'合成文本"\\\n'*800_000}]}
        result=mcp.bounded_result(value);encoded=mcp.encode({'result':result})
        self.assertLessEqual(len(encoded),mcp.MAX_RESULT)
        self.assertTrue(result['_meta']['nebula']['truncated'])
        self.assertTrue(value['content'][0]['text'].startswith(result['content'][0]['text']))
        self.assertGreater(result['_meta']['nebula']['originalBytes'],5*1024*1024)

    def test_large_structured_result_returns_explicit_omission(self):
        result=mcp.bounded_result({'structuredContent':{'body':'x'*5_500_000},'isError':True})
        self.assertTrue(result['isError']);self.assertTrue(result['_meta']['nebula']['truncated'])
        self.assertTrue(result['content']);self.assertLessEqual(len(mcp.encode({'result':result})),mcp.MAX_RESULT)

    def test_read_and_write_deadlines_enter_the_protocol_adapter(self):
        class Fake:
            closed=False
            def __init__(self,server):pass
            def transfer(self,message):
                if message['method']=='initialize':return {'protocolVersion':mcp.VERSIONS[0],'capabilities':{'tools':{}}}
                if message['method']=='notifications/initialized':return None
                if message['method']=='tools/list':return {'tools':[]}
                raise AssertionError('No real tool call belongs in this fixture')
            def close(self):Fake.closed=True
        original=mcp.Stdio;mcp.Stdio=Fake
        try:
            for seconds in (30,120):
                self.assertEqual(mcp.operate({'server':{'transport':'stdio','tools':[]},'operation':'discover','timeoutSeconds':seconds})['tools'],[])
                self.assertEqual(mcp.TIMEOUT,seconds);self.assertTrue(Fake.closed)
        finally:mcp.Stdio=original


if __name__=='__main__':unittest.main()
