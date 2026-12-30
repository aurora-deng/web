"""Windows snapshot sharing violations are retryable, but remain deadline-bound."""
import importlib.util
import itertools
import json
import subprocess
import tempfile
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('desktop_process', ROOT / 'tests/client/desktop_process_test.py')
desktop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(desktop)


class SnapshotPoll(unittest.TestCase):
    def setUp(self):
        self.path = Mock()
        self.path.exists.return_value = True
        self.child = Mock(pid=42)
        self.child.poll.return_value = None

    def wait(self):
        with patch.object(desktop.time, 'monotonic', side_effect=itertools.count()), \
                patch.object(desktop.time, 'sleep'):
            return desktop.wait_state(self.path, self.child)

    def test_transient_sharing_violation_recovers_without_restarting_process(self):
        self.path.read_text.side_effect = [PermissionError('synthetic sharing violation'),
            json.dumps({'running': True, 'pid': 42})]
        self.assertEqual(self.wait()['pid'], 42)
        self.assertEqual(self.path.read_text.call_count, 2)

    def test_persistent_denial_still_fails_within_the_original_deadline(self):
        self.path.read_text.side_effect = PermissionError('synthetic persistent denial')
        with self.assertRaisesRegex(RuntimeError, 'timed out'):
            self.wait()
        self.assertLessEqual(self.path.read_text.call_count, 15)

    def test_old_process_snapshot_does_not_satisfy_readiness(self):
        self.path.read_text.side_effect = [json.dumps({'running': True, 'pid': 41}),
            json.dumps({'running': True, 'pid': 42})]
        self.assertEqual(self.wait()['pid'], 42)
        self.assertEqual(self.path.read_text.call_count, 2)

    def test_child_exit_is_not_hidden_by_retry(self):
        self.child.poll.return_value = 1
        with self.assertRaisesRegex(RuntimeError, 'exited'):
            self.wait()
        self.path.read_text.assert_not_called()

    def test_shutdown_timeout_keeps_deadline_and_matching_process_phase(self):
        self.child.wait.side_effect=subprocess.TimeoutExpired(['synthetic-private-argument'],8)
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder);(path/'shutdown-status.json').write_text(json.dumps({
                'schema':1,'pid':42,'sequence':3,'phase':'proxy-work-drain'}))
            report={}
            with self.assertRaisesRegex(RuntimeError,'proxy-work-drain') as caught:
                desktop.wait_shutdown(self.child,path,8,report,'isolated-profile')
        self.child.wait.assert_called_once_with(timeout=8)
        self.assertEqual(report['shutdownTimeout']['phase'],'proxy-work-drain')
        self.assertNotIn('private-argument',str(caught.exception))
        self.assertNotIn('private-argument',json.dumps(report))

    def test_shutdown_snapshot_rejects_other_process_and_unbounded_fields(self):
        self.child.wait.side_effect=subprocess.TimeoutExpired(['synthetic'],8)
        for value in ({'schema':1,'pid':41,'sequence':1,'phase':'proxy-work-drain'},
                      {'schema':1,'pid':42,'sequence':1,'phase':'synthetic/private/path'},
                      {'schema':1,'pid':42,'sequence':1,'phase':'synthetic-private-name'},
                      {'schema':True,'pid':42,'sequence':1,'phase':'proxy-work-drain'},
                      {'schema':1,'pid':42,'sequence':True,'phase':'proxy-work-drain'},
                      {'schema':1,'pid':42,'sequence':1,'phase':'x'*5000}):
            with self.subTest(value=value),tempfile.TemporaryDirectory() as folder:
                path=Path(folder);(path/'shutdown-status.json').write_text(json.dumps(value))
                report={}
                with self.assertRaisesRegex(RuntimeError,'phase=unavailable'):
                    desktop.wait_shutdown(self.child,path,8,report,'isolated-profile')
                self.assertEqual(report['shutdownTimeout']['phase'],'unavailable')
                self.assertNotIn('private/path',json.dumps(report))

    def test_normal_shutdown_does_not_read_diagnostic_files(self):
        self.child.wait.return_value=0
        self.child.returncode=0
        with patch.object(Path,'open',side_effect=AssertionError('No diagnostic read required')):
            report={};desktop.wait_shutdown(self.child,Path('fixture'),8,report,'isolated-profile')
        self.assertEqual(len(report['shutdownSamples']),1)
        self.assertTrue(report['shutdownSamples'][0]['cleanExit'])


if __name__ == '__main__':
    unittest.main()
