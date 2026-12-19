"""Offline rejection-path checks; no Docker, RPM, network or installation is used."""
from copy import deepcopy
import base64
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import tarfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import centos_provision as provision
import hosted_centos_build as hosted
import centos_business as business


class CentosDependencyGate(unittest.TestCase):
    def setUp(self):
        self.lock = hosted.load_lock(ROOT / '.github/hosted-centos-dependencies.json')
        self.row = {'name': 'libsodium', 'version': '1.0.18-9.el9', 'arch': 'x86_64',
                    'repository': 'epel', 'downloadBytes': 100, 'installedBytes': 200, 'license': 'ISC'}

    def test_local_execution_refused_before_any_docker_or_disk_access(self):
        with patch.dict(hosted.os.environ, {'GITHUB_ACTIONS': 'false'}), \
             patch.object(hosted.shutil, 'disk_usage') as disk:
            with self.assertRaisesRegex(RuntimeError, 'ephemeral'):
                hosted.execute({}, ROOT / 'unused', {})
            disk.assert_not_called()

    def test_provision_container_receives_no_source_mounts_or_secrets(self):
        args = hosted.container_command(self.lock, 'fixture', 'owned')
        self.assertIn('--cap-drop=ALL', args)
        self.assertIn('--security-opt=no-new-privileges', args)
        self.assertEqual(args[-4:], [hosted.IMAGE, '/usr/bin/python3', '-u', '-'])
        self.assertFalse(any(x in args for x in ('--privileged', '-v', '--mount', '--pid=host', '--network=host')))
        self.assertEqual([x for x in args if x.startswith('--env=')], ['--env=NEBULA_HOSTED_CENTOS_APPROVED=true'])

    def test_exact_owner_label_is_required_before_cleanup(self):
        from unittest.mock import Mock
        for owner in ('other-owner', 'expected-owner'):
            run = Mock(return_value=SimpleNamespace(returncode=0, stdout=owner))
            hosted.remove_owned('exact-container', 'expected-owner', run)
            removals = [call.args[0] for call in run.call_args_list if call.args[0][1:3] == ['rm', '-f']]
            self.assertEqual(removals, [['docker', 'rm', '-f', 'exact-container']] if owner == 'expected-owner' else [])

    def test_replacements_unknown_origins_architectures_and_versions_are_refused(self):
        provision.validate_transaction([self.row], [], self.lock)
        with self.assertRaisesRegex(ValueError, 'replace or remove'):
            provision.validate_transaction([self.row], ['glibc'], self.lock)
        for change in ({'repository': 'unknown'}, {'arch': 'i686'}, {'version': '1.0.22-1.el9'},
                       {'name': 'unapproved-epel-tool'}, {'license': ''}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                provision.validate_transaction([{**self.row, **change}], [], self.lock)

    def test_download_and_expanded_budgets_are_enforced_before_install(self):
        for change in ({'downloadBytes': 1024**3}, {'installedBytes': 3*1024**3+1}):
            with self.assertRaisesRegex(ValueError, 'budget'):
                provision.validate_transaction([{**self.row, **change}], [], self.lock)
        for value in (-1, float('nan'), True):
            with self.assertRaisesRegex(ValueError, 'invalid sizes'):
                provision.validate_transaction([{**self.row, 'downloadBytes': value}], [], self.lock)

    def test_lock_pin_drift_is_refused(self):
        base = ROOT / 'build-function3/centos-lock-tests'; base.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as temporary:
            path = Path(temporary) / 'lock.json'
            for change in ('package', 'image', 'budget', 'curl'):
                row = deepcopy(self.lock)
                if change == 'package': row['packages']['redis'] = '7.2.17-1.el9'
                if change == 'image': row['image'] = 'centos:latest'
                if change == 'budget': row['maximumDownloadBytes'] += 1
                if change == 'curl': row['curl']['sha256'] = '0'*64
                path.write_text(json.dumps(row))
                with self.subTest(change=change), self.assertRaises(ValueError): hosted.load_lock(path)

    def test_public_key_fingerprint_and_secret_key_rejection(self):
        packet = b'\x04' + b'synthetic-public-packet'
        def armor(tag):
            raw = bytes([0xc0 | tag, len(packet)]) + packet
            return b'-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n' + base64.b64encode(raw) + b'\n-----END PGP PUBLIC KEY BLOCK-----\n'
        expected = hashlib.sha1(b'\x99' + len(packet).to_bytes(2, 'big') + packet).hexdigest().upper()
        self.assertEqual(provision.key_fingerprint(armor(6)), expected)
        with self.assertRaisesRegex(ValueError, 'Secret keys'):
            provision.key_fingerprint(armor(5))

    def test_redirects_refuse_credentials_http_and_unrelated_hosts(self):
        for url in ('http://dl.fedoraproject.org/key', 'https://token@github.com/file',
                    'https://github.com.evil.example/file', 'https://github.com:444/file'):
            with self.subTest(url=url), self.assertRaises(ValueError): provision.approved_url(url)

    def test_snapshot_excludes_credentials_private_notes_and_data(self):
        for name in ('backend/agent/auth.json','config/service.env.local','client/data.sqlite','config/tls.key',
                     '.git/config','docs/private.local.md','models/private.onnx'):
            self.assertFalse(hosted.snapshot_path(name),name)
        for name in ('CMakeLists.txt','backend/agent/catalog.json','scripts/project/build_stamp.py',
                     'examples/reliable_websocket_consumer.py','benchmarks/phase15_business_benchmark.py'):
            self.assertTrue(hosted.snapshot_path(name),name)
        for name in ('examples/accounts.local.json','benchmarks/results.csv','benchmarks/private.db','examples/photo.png'):
            self.assertFalse(hosted.snapshot_path(name),name)

    def test_snapshot_requires_actual_acceptance_imports_before_archive_or_build(self):
        sources = ['CMakeLists.txt', 'examples/reliable_websocket_consumer.py',
                   'benchmarks/phase15_business_benchmark.py', 'benchmarks/phase15_aggregate.py', 'config/service.env.local']
        selected = hosted.snapshot_selection(sources)
        self.assertIn('examples/reliable_websocket_consumer.py', selected)
        self.assertIn('benchmarks/phase15_business_benchmark.py', selected)
        self.assertNotIn('config/service.env.local', selected)
        for missing in hosted.REQUIRED_TEST_SOURCES:
            with self.subTest(missing=missing), self.assertRaisesRegex(ValueError, 'acceptance sources'):
                hosted.snapshot_selection([name for name in sources if name != missing])

    def test_isolated_snapshot_runs_the_real_python_acceptance_dependencies(self):
        names = [*sorted(hosted.REQUIRED_TEST_SOURCES), 'tests/python/reliable_websocket_consumer_test.py',
                 'tests/phase11/integration/business_benchmark_tools.py']
        selected = hosted.snapshot_selection(names)
        base = ROOT/'build-function3/centos-snapshot-regression';base.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as temporary:
            root = Path(temporary)
            for name in selected:
                target = root/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes((ROOT/name).read_bytes())
            for name in names[-2:]:
                result = hosted.subprocess.run([sys.executable,'-I',str(root/name)],cwd=root,
                    capture_output=True,text=True,timeout=30)
                self.assertEqual(result.returncode,0,result.stdout+result.stderr)

    def test_business_container_is_offline_nonroot_and_does_not_forward_environment(self):
        args=hosted.business_command('sha256:'+'a'*64,'fixture','owner','b'*40)
        for flag in ('--network=none','--user=65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges'):
            self.assertIn(flag,args)
        self.assertFalse(any(flag in args for flag in ('--privileged','--mount','-v','--network=host')))
        self.assertEqual(len([s for s in args if s.startswith('--env=')]),2)

    def test_archive_links_traversal_and_oversize_are_refused(self):
        base=ROOT/'build-function3/centos-archive-tests';base.mkdir(parents=True,exist_ok=True)
        for index,(name,kind,size) in enumerate((('../outside',tarfile.REGTYPE,1),('link',tarfile.SYMTYPE,0),
                                                ('safe',tarfile.REGTYPE,11))):
            with tempfile.TemporaryDirectory(dir=base) as temporary:
                root=Path(temporary);archive=root/'input.tar'
                with tarfile.open(archive,'w') as bundle:
                    item=tarfile.TarInfo(name);item.type=kind;item.size=size
                    if kind==tarfile.SYMTYPE:item.linkname='../outside'
                    bundle.addfile(item,io.BytesIO(b'x'*size) if size else None)
                with self.subTest(index=index),self.assertRaises(ValueError):
                    business.extract_owned(archive,root/'extracted',maximum=10)

    def test_failure_summary_keeps_test_names_but_redacts_credentials_and_paths(self):
        base=ROOT/'build-function3/centos-diagnostics';base.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as temporary:
            root=Path(temporary);log=root/'business.log'
            log.write_text('Could NOT find an optional library\nRuntimeError: host=/private/socket user=private_name dbname=private_db\n'
                           'ValueError: token=private-token\nFileNotFoundError: /home/private_name/source.cpp\n')
            (root/'ctest.xml').write_text('<testsuite><testcase name="required_case"><failure>private-token</failure></testcase></testsuite>')
            result=business.failure_summary(log,root)
            self.assertEqual(result['failedTests'],['required_case'])
            encoded=json.dumps(result)
            for private in ('private_name','private_db','private-token','/home/','optional library'):
                self.assertNotIn(private,encoded)
            self.assertIn('source.cpp',encoded)

    def test_runtime_license_companions_must_have_the_identical_source_rpm(self):
        origin='gcc-11.5.0-17.el9.src.rpm'
        installed={'libstdc++':origin,'gcc':origin,'gcc-c++':origin,'other-gcc':'gcc-12.0.0-1.el9.src.rpm'}
        self.assertEqual(business.license_owners('libstdc++',origin,installed),['libstdc++','gcc','gcc-c++'])
        with self.assertRaises(ValueError):business.license_owners('libstdc++','gcc-12.0.0-1.el9.src.rpm',installed)
        with self.assertRaises(ValueError):business.license_owners('libstdc++','(none)',{'libstdc++':'(none)'})

    def test_rpm_license_flags_include_runtime_exception_and_exclude_configuration(self):
        metadata=('/usr/share/licenses/gcc/COPYING3\t128\n/usr/share/doc/gcc/COPYING.RUNTIME\t2\n'
                  '/etc/private.key\t128\n/usr/share/doc/gcc/README\t2\n/usr/share/licenses/gcc/settings\t1\n')
        self.assertEqual(business.license_paths(metadata),['/usr/share/licenses/gcc/COPYING3',
                                                          '/usr/share/doc/gcc/COPYING.RUNTIME'])


if __name__ == '__main__':
    unittest.main()
