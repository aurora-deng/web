"""Budget breaches stop only the guard's own process group."""
from pathlib import Path
import signal
import sys
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import ci_resource_guard as guard


class ResourceGuard(unittest.TestCase):
    def test_bad_baseline_never_starts_a_process(self):
        with patch.object(guard.subprocess, 'Popen') as spawn:
            with self.assertRaises(ValueError): guard.run_guarded(['fixture'], 0)
            spawn.assert_not_called()

    def test_budget_breach_interrupts_owned_group_and_waits_for_cleanup(self):
        child=Mock(pid=321)
        child.poll.return_value=None
        with patch.object(guard.subprocess,'Popen',return_value=child), \
             patch.object(guard.shutil,'disk_usage',return_value=Mock(free=1)), patch.object(guard.os,'killpg',create=True) as kill:
            with self.assertRaisesRegex(RuntimeError,'8 GiB'): guard.run_guarded(['fixture'],guard.BUDGET+2)
        kill.assert_called_once_with(321,signal.SIGINT)
        child.wait.assert_called_once_with(timeout=15)

    def test_successful_command_does_not_signal_other_processes(self):
        child=Mock(returncode=0)
        child.poll.return_value=0
        with patch.object(guard.subprocess,'Popen',return_value=child), patch.object(guard.os,'killpg',create=True) as kill:
            self.assertEqual(guard.run_guarded(['fixture'],guard.BUDGET),0)
        kill.assert_not_called()


if __name__ == '__main__':
    unittest.main()
