"""业务探针的本地协议/失败回归；不连接 VM、不加载模型、不写数据库。"""
import copy
import importlib.util
import io
import json
from pathlib import Path
import ssl
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('onnx_probe', ROOT / 'tests/function3/integration/onnx_business_probe.py')
p = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = p
spec.loader.exec_module(p)


def declaration():
    return {'schema': 1, 'run': 'abcd1234abcd', 'port': 28444,
            'database': 'function382_onnx_abcd1234abcd_test', 'modelAccount': 21,
            'modelNode': 4, 'modelVersion': 5, 'runtime': 'onnx-grpc',
            'sourceSha': 'a' * 40, 'serverSha256': 'b' * 64, 'workerSha256': 'c' * 64,
            'sourceFingerprint': 'd' * 64, 'requiredMigration': 44}


def generation(key, state='running', after=0, pieces=None):
    pieces = [] if pieces is None else pieces
    return {'id': key, 'state': state, 'pieces': pieces, 'next': after + len(pieces),
            'firstTokenMicroseconds': 25, 'modelNodeId': 4, 'modelVersionId': 5,
            'outputLimited': False, 'serverPersistsContent': False}


class FakeClient:
    def __init__(self, owner=True):
        self.owner = owner
        self.calls = []
        self.states = {}
        self.cleared = False
        self.fault = None
        self.cancel_completed = False
        self.cancel_failure = False
        self.output = '合成回答，不应写入报告。'
        self.missing_model = False
        self.bad_stamp = False
        self.stamp_override = {}

    def register(self, suffix):
        self.calls.append(('register', suffix))

    def clear(self):
        self.cleared = True

    def call(self, method, path, body=None, expected=200):
        self.calls.append((method, path, copy.deepcopy(body), expected))
        if self.fault and self.fault(method, path, body):
            raise p.ProbeError('transport-result-unknown')
        if path == '/health/version':
            return {'revision': ('z' if self.bad_stamp else 'a') * 12,
                    'sourceFingerprint': 'd' * 64, 'requiredMigration': 44,
                    'schemaVerifiedAtStartup': True, **self.stamp_override}
        if path == '/api/ai/web/models':
            return [] if self.missing_model else [{'accountId': 21, 'nodeId': 4, 'versionId': 5,
                                                  'runtime': 'onnx-grpc', 'status': 'configured'}]
        if expected >= 400:
            return None
        if method == 'POST':
            key = body['requestId']
            self.states.setdefault(key, 'running')
            return generation(key)
        key = path.rsplit('/', 1)[-1].split('?', 1)[0]
        if method == 'DELETE':
            if self.cancel_failure:
                raise p.ProbeError('transport-result-unknown')
            self.states[key] = 'completed' if self.cancel_completed else 'cancelled'
            return {'ok': True}
        state = self.states.get(key, 'running')
        if state == 'cancelled':
            return generation(key, state)
        return generation(key, 'completed', pieces=[self.output])


class FakeClock:
    def __init__(self):
        self.now = 1.

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


class ProbeContracts(unittest.TestCase):
    def fixture(self):
        return p.Fixture.parse(declaration())

    def probe(self, owner=None):
        clock = FakeClock()
        return p.Probe(self.fixture(), [owner or FakeClient(), FakeClient(False)], clock, clock.sleep)

    def test_strict_fixture_rejects_production_port_runtime_identity_and_extra_secrets(self):
        for key, value in [('schema', True), ('port', 18443), ('port', True),
                           ('port', 65536), ('database', 'phase11'),
                           ('runtime', 'openai'), ('modelAccount', False), ('sourceSha', 'bad'),
                           ('workerSha256', 'x' * 64), ('apiKey', 'synthetic-not-a-secret')]:
            row = declaration()
            row[key] = value
            with self.subTest(key=key, value=value), self.assertRaises(p.ProbeError):
                p.Fixture.parse(row)

    def test_protocol_success_does_not_claim_model_quality_deployment_or_database_audit(self):
        probe = self.probe()
        report = probe.execute()
        self.assertTrue(report['passed'])
        self.assertEqual(len(report['runs']), 2)
        for key in ('modelQualityEvaluated', 'defaultModelChanged', 'databaseIsolationVerified',
                    'liveProcessIdentityVerified', 'databasePersistenceAudited'):
            self.assertIs(report[key], False)
        self.assertNotIn(probe.clients[0].output, json.dumps(report, ensure_ascii=False))
        self.assertTrue(all(client.cleared for client in probe.clients))

    def test_lost_acceptance_response_is_not_replayed_and_only_owned_request_is_cancelled(self):
        owner = FakeClient()
        owner.fault = lambda method, path, body: method == 'POST' and path.endswith('/generations') and body['nonConfidentialConsent'] == 'true'
        probe = self.probe(owner)
        report = probe.execute()
        self.assertFalse(report['passed'])
        self.assertEqual(report['failure']['code'], 'transport-result-unknown')
        starts = [call for call in owner.calls if call[0] == 'POST' and call[1].endswith('/generations')
                  and call[2]['nonConfidentialConsent'] == 'true']
        self.assertEqual(len(starts), 1)
        cancels = [call for call in owner.calls if call[0] == 'DELETE']
        self.assertEqual([call[1].split('/')[-1] for call in cancels], [starts[0][2]['requestId']])
        self.assertTrue(all(client.cleared for client in probe.clients))

    def test_cancel_race_cannot_be_counted_as_active_cancellation(self):
        owner = FakeClient()
        owner.cancel_completed = True
        report = self.probe(owner).execute()
        self.assertFalse(report['passed'])
        self.assertEqual(report['failure']['code'], 'cancellation-not-observed')

    def test_unavailable_model_stops_before_generation(self):
        owner = FakeClient()
        owner.missing_model = True
        report = self.probe(owner).execute()
        self.assertEqual(report['failure']['code'], 'configured-onnx-model-not-found')
        self.assertFalse(any(call[0] == 'POST' for call in owner.calls))

    def test_build_stamp_mismatch_is_rejected_before_account_registration(self):
        owner = FakeClient()
        owner.bad_stamp = True
        report = self.probe(owner).execute()
        self.assertEqual(report['failure']['code'], 'server-build-stamp-mismatch')
        self.assertEqual([call[:2] for call in owner.calls], [('GET', '/health/version')])

    def test_old_snapshot_or_migration_cannot_be_accepted_as_current_candidate(self):
        for override in ({'revision': 'source-snapshot'}, {'requiredMigration': 24},
                         {'sourceFingerprint': 'e' * 64}, {'schemaVerifiedAtStartup': False}):
            owner = FakeClient()
            owner.stamp_override = override
            report = self.probe(owner).execute()
            self.assertEqual(report['failure']['code'], 'server-build-stamp-mismatch')
            self.assertEqual([call[:2] for call in owner.calls], [('GET', '/health/version')])

    def test_cleanup_error_is_visible_and_never_reported_as_pass(self):
        owner = FakeClient()
        owner.cancel_failure = True
        report = self.probe(owner).execute()
        self.assertFalse(report['passed'])
        self.assertEqual(report['cleanupFailures'], ['transport-result-unknown'])

    def test_deadline_and_output_bound_keep_request_pending_for_cleanup(self):
        for mode in ('deadline', 'output', 'blank', 'wrong-version', 'unicode'):
            probe = self.probe()
            key = 'abcd1234abcd_bounded'
            probe.pending.add(key)
            row = generation(key, 'running' if mode == 'deadline' else 'completed',
                             pieces=[] if mode == 'deadline' else ['answer'])
            if mode == 'output': row['pieces'] = ['x' * 65537]
            if mode == 'blank': row['pieces'] = ['   ']
            if mode == 'wrong-version': row['modelVersionId'] = 999
            if mode == 'unicode': row['pieces'] = ['\ud800']
            probe.clients[0].call = lambda *args, **kwargs: row
            with self.subTest(mode=mode), self.assertRaises(p.ProbeError):
                probe.complete(key, probe.clock())
            self.assertIn(key, probe.pending)

    def test_cursor_output_identity_and_persistence_claim_are_validated(self):
        for key, value in [('next', True), ('next', 8), ('pieces', ['a'] * 65),
                           ('id', 'foreign'), ('state', 'unknown'), ('pieces', [7]),
                           ('serverPersistsContent', True), ('modelNodeId', False),
                           ('outputLimited', 'false')]:
            row = generation('key')
            row[key] = value
            with self.subTest(key=key), self.assertRaises(p.ProbeError):
                p.view(row, 'key', 0)

    def test_terminal_full_page_is_drained_without_double_count(self):
        probe = self.probe()
        probe.pending.add('key')
        rows = [generation('key', 'completed', pieces=['x'] * 64),
                generation('key', 'completed', after=64, pieces=['尾'])]
        calls = []
        def call(method, path):
            calls.append(path)
            return rows.pop(0)
        probe.clients[0].call = call
        result = probe.complete('key', probe.clock())
        self.assertEqual(result['outputBytes'], 67)
        self.assertEqual(calls[-1], '/api/ai/web/generations/key?after=64')


class TransportContracts(unittest.TestCase):
    def client(self, data, status=200, cookie=None, failure=None):
        case = self
        class Connection:
            instances = []
            def __init__(self, host, port, **kwargs):
                case.assertEqual((host, port), ('127.0.0.1', 28444))
                self.status = status
                self.closed = False
                self.instances.append(self)
            def request(self, *args):
                if failure: raise failure
            def getresponse(self): return self
            def read(self, size): return data[:size]
            def getheader(self, name): return cookie
            def close(self): self.closed = True
        client = p.Client(p.Fixture.parse(declaration()), ssl.create_default_context(), Connection)
        return client, Connection

    def test_response_limit_redirect_malformed_json_and_tls_are_closed_and_classified(self):
        for data, status, failure, code in [(b'x' * 65537, 200, None, 'response-too-large'),
                (b'private-error-body', 302, None, 'unexpected-http-status'),
                (b'invalid', 200, None, 'invalid-json'),
                (b'{}', 200, ssl.SSLError('sensitive-detail'), 'tls-failed')]:
            client, connection = self.client(data, status, failure=failure)
            with self.subTest(code=code), self.assertRaises(p.ProbeError) as error:
                client.call('GET', '/api/ai/web/models')
            self.assertEqual(error.exception.code, code)
            self.assertNotIn('private-error-body', str(error.exception))
            self.assertNotIn('sensitive-detail', str(error.exception))
            self.assertTrue(connection.instances[0].closed)

    def test_default_cli_is_offline_not_a_passing_business_test_and_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config, output = root / 'fixture.json', root / 'report.json'
            config.write_text(json.dumps(declaration()), encoding='utf-8')
            with patch.object(p.ssl, 'create_default_context') as context, \
                    patch.object(p, 'Client', side_effect=AssertionError('network not allowed')), \
                    patch('sys.stdout', new=io.StringIO()):
                self.assertEqual(p.main(['--fixture', str(config), '--public-ca', str(root / 'public.crt'),
                                         '--output', str(output)]), 0)
                self.assertEqual(context.call_count, 1)
                report = json.loads(output.read_text(encoding='utf-8'))
                self.assertFalse(report['passed'])
                self.assertFalse(report['networkRequested'])
                with self.assertRaises(FileExistsError):
                    p.main(['--fixture', str(config), '--public-ca', str(root / 'public.crt'),
                            '--output', str(output), '--run'])

    def test_synthetic_registration_returns_only_valid_account_id(self):
        for account, accepted in [('27', True), (27, True), (True, False),
                                   ('9' * 40, False), (None, False)]:
            client = p.Client(p.Fixture.parse(declaration()), None)
            client.cookie = 'synthetic-cookie'
            client.call = lambda *args: {'csrfToken': 'synthetic-csrf', 'user': {'id': account}}
            if accepted:
                self.assertEqual(client.register('model'), 27)
            else:
                with self.assertRaises(p.ProbeError):
                    client.register('model')


if __name__ == '__main__':
    unittest.main()
