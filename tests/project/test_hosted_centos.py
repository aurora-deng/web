"""Read-only image inspection contracts; Docker is never invoked by these tests."""
from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import hosted_centos as hosted


def inventory():
    return 'machine\tx86_64\nglibc-version\tglibc 2.34\n' + ''.join(
        name + '\tmissing\t-\n' for name in hosted.PACKAGES)


class HostedCentos(unittest.TestCase):
    def test_successful_inspection_does_not_claim_build_or_application_abi(self):
        result = hosted.parse_inventory(inventory())
        self.assertFalse(result['buildReady'])
        self.assertIn('gcc-c++', result['missing'])
        self.assertEqual(result['glibc'], '2.34')

    def test_identity_incomplete_and_duplicate_metadata_fail(self):
        for data in (inventory().replace('glibc 2.34', 'glibc 2.39'),
                     inventory().splitlines()[0], inventory() + 'glibc\t1.0\tLGPL\n'):
            with self.assertRaises(ValueError):
                hosted.parse_inventory(data)

    def test_local_execution_refused_before_docker_or_disk_access(self):
        with patch.dict(hosted.os.environ, {'GITHUB_ACTIONS': 'false'}), \
                patch.object(hosted.shutil, 'which') as which:
            with self.assertRaisesRegex(RuntimeError, 'ephemeral'):
                hosted.inspect({})
            which.assert_not_called()

    def execute(self, *, timeout=False, matching_owner=False):
        calls, owner = [], {}
        def run(args, **kw):
            calls.append(args)
            if args[1:3] == ['image', 'inspect']:
                return SimpleNamespace(stdout=json.dumps([{'RepoDigests': [hosted.IMAGE], 'Architecture': 'amd64',
                    'Os': 'linux', 'Size': 200 * 1024**2}]), returncode=0)
            if args[1] == 'run':
                owner['name'] = args[args.index('--name')+1]
                owner['label'] = args[args.index('--label')+1].split('=',1)[1]
                if timeout:
                    raise subprocess.TimeoutExpired(args, 60)
                return SimpleNamespace(stdout=inventory(), returncode=0)
            if args[1] == 'inspect':
                return SimpleNamespace(stdout=owner.get('label', '') if matching_owner else 'not-owned',
                                       returncode=0)
            return SimpleNamespace(stdout='', returncode=0)
        with patch.dict(hosted.os.environ, {'GITHUB_ACTIONS': 'true', 'RUNNER_ENVIRONMENT': 'github-hosted'}), \
                patch.object(hosted.sys, 'platform', 'linux'), patch.object(hosted.shutil, 'which', return_value='/fixture/docker'), \
                patch.object(hosted.shutil, 'disk_usage', return_value=SimpleNamespace(free=8*1024**3)):
            if timeout:
                with self.assertRaises(subprocess.TimeoutExpired):
                    hosted.inspect({'image': hosted.IMAGE}, run)
            else:
                self.assertTrue(hosted.inspect({'image': hosted.IMAGE}, run)['inspectionCompleted'])
        return calls, owner

    def test_container_is_nonroot_readonly_offline_and_has_no_host_mounts(self):
        calls, _ = self.execute()
        command = next(args for args in calls if args[1] == 'run')
        for flag in ('--read-only', '--network=none', '--cap-drop=ALL', '--security-opt=no-new-privileges'):
            self.assertIn(flag, command)
        self.assertEqual(command[command.index('--user')+1], '65534:65534')
        self.assertFalse(any(flag in command for flag in ('--privileged', '--mount', '-v', '-e')))
        self.assertFalse(any(args[1:3] == ['rm', '-f'] for args in calls))

    def test_timeout_removes_only_the_exact_label_verified_owned_container(self):
        calls, owner = self.execute(timeout=True, matching_owner=True)
        self.assertEqual(next(args for args in calls if args[1:3] == ['rm', '-f'])[-1], owner['name'])
        calls, _ = self.execute(timeout=True, matching_owner=False)
        self.assertFalse(any(args[1:3] == ['rm', '-f'] for args in calls))


if __name__ == '__main__':
    unittest.main()
