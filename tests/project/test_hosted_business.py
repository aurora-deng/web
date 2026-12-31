"""No installation: reject unsafe contexts, removals and changed package versions."""
import json
import hashlib
import io
import copy
import http.server
import threading
from contextlib import redirect_stdout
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

    def test_curl_recovery_uses_the_exact_approved_snapshot_without_changing_http2(self):
        self.assertEqual(hosted.CURL_ARCHIVE_MIRROR, 'https://snapshot.ubuntu.com/ubuntu/20261230T000000Z/')
        self.assertEqual(hosted.HTTP2_SNAPSHOT, 'https://snapshot.ubuntu.com/ubuntu/20260703T000000Z/')
        self.assertEqual(self.lock['curlSecurity']['version'], '8.5.0-2ubuntu10.18')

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
             patch.object(hosted, 'archived_curl', return_value=[]), \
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
        version=self.lock['curlSecurity']['version']
        archives=[{'package':name,'version':version,
                   'source':hosted.CURL_SOURCE+'pool/main/c/curl/'+name+'_'+version+'_amd64.deb'}
                  for name in ('libcurl4-openssl-dev','libcurl4t64','curl')]
        reviewed={**self.lock['packages'],**{row['package']:version for row in archives}}
        def fake_run(command, **kwargs):
            if command[0] == 'dpkg-query':
                return subprocess.CompletedProcess(command, 0, reviewed[command[-1]], '')
            return subprocess.CompletedProcess(command, 0, '', '')
        run = Mock(side_effect=fake_run)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            environment = {'GITHUB_ACTIONS':'true', 'RUNNER_ENVIRONMENT':'github-hosted',
                           'GITHUB_ENV':str(root/'job-env')}
            with patch.object(hosted, 'ROOT', root), patch.object(hosted, 'archived_http2', return_value={}), \
                 patch.object(hosted, 'archived_curl', return_value=archives), \
                 patch.dict(hosted.os.environ, environment), patch.object(hosted.sys, 'platform', 'linux'), \
                 patch.object(hosted.shutil, 'disk_usage', return_value=Mock(free=20*1024**3)), \
                 patch.object(Path, 'is_file', return_value=True), patch.object(hosted.os, 'access', return_value=True):
                hosted.provision(self.lock, run)
            calls = [call.args[0] for call in run.call_args_list if 'apt-get' in call.args[0]]
            self.assertEqual(len(calls), 2)
            for command in calls:
                self.assertIn('Dir::Cache::archives=' + str(root/'build-function3/approved-apt'), command)
                self.assertTrue(all(name+'='+version in command for name,version in self.lock['packages'].items()))
                self.assertIn('libcurl4t64='+version,command)
                self.assertIn('curl='+version,command)
                self.assertEqual(command.count('--with-source'),3)
                self.assertIn('--no-remove', command)

    def test_qualified_curl_dependency_drift_is_rejected_before_install(self):
        run=Mock(return_value=subprocess.CompletedProcess([],0,'Inst libcurl4t64:amd64 (99.0 Ubuntu [amd64])\n',''))
        with patch.object(hosted,'archived_http2',return_value={}),patch.object(hosted,'archived_curl',return_value=[]), \
             patch.dict(hosted.os.environ,{'GITHUB_ACTIONS':'true','RUNNER_ENVIRONMENT':'github-hosted'}), \
             patch.object(hosted.sys,'platform','linux'),patch.object(hosted.shutil,'disk_usage',return_value=Mock(free=20*1024**3)):
            with self.assertRaisesRegex(RuntimeError,'changed'):hosted.provision(self.lock,run)
        self.assertEqual(run.call_count,1)

    def test_insufficient_space_never_runs_apt(self):
        run=Mock()
        with patch.dict(hosted.os.environ, {'GITHUB_ACTIONS':'true','RUNNER_ENVIRONMENT':'github-hosted'}), \
             patch.object(hosted.sys,'platform','linux'), patch.object(hosted.shutil,'disk_usage',return_value=Mock(free=1)):
            with self.assertRaisesRegex(RuntimeError,'8 GiB'): hosted.provision(self.lock,run)
        run.assert_not_called()

    def curl_fixture(self, installed=False, bad_metadata=False):
        lock=copy.deepcopy(self.lock)
        body=b'synthetic approved binary'
        for row in lock['curlSecurity']['archives'].values():
            row.update(bytes=len(body),sha256=hashlib.sha256(body).hexdigest())
        def fake_run(command, **kwargs):
            if command[0]=='dpkg-query':
                self.assertEqual(command[-1],'curl')
                return subprocess.CompletedProcess(command,0 if installed else 1,'installed' if installed else '','')
            if command[0]=='apt-cache':
                package,version=command[-1].split('=',1)
                digest='0'*64 if bad_metadata else hashlib.sha256(body).hexdigest()
                text=(f'Package: {package}\nVersion: {version}\nArchitecture: amd64\n'
                      f'Filename: pool/main/c/curl/{package}_{version}_amd64.deb\n'
                      f'SHA256: {digest}\nSize: {len(body)}\n')
                return subprocess.CompletedProcess(command,0,text,'')
            self.assertEqual(command[0],'apt-get')
            self.assertIn('--error-on=any',command)
            self.assertNotIn('sudo',command)
            self.assertIn('Acquire::AllowInsecureRepositories=false',command)
            return subprocess.CompletedProcess(command,0,'','')
        def open_binary(url, **kwargs):
            response=io.BytesIO(body);response.geturl=lambda:url
            return response
        return lock,Mock(side_effect=fake_run),Mock(side_effect=open_binary)

    def test_curl_uses_signed_owned_lists_and_only_the_required_package_set(self):
        for installed in (False,True):
            lock,run,opener=self.curl_fixture(installed=installed)
            with tempfile.TemporaryDirectory() as directory,patch.object(Path,'is_file',return_value=True):
                cache=Path(directory)
                result=hosted.archived_curl(lock,cache,run,opener)
                expected={'libcurl4-openssl-dev','libcurl4t64'}|({'curl'} if installed else set())
                self.assertEqual({r['package'] for r in result},expected)
                self.assertEqual(len(list(cache.glob('*.deb'))),len(expected))
                self.assertTrue(all('Dir::State::lists='+str(cache/'curl-security/lists') in c.args[0]
                                    for c in run.call_args_list if c.args[0][0] in ('apt-get','apt-cache')))
                self.assertIn('signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg',
                              (cache/'curl-security/official.list').read_text())
                self.assertNotIn('trusted=yes',(cache/'curl-security/official.list').read_text())

    def test_failed_apt_signature_update_cannot_download_or_install(self):
        lock,_,opener=self.curl_fixture()
        run=Mock(side_effect=subprocess.CalledProcessError(100,['apt-get','update'],stderr='synthetic-private-output'))
        with tempfile.TemporaryDirectory() as directory,patch.object(Path,'is_file',return_value=True):
            with self.assertRaises(subprocess.CalledProcessError):
                hosted.archived_curl(lock,Path(directory),run,opener)
        self.assertEqual(run.call_count,1);opener.assert_not_called()

    def test_curl_signed_metadata_must_equal_the_reviewed_digest(self):
        lock,run,opener=self.curl_fixture(bad_metadata=True)
        with tempfile.TemporaryDirectory() as directory,patch.object(Path,'is_file',return_value=True):
            with self.assertRaisesRegex(RuntimeError,'signed APT metadata'):
                hosted.archived_curl(lock,Path(directory),run,opener)
            self.assertEqual(list(Path(directory).glob('*.deb')),[])
        opener.assert_not_called()

    def test_curl_redirect_or_corrupt_archive_never_becomes_an_install_source(self):
        for redirect in (False,True):
            lock,run,_=self.curl_fixture()
            def open_binary(url, **kwargs):
                response=io.BytesIO(b'synthetic approved binary' if redirect else b'corrupt')
                response.geturl=lambda:'https://unrelated.invalid/archive' if redirect else url
                return response
            with tempfile.TemporaryDirectory() as directory,patch.object(Path,'is_file',return_value=True):
                with self.assertRaises(RuntimeError):
                    hosted.archived_curl(lock,Path(directory),run,open_binary)
                self.assertEqual(list(Path(directory).glob('*.deb')),[])

    def test_curl_403_or_404_uses_only_the_identical_official_archive(self):
        for status in (403,404):
            lock,run,_=self.curl_fixture(installed=True)
            calls=[]
            def open_binary(url, **kwargs):
                calls.append(url)
                if url.startswith(hosted.CURL_SOURCE):
                    raise hosted.urllib.error.HTTPError(url,status,'fixed availability failure',{},None)
                self.assertTrue(url.startswith(hosted.CURL_ARCHIVE_MIRROR))
                response=io.BytesIO(b'synthetic approved binary');response.geturl=lambda:url
                return response
            with tempfile.TemporaryDirectory() as directory,patch.object(Path,'is_file',return_value=True):
                result=hosted.archived_curl(lock,Path(directory),run,open_binary)
                self.assertEqual(len(result),3);self.assertEqual(len(calls),6)
                self.assertEqual(len(list(Path(directory).glob('*.deb'))),3)
                for row in result:
                    self.assertEqual(row['primaryHttpStatus'],status)
                    self.assertEqual(row['source'],hosted.CURL_ARCHIVE_MIRROR+'pool/main/c/curl/'+row['package']+'_'+row['version']+'_amd64.deb')
                    self.assertEqual(row['sha256'],lock['curlSecurity']['archives'][row['package']]['sha256'])

    def test_curl_authentication_rate_limit_and_redirect_errors_never_use_a_mirror(self):
        for status in (401,429,500):
            lock,run,_=self.curl_fixture()
            def fail(url, **kwargs):raise hosted.urllib.error.HTTPError(url,status,'fixed failure',{},None)
            opener=Mock(side_effect=fail)
            with tempfile.TemporaryDirectory() as directory,patch.object(Path,'is_file',return_value=True):
                with self.assertRaises(hosted.urllib.error.HTTPError):hosted.archived_curl(lock,Path(directory),run,opener)
                self.assertEqual(list(Path(directory).glob('*.deb')),[])
            self.assertEqual(opener.call_count,1)
        lock,run,_=self.curl_fixture()
        opener=Mock(side_effect=hosted.urllib.error.HTTPError('https://unrelated.invalid/archive',403,'fixed redirect failure',{},None))
        with tempfile.TemporaryDirectory() as directory,patch.object(Path,'is_file',return_value=True):
            with self.assertRaises(hosted.urllib.error.HTTPError):hosted.archived_curl(lock,Path(directory),run,opener)
        self.assertEqual(opener.call_count,1)

    def test_curl_mirror_rejects_bad_bytes_and_never_tries_a_third_source(self):
        for mode in ('corrupt','redirect','denied'):
            lock,run,_=self.curl_fixture();calls=[]
            def open_binary(url, **kwargs):
                calls.append(url)
                if url.startswith(hosted.CURL_SOURCE) or mode=='denied':
                    raise hosted.urllib.error.HTTPError(url,403,'fixed availability failure',{},None)
                response=io.BytesIO(b'corrupt' if mode=='corrupt' else b'synthetic approved binary')
                response.geturl=lambda:'https://unrelated.invalid/archive' if mode=='redirect' else url
                return response
            with tempfile.TemporaryDirectory() as directory,patch.object(Path,'is_file',return_value=True):
                with self.assertRaises((RuntimeError,hosted.urllib.error.HTTPError)):
                    hosted.archived_curl(lock,Path(directory),run,open_binary)
                self.assertEqual(list(Path(directory).glob('*.deb')),[])
            self.assertEqual(len(calls),2)

    def test_real_http_redirect_is_rejected_before_the_second_request(self):
        requests=[]
        class Peer(http.server.BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_GET(self):
                requests.append(self.path)
                self.send_response(302)
                self.send_header('Location','http://127.0.0.1:'+str(self.server.server_port)+'/must-not-be-read')
                self.send_header('Content-Length','0');self.end_headers()
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Peer)
        worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
        try:
            with self.assertRaises(hosted.urllib.error.HTTPError) as failure:
                hosted.open_curl_archive('http://127.0.0.1:'+str(server.server_port)+'/owned-start',timeout=2)
            self.assertEqual(failure.exception.code,302)
            self.assertEqual(requests,['/owned-start'])
        finally:
            server.shutdown();server.server_close();worker.join(timeout=2)
        self.assertFalse(worker.is_alive())

    def test_unsafe_security_lock_is_refused_before_any_apt_operation(self):
        for change in ({'version':'unexpected'},{'archives':{}},
                       {'archives':{**self.lock['curlSecurity']['archives'],'curl':{'bytes':True,'sha256':'0'*64}}}):
            lock={**self.lock,'curlSecurity':{**self.lock['curlSecurity'],**change}}
            with patch.object(Path,'read_text',return_value=json.dumps(lock)):
                with self.assertRaises(ValueError):hosted.load_lock(Path('fixture'))

    def test_failure_evidence_keeps_stage_and_numeric_status_without_raw_secrets(self):
        errors=[subprocess.CalledProcessError(100,['synthetic-private-command'],output='synthetic-private-output'),
                subprocess.TimeoutExpired(['synthetic-private-command'],180,stderr='synthetic-private-output'),
                hosted.urllib.error.HTTPError('https://synthetic-private.invalid',404,'synthetic-private-output',{},None),
                RuntimeError('synthetic-private-output')]
        for error in errors:
            def fail(lock, checkpoint):
                checkpoint('apt-install');raise error
            with tempfile.TemporaryDirectory() as directory,patch.object(hosted,'ROOT',Path(directory)), \
                 patch.object(hosted,'load_lock',return_value=self.lock),patch.object(hosted,'provision',side_effect=fail), \
                 redirect_stdout(io.StringIO()) as output:
                status=hosted.main(['--install-approved'])
                report=json.loads((Path(directory)/'build-function3/hosted-business-preflight.json').read_text())
                self.assertEqual(status,1);self.assertFalse(report['passed'])
                self.assertEqual(report['stage'],'apt-install');self.assertTrue(report['installationAttempted'])
                self.assertNotIn('synthetic-private',output.getvalue())
                self.assertEqual(json.loads(output.getvalue()),report)

    def test_invalid_lock_is_recorded_before_provisioning(self):
        with tempfile.TemporaryDirectory() as directory,patch.object(hosted,'ROOT',Path(directory)), \
             patch.object(hosted,'load_lock',side_effect=ValueError('synthetic-private-lock')), \
             patch.object(hosted,'provision') as install,redirect_stdout(io.StringIO()) as output:
            self.assertEqual(hosted.main(['--install-approved']),1)
            report=json.loads(output.getvalue())
            self.assertFalse(report['installationAttempted']);self.assertEqual(report['stage'],'approved-lock')
            install.assert_not_called();self.assertNotIn('synthetic-private-lock',output.getvalue())


if __name__ == '__main__':
    unittest.main()
