"""Malformed peer responses and bounded request time, without a real peer."""
import importlib.util
import io
import json
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('owned_mcp_reply_boundary',ROOT/'client/companion/McpRuntime/mcp_client.py')
mcp=importlib.util.module_from_spec(spec);spec.loader.exec_module(mcp)


class ResponseBoundaries(unittest.TestCase):
    def wire(self,raw):
        value=object.__new__(mcp.Stdio)
        value.process=SimpleNamespace(stdin=io.BytesIO())
        value.lines=queue.Queue()
        value.lines.put(raw)
        return value

    def denied(self,raw):
        with self.assertRaises(mcp.McpError):
            self.wire(raw).transfer({'jsonrpc':'2.0','id':7,'method':'ping'})

    def test_nonfinite_values_are_rejected_before_they_enter_a_receipt(self):
        for value in (b'NaN',b'Infinity',b'-Infinity',b'1e309'):
            with self.subTest(value=value):
                self.denied(b'{"jsonrpc":"2.0","id":7,"result":{"value":'+value+b'}}\n')

    def test_duplicate_fields_cannot_silently_replace_a_result(self):
        self.denied(b'{"jsonrpc":"2.0","id":7,"result":{},"result":{"ok":true}}\n')
        self.denied(b'{"jsonrpc":"2.0","id":7,"result":{"isError":true,"isError":false}}\n')

    def test_lone_surrogate_and_invalid_utf8_have_controlled_errors(self):
        self.denied(b'{"jsonrpc":"2.0","id":7,"result":{"text":"\\ud800"}}\n')
        self.denied(b'{"jsonrpc":"2.0","id":7,"result":{"text":"\xff"}}\n')

    def test_deep_json_does_not_escape_as_an_uncaught_recursion_error(self):
        raw=b'{"jsonrpc":"2.0","id":7,"result":{"nested":'+b'['*1300+b'0'+b']'*1300+b'}}\n'
        self.denied(raw)

    def test_oversized_response_is_rejected_without_parsing(self):
        self.denied(b' '*(mcp.MAX_REPLY+1))

    def test_unrelated_notifications_do_not_restart_the_whole_timeout(self):
        wire=self.wire(b'')
        clock={'now':0.0};waits=[]
        messages=[b'{"jsonrpc":"2.0","method":"notifications/progress"}\n']*3+[
            b'{"jsonrpc":"2.0","id":7,"result":{}}\n']
        class Drip:
            def get(self,timeout):
                waits.append(timeout)
                if timeout<9:
                    clock['now']+=timeout
                    raise queue.Empty
                clock['now']+=9
                return messages.pop(0)
        wire.lines=Drip()
        with patch.object(mcp.time,'monotonic',side_effect=lambda:clock['now']),patch.object(mcp,'TIMEOUT',30):
            with self.assertRaises(mcp.McpError):wire.transfer({'jsonrpc':'2.0','id':7,'method':'ping'})
        self.assertLessEqual(clock['now'],30)
        self.assertEqual(waits,[30,21,12,3])

    def test_normal_unicode_and_finite_values_are_unchanged(self):
        result={'text':'合成文本 😀','value':1.25,'rows':[[i,str(i)] for i in range(2000)]}
        raw=json.dumps({'jsonrpc':'2.0','id':7,'result':result},ensure_ascii=False).encode()+b'\n'
        self.assertEqual(self.wire(raw).transfer({'jsonrpc':'2.0','id':7,'method':'ping'}),result)

    def test_sse_transport_rejects_the_same_malformed_json(self):
        for raw in (b'{"jsonrpc":"2.0","id":7,"result":{"x":NaN}}',
                    b'{"jsonrpc":"2.0","id":7,"result":{},"result":{}}',
                    b'{"jsonrpc":"2.0","id":7,"result":{"x":"\\ud800"}}'):
            with self.subTest(raw=raw),self.assertRaises(mcp.McpError):
                mcp.EventStream().read(io.BytesIO(b'data: '+raw+b'\n\n'),7)

    def test_legacy_sse_reader_returns_a_controlled_error_to_the_caller(self):
        import threading
        wire=object.__new__(mcp.LegacyHttps)
        wire.stopped=threading.Event();wire.messages=queue.Queue()
        wire.events=iter([('message','{"jsonrpc":"2.0","id":7,"result":{"x":1e309}}')])
        wire._read()
        # The reader marks a broken channel; the synchronous caller owns the
        # controlled error and must not accept a partial response as success.
        with patch.object(wire,'_post') as post,self.assertRaises(mcp.McpError):
            wire.transfer({'jsonrpc':'2.0','id':7,'method':'ping'})
        post.assert_called_once()

    def test_deep_local_request_produces_an_error_receipt_without_execution(self):
        with tempfile.TemporaryDirectory(prefix='nebula-mcp-request-') as folder:
            source=Path(folder)/'request.json';target=Path(folder)/'receipt.json'
            source.write_bytes(b'{"nested":'+b'['*1300+b'0'+b']'*1300+b'}')
            result=subprocess.run([sys.executable,'-I','-B',mcp.__file__,str(source),str(target)],
                stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10)
            self.assertEqual(result.returncode,0)
            self.assertEqual(result.stdout,b'')
            self.assertEqual(result.stderr,b'')
            self.assertEqual(json.loads(target.read_text(encoding='utf-8')),
                {'error':'MCP JSON 消息无效或超出结构限制。'})


if __name__=='__main__':unittest.main()
