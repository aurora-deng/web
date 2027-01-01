"""Hosted dependency checks fail promptly and never expose configured locations."""
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import hosted_preflight as hosted


class HostedPreflight(unittest.TestCase):
    def test_missing_native_sdk_is_a_block_not_a_successful_skipped_test(self):
        with patch.object(hosted.shutil, 'which', return_value=None):
            result = hosted.collect('native', {})
        self.assertFalse(result['passed'])
        self.assertIn('onnx-sdk-root', result['missing'])
        self.assertFalse(result['installsDependencies'])
        self.assertFalse(result['servicesStarted'])
        self.assertFalse(result['selfHostedRunnerRequired'])
        self.assertEqual(result['prerequisiteStates']['onnx-sdk-root'], 'not-configured')
        self.assertEqual(result['prerequisiteStates']['postgres-runtime-tools'], 'not-configured')

    def test_native_distinguishes_unconfigured_missing_and_present_without_echoing_paths(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'include').mkdir()
            (root / 'lib').mkdir()
            cache = root / 'native.cmake'
            cache.write_text('fixture only; not executed')
            env = {'WEB_CI_ONNX_ROOT': str(root), 'WEB_CI_SHERPA_ROOT': str(root / 'missing'),
                   'NATIVE_CACHE': str(cache), 'PG_PREFIX': str(root / 'postgres')}
            with patch.object(hosted.shutil, 'which', return_value=None):
                result = hosted.collect('native', env)
            self.assertEqual(result['prerequisiteStates']['onnx-sdk-root'], 'present')
            self.assertEqual(result['prerequisiteStates']['sherpa-sdk-root'], 'missing')
            self.assertEqual(result['prerequisiteStates']['rocketmq-sdk-root'], 'not-configured')
            self.assertEqual(result['prerequisiteStates']['postgres-runtime-tools'], 'missing')
            self.assertNotIn(str(root), json.dumps(result))
            self.assertFalse(result['installsDependencies'])
            self.assertIsInstance(result['resources']['freeDiskBytes'], int)

    def test_fleet_requires_all_real_protocol_libraries(self):
        with patch.object(hosted.sys, 'platform', 'linux'), patch.object(hosted.shutil, 'which', return_value='/fixture/tool'), \
                patch.object(hosted.subprocess, 'run') as command:
            command.return_value.returncode = 0
            self.assertTrue(hosted.collect('fleet', {})['passed'])
            self.assertEqual([call.args[0][-1] for call in command.call_args_list], ['grpc++', 'protobuf', 'sqlite3'])
            command.return_value.returncode = 1
            self.assertFalse(hosted.collect('fleet', {})['passed'])

    def test_native_runner_checks_disk_and_tools_without_assuming_installed_sdks(self):
        usage = SimpleNamespace(free=10 * 1024**3)
        with patch.object(hosted.sys, 'platform', 'linux'), patch.object(hosted.shutil, 'which', return_value='/fixture/tool'), \
                patch.object(hosted.shutil, 'disk_usage', return_value=usage), patch.object(hosted.subprocess, 'run') as command:
            result = hosted.collect('native-runner', {})
        self.assertTrue(result['passed'])
        self.assertTrue(result['checks']['docker'])
        self.assertEqual(result['prerequisiteStates'], {})
        command.assert_not_called()

    def test_windows_explicit_roots_do_not_leak_in_result(self):
        env = {'WEB_CI_BOOST_ROOT': '/private/fixture/boost', 'WEB_CI_WEBVIEW2_SDK_ROOT': '/private/fixture/sdk'}
        with patch.object(hosted.shutil, 'which', return_value=None):
            result = hosted.collect('windows', env)
        self.assertFalse(result['passed'])
        self.assertNotIn('/private', json.dumps(result))

    def test_local_execution_refused_before_any_preflight(self):
        with patch.dict(hosted.os.environ, {'GITHUB_ACTIONS': 'false'}), \
                patch.object(hosted.sys, 'argv', ['hosted_preflight.py', '--lane', 'fleet', '--output', 'unused.json']), \
                patch.object(hosted, 'collect') as collect:
            with self.assertRaises(SystemExit):
                hosted.main()
            collect.assert_not_called()


if __name__ == '__main__':
    unittest.main()
