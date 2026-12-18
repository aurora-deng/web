"""Portable release boundaries: synthetic fixtures only, no executable launched."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import struct
import unittest
from zipfile import ZipFile
from copy import deepcopy
from unittest.mock import patch
import os

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/client'))
spec = importlib.util.spec_from_file_location('desktop_package', ROOT / 'scripts/client/package_desktop.py')
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)
import verify_desktop
from desktop_identity import CONTRACTS, client_version, runtime_files


class DesktopPackage(unittest.TestCase):
    def setUp(self):
        base = ROOT / 'build-client/package-checks'
        base.mkdir(parents=True, exist_ok=True)
        self.root = Path(tempfile.mkdtemp(prefix='synthetic-', dir=base))
        self.stage = self.root / 'stage'
        names = ['nebula_companion.exe', 'run_desktop.py', 'WebView2Loader.dll',
                 'WebView2-LICENSE.txt', 'ocr_attachment.ps1', 'browser-runtime/BossAdapter.js',
                 *['mcp-runtime/' + name for name in package.RUNTIME_FILES],
                 *['runtime-licenses/' + name for name in ('GCC-COPYING.RUNTIME', 'GCC-COPYING3', 'SOURCE.json')],
                 *['browser-runtime/RecruitmentExtension/' + name for name in package.EXTENSION_FILES],
                 'frontend/phase11/index.html']
        for name in names:
            path = self.stage / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b'synthetic-not-executed')
        (self.stage / 'frontend/phase11/asset-manifest.json').write_text('{"version":"synthetic"}')
        (self.stage / 'browser-runtime/RecruitmentExtension/manifest.json').write_text('{"version":"3.28.1"}')
        self.archive = self.root / 'release.zip'

    def build(self):
        return package.package(self.stage, self.stage / 'nebula_companion.exe', self.archive, 'a' * 40)

    def test_only_runtime_files_are_included_with_verifiable_hashes(self):
        private = self.stage / 'private'
        private.mkdir()
        (private / 'credentials.json').write_text('synthetic-private-excluded')
        result = self.build()
        self.assertTrue(result['verified'])
        with ZipFile(self.archive) as archive:
            self.assertFalse(any('private' in name for name in archive.namelist()))
            manifest = json.loads(archive.read('release-manifest.json'))
            self.assertEqual(manifest['revision'], 'a' * 40)
            for name, digest in manifest['files'].items():
                self.assertEqual(package.sha256(archive.read(name)), digest)

    def test_private_frontend_resource_is_rejected(self):
        (self.stage / 'frontend/phase11/settings.local.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'Private or hidden'):
            self.build()
        self.assertFalse(self.archive.exists())

    def test_embedded_local_user_path_is_rejected_before_archive_creation(self):
        (self.stage / 'nebula_companion.exe').write_bytes('C:\\Users\\synthetic\\project'.encode('utf-16-le'))
        with self.assertRaisesRegex(ValueError, 'local user path'):
            self.build()
        self.assertFalse(self.archive.exists())

    def test_existing_archive_is_never_overwritten(self):
        self.archive.write_bytes(b'preserve-existing')
        with self.assertRaisesRegex(ValueError, 'already exists'):
            self.build()
        self.assertEqual(self.archive.read_bytes(), b'preserve-existing')

    def test_only_equivalent_python_source_newlines_are_accepted(self):
        source = b'import json\nprint("synthetic")\n'
        self.assertTrue(verify_desktop.reviewed_launcher_matches(source.replace(b'\n', b'\r\n'), source))
        self.assertFalse(verify_desktop.reviewed_launcher_matches(source + b'print("unreviewed")\n', source))
        self.assertFalse(verify_desktop.reviewed_launcher_matches(b'\xef\xbb\xbf' + source, source))
        self.assertFalse(verify_desktop.reviewed_launcher_matches(b'\xff' + source, source))


class CandidatePackage(DesktopPackage):
    def setUp(self):
        super().setUp()
        pe = bytearray(128)
        pe[:2] = b'MZ'
        struct.pack_into('<I', pe, 60, 64)
        pe[64:68] = b'PE\x00\x00'
        struct.pack_into('<H', pe, 68, 0x8664)
        for name in ('nebula_companion.exe', 'WebView2Loader.dll'):
            (self.stage / name).write_bytes(pe)
        files = runtime_files(self.stage, self.stage / 'nebula_companion.exe')
        self.receipt = {'schema': 1, 'revision': 'a' * 40, 'version': client_version(),
            'platform': 'windows-x64', 'configuration': 'release', 'sourceClean': True,
            'sourceUnchanged': True, 'contractsPassed': True,
            'contracts': [{'name': name, 'passed': True} for name in sorted(CONTRACTS)],
            'frontendVersion': 'synthetic', 'extensionVersion': '3.28.1',
            'files': {name: package.sha256(body) for name, body in files.items()}}

    def build(self):
        return package.package(self.stage, self.stage / 'nebula_companion.exe', self.archive,
                               'a' * 40, self.receipt)

    def rewrite_zip(self, transform):
        with ZipFile(self.archive) as source:
            payload = {name: source.read(name) for name in source.namelist()}
        rewritten = self.root / 'tampered.zip'
        with ZipFile(rewritten, 'x') as output:
            for name, body in transform(payload).items():
                output.writestr(name, body)
        return rewritten

    def test_candidate_has_receipt_and_independent_archive_verification(self):
        result = self.build()
        report = verify_desktop.verify(self.archive, 'a' * 40)
        self.assertTrue(report['candidateEvidence'])
        self.assertEqual(report['archiveSha256'], result['sha256'])
        self.assertFalse(report['freshExtraction'])
        self.assertFalse(report['desktopStarted'])
        self.assertTrue(self.archive.with_suffix('.zip.sha256').is_file())

    def test_missing_failed_duplicate_or_stale_contract_evidence_rejected(self):
        original = deepcopy(self.receipt)
        mutations = [lambda r: r['contracts'].pop(),
                     lambda r: r['contracts'][0].update(passed=False),
                     lambda r: r['contracts'].append(r['contracts'][0]),
                     lambda r: r.update(revision='b' * 40),
                     lambda r: r.update(sourceClean=False),
                     lambda r: r.update(sourceUnchanged=False)]
        for mutate in mutations:
            self.receipt = deepcopy(original)
            mutate(self.receipt)
            with self.assertRaises(ValueError):
                self.build()
            self.assertFalse(self.archive.exists())

    def test_runtime_modified_after_tests_cannot_be_packaged(self):
        (self.stage / 'browser-runtime/BossAdapter.js').write_bytes(b'changed-after-validation')
        with self.assertRaisesRegex(ValueError, 'differs from the tested'):
            self.build()

    def test_tampering_and_unlisted_files_fail_before_extraction(self):
        self.build()
        changed = self.rewrite_zip(lambda files: {**files, 'nebula_companion.exe': b'changed'})
        destination = self.root / 'must-not-be-created'
        with self.assertRaisesRegex(ValueError, 'hash mismatch'):
            verify_desktop.verify(changed, 'a' * 40, destination)
        self.assertFalse(destination.exists())

    def test_traversal_and_windows_case_collisions_are_rejected(self):
        self.build()
        for name in ('../escape.txt', 'C:/escape.txt', 'folder\\escape.txt', 'CON.txt',
                     'NEBULA_COMPANION.EXE'):
            with self.subTest(name=name):
                target = self.root / ('case-' + str(len(list(self.root.glob('case-*')))) + '.zip')
                with ZipFile(self.archive) as source, ZipFile(target, 'x') as output:
                    for info in source.infolist():
                        output.writestr(info, source.read(info.filename))
                    output.writestr(name, b'not-allowed')
                with self.assertRaises(ValueError):
                    verify_desktop.verify(target, 'a' * 40)

    def test_expected_source_revision_and_machine_are_enforced(self):
        self.build()
        with self.assertRaisesRegex(ValueError, 'identity'):
            verify_desktop.verify(self.archive, 'b' * 40)
        self.assertFalse(verify_desktop.pe_x64(b'not-a-PE'))
        wrong_machine = bytearray((self.stage / 'nebula_companion.exe').read_bytes())
        struct.pack_into('<H', wrong_machine, 68, 0x14c)
        self.assertFalse(verify_desktop.pe_x64(wrong_machine))

    def test_existing_extract_directory_and_files_are_preserved(self):
        self.build()
        destination = self.root / 'preserve'
        destination.mkdir()
        (destination / 'draft.txt').write_text('existing-data')
        with self.assertRaisesRegex(ValueError, 'new directory'):
            verify_desktop.verify(self.archive, 'a' * 40, destination)
        self.assertEqual((destination / 'draft.txt').read_text(), 'existing-data')

    @unittest.skipUnless(os.name == 'nt', 'Windows launcher path checks require an existing Python .exe')
    def test_fresh_extraction_checks_reviewed_launcher_without_executing_package_code(self):
        launcher = self.stage / 'run_desktop.py'
        launcher.write_bytes((ROOT / 'scripts/client/run_desktop.py').read_bytes())
        self.receipt['files']['run_desktop.py'] = package.sha256(launcher.read_bytes())
        self.build()
        destination = self.root / 'new-extraction'
        result = verify_desktop.verify(self.archive, 'a' * 40, destination)
        self.assertTrue(result['freshExtraction'])
        self.assertTrue(result['launcherChecked'])
        self.assertFalse(result['desktopStarted'])
        self.assertFalse((destination / 'unused-private-data').exists())

    def test_unreviewed_launcher_is_not_executed_during_extraction(self):
        self.build()
        with patch.object(verify_desktop.launcher, 'build_command') as command:
            with self.assertRaisesRegex(ValueError, 'Packaged launcher differs'):
                verify_desktop.verify(self.archive, 'a' * 40, self.root / 'unreviewed-launcher')
            command.assert_not_called()

    def test_legacy_requires_opt_in_and_never_gains_candidate_evidence(self):
        package.package(self.stage, self.stage / 'nebula_companion.exe', self.archive, 'a' * 40)
        with self.assertRaisesRegex(ValueError, 'schema'):
            verify_desktop.verify(self.archive, 'a' * 40)
        self.assertFalse(verify_desktop.verify(self.archive, 'a' * 40, allow_legacy=True)['candidateEvidence'])

    def test_older_v2_without_lifecycle_gate_is_readable_but_not_publishable(self):
        self.build()
        def downgrade(files):
            manifest = json.loads(files['release-manifest.json'])
            manifest['requiredGates'] = manifest['requiredGates'][:3]
            return {**files, 'release-manifest.json': json.dumps(manifest).encode('utf-8')}
        older = self.rewrite_zip(downgrade)
        with self.assertRaisesRegex(ValueError, 'evidence contract'):
            verify_desktop.verify(older, 'a' * 40)
        self.assertFalse(verify_desktop.verify(older, 'a' * 40, allow_legacy=True)['candidateEvidence'])


if __name__ == '__main__':
    unittest.main()
