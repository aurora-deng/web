"""Windows snapshot sharing violations are retryable, but remain deadline-bound."""
import importlib.util
import itertools
import json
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


if __name__ == '__main__':
    unittest.main()
