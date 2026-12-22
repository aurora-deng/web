"""隔离启动器的本地安全与生命周期回归，不实际创建命名空间/数据库/推理服务。"""
import importlib.util
import io
import json
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('onnx_session_test_module', ROOT / 'scripts/function3/validation/onnx_business_session.py')
s = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = s
spec.loader.exec_module(s)


class SessionTests(unittest.TestCase):
    def setUp(self):
        # Windows不定义SIGKILL；这里只模拟Linux子进程状态，不发送真实信号。
        kill_signal = patch.object(s.signal, 'SIGKILL', 9, create=True)
        kill_signal.start()
        self.addCleanup(kill_signal.stop)
        base = ROOT / 'build-function3/onnx-session-unit'
        base.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=base)
        self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name).resolve()
        self.run = 'abcdef123456'

    def root(self):
        root = self.base / ('onnx-business-' + self.run)
        root.mkdir(mode=0o700)
        (root / 'owner.json').write_text(json.dumps({'schema': 1, 'run': self.run}))
        return root

    def args(self):
        return ['--run-id', self.run, '--source-sha', 'a' * 40,
                '--source-fingerprint', 'b' * 64, '--server-sha256', 'c' * 64,
                '--worker-sha256', 'd' * 64]

    def test_default_plan_cannot_start_processes_or_inspect_host_namespaces(self):
        output = io.StringIO()
        with patch.object(s, 'preflight', side_effect=AssertionError('no VM inspection')), \
                patch.object(s.subprocess, 'Popen', side_effect=AssertionError('no processes')), \
                patch.object(s.os, 'readlink', side_effect=AssertionError('no namespace reads')), \
                patch('sys.stdout', output):
            self.assertEqual(s.main(self.args()), 0)
        result = json.loads(output.getvalue())
        for key in ('networkRequested', 'servicesStarted', 'databaseWritten', 'modelQualityEvaluated'):
            self.assertIs(result[key], False)

    def test_malformed_identity_is_rejected_before_any_process(self):
        for args in (['--run-id', '../escape', *self.args()[2:]],
                     [*self.args()[:-1], 'not-a-digest']):
            with self.subTest(args=args), patch.object(s.subprocess, 'Popen') as child, self.assertRaises(s.SessionError):
                s.main(args)
            child.assert_not_called()

    def test_environment_never_enumerates_or_inherits_parent_values(self):
        class Guard(dict):
            def __iter__(self): raise AssertionError('environment enumeration')
            def items(self): raise AssertionError('environment enumeration')
            def __getitem__(self, key): raise AssertionError('environment read')
        with patch.object(s.os, 'environ', Guard()):
            env = s.environment(self.base)
        self.assertEqual(set(env), {'PATH', 'LANG', 'LC_ALL', 'LD_LIBRARY_PATH',
                                    'PGPASSFILE', 'PGSERVICEFILE', 'PGSYSCONFDIR'})
        self.assertTrue(env['PGPASSFILE'].endswith('/no-password') or env['PGPASSFILE'].endswith('\\no-password'))

    def boundary(self, *, net='net:[new]', user='user:[new]', mapping='1000 1000 1', interfaces='lo', uid=1000):
        proc = self.base / 'proc'
        (proc / 'self').mkdir(parents=True, exist_ok=True)
        (proc / 'net').mkdir(exist_ok=True)
        (proc / 'self/uid_map').write_text(mapping)
        (proc / 'net/dev').write_text('\n'.join(name + ': 0 0' for name in interfaces.split(',')))
        with patch.object(s.os, 'readlink', side_effect=[net, user]):
            return s.verify_boundary('net:[host]', 'user:[host]', proc=proc, uid=uid)

    def test_private_namespace_and_single_user_mapping_are_required(self):
        self.assertTrue(self.boundary()['onlyLoopbackInterface'])
        for options in ({'net': 'net:[host]'}, {'user': 'user:[host]'}, {'uid': 0},
                        {'mapping': '0 1000 1'}, {'mapping': '1000 1000 2'}, {'interfaces': 'lo,eth0'}):
            with self.subTest(options=options), self.assertRaises(s.SessionError):
                self.boundary(**options)

    def test_existing_directory_identity_and_wrong_marker_are_checked(self):
        root = self.root()
        uid = root.stat().st_uid
        with patch.object(s.os, 'geteuid', return_value=uid, create=True):
            self.assertEqual(s.owned_directory(self.base, self.run), root)
            (root / 'owner.json').write_text('{"schema":1,"run":"foreign"}')
            with self.assertRaises(s.SessionError):
                s.owned_directory(self.base, self.run)

    def test_cleanup_refuses_live_children_and_preserves_receipt_outside_runtime(self):
        root = self.root()
        runtime = root / 'runtime'
        runtime.mkdir()
        (runtime / 'synthetic-only').write_text('fixture')
        receipt = root / 'report.json'
        receipt.write_text('{"passed":false}')
        with patch.object(s.os, 'geteuid', return_value=root.stat().st_uid, create=True):
            self.assertFalse(s.cleanup_runtime(self.base, self.run, False))
            self.assertTrue(runtime.exists())
            self.assertTrue(s.cleanup_runtime(self.base, self.run, True))
        self.assertFalse(runtime.exists())
        self.assertEqual(receipt.read_text(), '{"passed":false}')

    def test_cleanup_rejects_runtime_symlink_before_recursive_delete(self):
        root = self.root()
        (root / 'runtime').mkdir()
        original = Path.is_symlink
        def fake(path):
            return path == root / 'runtime' or original(path)
        with patch.object(s.os, 'geteuid', return_value=root.stat().st_uid, create=True), \
                patch.object(Path, 'is_symlink', fake), patch.object(s.shutil, 'rmtree') as remove:
            with self.assertRaises(s.SessionError):
                s.cleanup_runtime(self.base, self.run, True)
            remove.assert_not_called()

    def fake_child(self, timeout=False):
        class Child:
            pid = 123
            status = None
            signals = []
            def poll(self): return self.status
            def send_signal(self, value): self.signals.append(value)
            def wait(self, timeout):
                if self.status is None and timeout == 10 and fail_timeout:
                    raise subprocess.TimeoutExpired('owned', timeout)
                self.status = 0
                return 0
            def kill(self): self.signals.append(signal.SIGKILL); self.status = -9
        fail_timeout = timeout
        return Child()

    def test_normal_shutdown_checks_identity_and_uses_postgres_fast_stop(self):
        child = self.fake_child()
        manager = s.Children(self.base)
        manager.children = [(child, 'ticks', 'postgres')]
        with patch.object(manager, 'identity') as identity:
            self.assertTrue(manager.stop())
        identity.assert_called_once_with(child, 'ticks')
        self.assertEqual(child.signals, [signal.SIGINT])

    def test_forced_stop_cannot_be_claimed_as_clean_shutdown(self):
        child = self.fake_child(timeout=True)
        manager = s.Children(self.base)
        manager.children = [(child, 'ticks', 'worker')]
        with patch.object(manager, 'identity'):
            self.assertFalse(manager.stop())
        self.assertEqual(child.signals, [signal.SIGTERM, signal.SIGKILL])

    def test_identity_mismatch_never_sends_signal(self):
        child = self.fake_child()
        manager = s.Children(self.base)
        manager.children = [(child, 'ticks', 'worker')]
        with patch.object(manager, 'identity', side_effect=s.SessionError('child-identity-mismatch')):
            self.assertFalse(manager.stop())
        self.assertEqual(child.signals, [])

    def test_identity_checks_executable_as_well_as_process_start_ticks(self):
        child = self.fake_child()
        fields = ['S'] + ['0'] * 18 + ['12345']
        for observed_ticks, observed_binary, accepted in [('12345', '/owned/worker', True),
                ('67890', '/owned/worker', False), ('12345', '/different/worker', False)]:
            fields[19] = observed_ticks
            with patch.object(Path, 'read_text', return_value='123 (worker name) ' + ' '.join(fields)), \
                    patch.object(s.os, 'readlink', return_value=observed_binary):
                if accepted:
                    s.Children.identity(child, ('12345', '/owned/worker'))
                else:
                    with self.assertRaises(s.SessionError):
                        s.Children.identity(child, ('12345', '/owned/worker'))

    def test_deadline_prevents_further_work(self):
        manager = s.Children(self.base)
        manager.deadline = 0
        with self.assertRaisesRegex(s.SessionError, 'session-deadline'):
            manager.check()

    def test_namespace_denial_cannot_start_database_or_worker(self):
        root = self.root()
        args = SimpleNamespace(run_id=self.run, parent_net='net:[host]', parent_user='user:[host]')
        with patch.object(s, 'SCRATCH', self.base), \
                patch.object(s.os, 'geteuid', return_value=root.stat().st_uid, create=True), \
                patch.object(s, 'verify_boundary', side_effect=s.SessionError('namespace-isolation-not-established')), \
                patch.object(s, 'Children', side_effect=AssertionError('no processes')):
            self.assertEqual(s.inner(args), 1)
        report = json.loads((root / 'report.json').read_text(encoding='utf-8'))
        self.assertFalse(report['passed'])
        self.assertEqual(report['failure']['code'], 'namespace-isolation-not-established')
        self.assertFalse(report['originalServicesControlled'])
        self.assertTrue(report['cleanupComplete'])

    def test_root_cannot_run_preflight(self):
        with patch.object(s.sys, 'platform', 'linux'), \
                patch.object(s.os, 'geteuid', return_value=0, create=True), \
                patch.object(s.subprocess, 'Popen') as spawn:
            with self.assertRaisesRegex(s.SessionError, 'unprivileged-linux-required'):
                s.preflight(SimpleNamespace())
        spawn.assert_not_called()

    def test_outer_timeout_only_signals_owned_group_and_reports_incomplete_session(self):
        root = self.root()
        child = self.fake_child()
        child.wait = lambda timeout: (_ for _ in ()).throw(subprocess.TimeoutExpired('owned', timeout)) if timeout != 10 else 1
        child.terminate = lambda: child.signals.append(signal.SIGTERM)
        with patch.object(s, 'preflight'), patch.object(s, 'owned_directory', return_value=root), \
                patch.object(s.os, 'umask'), patch.object(s.os, 'readlink', side_effect=['net:[host]', 'user:[host]']), \
                patch.object(s.subprocess, 'Popen', return_value=child) as spawn, \
                patch.object(s.os, 'killpg', create=True) as kill, patch('sys.stdout', io.StringIO()):
            self.assertEqual(s.main([*self.args(), '--run']), 1)
        kill.assert_called_once_with(child.pid, signal.SIGKILL)
        command = spawn.call_args.args[0]
        self.assertIn('--net', command)
        self.assertIn('--map-current-user', command)
        self.assertNotIn('--map-root-user', command)
        self.assertTrue(spawn.call_args.kwargs['start_new_session'])


if __name__ == '__main__':
    unittest.main()
