"""Portable release boundaries: synthetic fixtures only, no executable launched."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/client'))
spec = importlib.util.spec_from_file_location('desktop_package', ROOT / 'scripts/client/package_desktop.py')
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)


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


if __name__ == '__main__':
    unittest.main()
