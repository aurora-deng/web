"""No installation: reject unsafe contexts, removals and changed package versions."""
import json
import hashlib
import io
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import hosted_business as hosted


class HostedBusiness(unittest.TestCase):
    def setUp(self):
        self.lock = hosted.load_lock(ROOT / '.github/hosted-linux-dependencies.json')

    def test_only_reviewed_packages_and_toolchain_can_be_selected(self):
        self.assertEqual(set(self.lock['packages']), hosted.EXPECTED)
        for change in ({'postgresPrefix':'/unrelated'}, {'packages': {'other':'1.0'}},
                       {'runner':'self-hosted'}, {'minimumFreeBytes':1}):
            with self.subTest(change=change), patch.object(Path, 'read_text', return_value=json.dumps({**self.lock, **change})):
                with self.assertRaises(ValueError): hosted.load_lock(Path('fixture'))

    def test_local_and_self_hosted_installation_are_refused(self):
        for env in ({}, {'GITHUB_ACTIONS':'true','RUNNER_ENVIRONMENT':'self-hosted'}):
            run = Mock()
            with patch.dict(hosted.os.environ, env, clear=True), patch.object(hosted.sys, 'platform', 'linux'):
                with self.assertRaises(RuntimeError): hosted.provision(self.lock, run)
            run.assert_not_called()

    def test_package_removal_is_not_accepted(self):
        with self.assertRaises(ValueError): hosted.transaction('Remv unrelated [1.0]\n')
        self.assertEqual(hosted.transaction('Inst libsodium-dev (1.0.18-1ubuntu0.24.04.1 Ubuntu [amd64])\n'),
                         [{'package':'libsodium-dev','version':'1.0.18-1ubuntu0.24.04.1'}])

    def test_changed_candidate_stops_before_privileged_install(self):
        run = Mock(return_value=subprocess.CompletedProcess([],0,'Inst libsodium-dev (99.0 Ubuntu [amd64])\n',''))
        with patch.object(hosted, 'archived_http2', return_value={}), \
             patch.dict(hosted.os.environ, {'GITHUB_ACTIONS':'true','RUNNER_ENVIRONMENT':'github-hosted'}), \
             patch.object(hosted.sys,'platform','linux'), patch.object(hosted.shutil,'disk_usage',return_value=Mock(free=20*1024**3)):
            with self.assertRaisesRegex(RuntimeError,'changed'): hosted.provision(self.lock,run)
        self.assertEqual(run.call_count,1)
        self.assertEqual(run.call_args.args[0][0:2], ['apt-get','--simulate'])

    def test_archive_must_match_signed_metadata_before_it_is_written(self):
        data = b'fixture archive'
        version = self.lock['packages']['libnghttp2-dev']
        filename = 'pool/main/n/nghttp2/libnghttp2-dev_' + version + '_amd64.deb'
        metadata = ('Package: libnghttp2-dev\nVersion: ' + version + '\nArchitecture: amd64\n'
                    'Filename: ' + filename + '\nSize: ' + str(len(data)) + '\nSHA256: '
                    + hashlib.sha256(data).hexdigest() + '\n')
        run = Mock(return_value=subprocess.CompletedProcess([], 0, metadata, ''))
        for body, url, passes in ((data, hosted.HTTP2_SNAPSHOT + filename, True),
                                  (b'changed', hosted.HTTP2_SNAPSHOT + filename, False),
                                  (data, 'https://unrelated.invalid/archive', False)):
            response = io.BytesIO(body)
            response.geturl = lambda: url
            with tempfile.TemporaryDirectory() as directory:
                target = Path(directory) / 'fixture.deb'
                if passes:
                    result = hosted.archived_http2(self.lock, target, run, Mock(return_value=response))
                    self.assertEqual(result['bytes'], len(data))
                    self.assertEqual(target.read_bytes(), data)
                else:
                    with self.assertRaises(RuntimeError):
                        hosted.archived_http2(self.lock, target, run, Mock(return_value=response))
                    self.assertFalse(target.exists())

    def test_missing_signed_archive_metadata_never_downloads(self):
        run = Mock(return_value=subprocess.CompletedProcess([], 0, '', ''))
        opener = Mock()
        with self.assertRaises(RuntimeError):
            hosted.archived_http2(self.lock, Path('unused.deb'), run, opener)
        opener.assert_not_called()

    def test_slow_index_read_keeps_a_deadline_and_never_downloads_after_timeout(self):
        def delayed_index(command, **kwargs):
            self.assertEqual(command[:2], ['apt-cache', 'show'])
            self.assertGreaterEqual(kwargs['timeout'], 30)
            self.assertLessEqual(kwargs['timeout'], 60)
            raise subprocess.TimeoutExpired(command, kwargs['timeout'])
        opener = Mock()
        with self.assertRaises(subprocess.TimeoutExpired):
            hosted.archived_http2(self.lock, Path('unused.deb'), delayed_index, opener)
        opener.assert_not_called()

    def test_installer_uses_verified_cache_and_keeps_every_version_pin(self):
        def fake_run(command, **kwargs):
            if command[0] == 'dpkg-query':
                return subprocess.CompletedProcess(command, 0, self.lock['packages'][command[-1]], '')
            return subprocess.CompletedProcess(command, 0, '', '')
        run = Mock(side_effect=fake_run)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            environment = {'GITHUB_ACTIONS':'true', 'RUNNER_ENVIRONMENT':'github-hosted',
                           'GITHUB_ENV':str(root/'job-env')}
            with patch.object(hosted, 'ROOT', root), patch.object(hosted, 'archived_http2', return_value={}), \
                 patch.dict(hosted.os.environ, environment), patch.object(hosted.sys, 'platform', 'linux'), \
                 patch.object(hosted.shutil, 'disk_usage', return_value=Mock(free=20*1024**3)), \
                 patch.object(Path, 'is_file', return_value=True), patch.object(hosted.os, 'access', return_value=True):
                hosted.provision(self.lock, run)
            calls = [call.args[0] for call in run.call_args_list if 'apt-get' in call.args[0]]
            self.assertEqual(len(calls), 2)
            for command in calls:
                self.assertIn('Dir::Cache::archives=' + str(root/'build-function3/approved-apt'), command)
                self.assertTrue(all(name+'='+version in command for name,version in self.lock['packages'].items()))
                self.assertIn('--no-remove', command)

    def test_insufficient_space_never_runs_apt(self):
        run=Mock()
        with patch.dict(hosted.os.environ, {'GITHUB_ACTIONS':'true','RUNNER_ENVIRONMENT':'github-hosted'}), \
             patch.object(hosted.sys,'platform','linux'), patch.object(hosted.shutil,'disk_usage',return_value=Mock(free=1)):
            with self.assertRaisesRegex(RuntimeError,'8 GiB'): hosted.provision(self.lock,run)
        run.assert_not_called()


if __name__ == '__main__':
    unittest.main()
