"""Hosted inventory parses only package/version metadata and never installs software."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import hosted_dependencies as hosted


class HostedDependencies(unittest.TestCase):
    def test_installed_and_candidate_versions_remain_distinct(self):
        record = hosted.package_record('fixture', 'installed\t1.2.3-1\n', '  Candidate: 1.2.4-1\n')
        self.assertEqual(record, {'name': 'fixture', 'installed': '1.2.3-1', 'candidate': '1.2.4-1'})

    def test_missing_and_removed_packages_are_not_installed(self):
        for state in ('', 'config-files\t1.2.3', 'not-installed\t1.2.3'):
            with self.subTest(state=state):
                record = hosted.package_record('fixture', state, '  Candidate: (none)\n')
                self.assertIsNone(record['installed'])
                self.assertIsNone(record['candidate'])

    def test_inventory_contains_no_paths_or_shell_commands(self):
        def fake(args):
            if args[0] == 'dpkg-query': return 0, 'installed\t1.2.3'
            if args[0] == 'apt-cache': return 0, '  Candidate: 1.2.4\n'
            return 0, 'version 3.4.5\nprivate diagnostic /home/user\n'
        with patch.object(hosted.shutil, 'which', return_value='/private/tool'), patch.object(hosted, 'command', side_effect=fake) as run:
            result = hosted.collect('linux')
        self.assertTrue(result['linuxBusinessDependenciesReady'])
        self.assertFalse(result['installsDependencies'])
        import json
        self.assertNotIn('/private', json.dumps(result))
        self.assertNotIn('/home', json.dumps(result))
        self.assertEqual({call.args[0][0] for call in run.call_args_list}, {'/private/tool', 'dpkg-query', 'apt-cache'})

    def test_missing_prerequisite_does_not_claim_business_readiness(self):
        with patch.object(hosted.shutil, 'which', return_value=None), patch.object(hosted, 'command', return_value=(1, '')):
            self.assertFalse(hosted.collect('linux')['linuxBusinessDependenciesReady'])

    def test_v_prefixed_node_version_retains_the_major_number(self):
        with patch.object(hosted.shutil, 'which', return_value='/fixture/tool'), patch.object(hosted, 'command', return_value=(0, 'v22.23.5\n')):
            self.assertEqual(hosted.collect('win32')['tools']['node']['version'], '22.23.5')

    def test_local_execution_is_refused_before_collecting(self):
        with patch.dict(hosted.os.environ, {'GITHUB_ACTIONS': 'false'}), patch.object(hosted, 'collect') as collect:
            with self.assertRaises(SystemExit): hosted.main()
            collect.assert_not_called()


if __name__ == '__main__':
    unittest.main()
