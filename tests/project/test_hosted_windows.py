"""Synthetic SDK archives only; no downloads, compilers or system changes."""
from copy import deepcopy
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import hosted_windows as hosted


class HostedWindows(unittest.TestCase):
    def setUp(self):
        base = ROOT / 'build-function3/hosted-windows-tests'
        base.mkdir(parents=True, exist_ok=True)
        self.root = Path(tempfile.mkdtemp(prefix='synthetic-', dir=base))

    def test_lock_rejects_source_version_digest_and_budget_changes(self):
        original = json.loads((ROOT / '.github/hosted-windows-dependencies.json').read_text())
        for field, value in (('url', 'https://unapproved.invalid/sdk'), ('version', 'latest'),
                             ('digest', '0' * 64), ('maximumExtractedBytes', 2**40)):
            lock = deepcopy(original)
            lock['packages']['boost'][field] = value
            path = self.root / (field + '.json')
            path.write_text(json.dumps(lock))
            with self.assertRaises(ValueError):
                hosted.load_lock(path)

    def test_local_execution_refused_before_download_or_directory_creation(self):
        with patch.dict(hosted.os.environ, {'GITHUB_ACTIONS': 'false'}), \
                patch.object(hosted, 'download') as download, patch.object(hosted.shutil, 'disk_usage') as disk:
            with self.assertRaisesRegex(RuntimeError, 'ephemeral'):
                hosted.provision({})
            download.assert_not_called()
            disk.assert_not_called()

    def response(self, body):
        response = io.BytesIO(body)
        response.headers = {'Content-Length': str(len(body))}
        response.geturl = lambda: 'https://api.nuget.org/synthetic'
        return response

    def row(self, body):
        return {'url': 'https://api.nuget.org/synthetic', 'version': 'synthetic', 'bytes': len(body),
                'algorithm': 'sha256', 'digest': hashlib.sha256(body).hexdigest(), 'license': 'synthetic'}

    def test_download_size_and_digest_checked_before_extraction(self):
        body = b'synthetic-archive'
        target = self.root / 'archive'
        self.assertTrue(hosted.download(self.row(body), target, lambda *a, **k: self.response(body))['verified'])
        row = self.row(body)
        row['digest'] = '0' * 64
        with self.assertRaisesRegex(ValueError, 'digest'):
            hosted.download(row, self.root / 'wrong-hash', lambda *a, **k: self.response(body))
        with self.assertRaisesRegex(ValueError, 'size'):
            hosted.download(self.row(body), self.root / 'oversized', lambda *a, **k: self.response(body + b'extra'))

    def test_existing_archive_is_preserved(self):
        target = self.root / 'preserve'
        target.write_bytes(b'old-artifact')
        with self.assertRaisesRegex(ValueError, 'already exists'):
            hosted.download(self.row(b'new'), target)
        self.assertEqual(target.read_bytes(), b'old-artifact')

    def test_redirect_cannot_leak_to_another_host_or_downgrade_https(self):
        for url in ('http://api.nuget.org/sdk', 'https://unapproved.invalid/sdk',
                    'https://api.nuget.org:444/sdk', 'https://user@api.nuget.org/sdk'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                hosted.approved_url(url)
        self.assertEqual(hosted.approved_url('https://release-assets.githubusercontent.com/file'),
                         'https://release-assets.githubusercontent.com/file')

    def test_zip_traversal_and_case_collision_rejected(self):
        for index, names in enumerate((['../escape.h'], ['build/native/include/A.h', 'build/native/include/a.h'])):
            archive = self.root / ('unsafe-' + str(index) + '.zip')
            with ZipFile(archive, 'x') as out:
                for name in names:
                    out.writestr(name, b'synthetic')
            with self.assertRaises(ValueError):
                hosted.extract_webview(archive, self.root / ('zip-' + str(index)), 1024)
        self.assertFalse((self.root / 'escape.h').exists())

    def test_zip_extracts_only_headers_loader_metadata_and_license(self):
        archive = self.root / 'sdk.zip'
        with ZipFile(archive, 'x') as out:
            out.writestr('build/native/include/WebView2.h', b'header')
            out.writestr('LICENSE.txt', b'license')
            out.writestr('tools/install.ps1', b'must-not-execute-or-extract')
        target = self.root / 'sdk'
        result = hosted.extract_webview(archive, target, 1024)
        self.assertEqual(result['files'], 2)
        self.assertFalse((target / 'tools').exists())

    def test_boost_links_and_extraction_budget_rejected(self):
        archive = self.root / 'linked.tar.gz'
        with tarfile.open(archive, 'w:gz') as out:
            link = tarfile.TarInfo('boost_1_92_0/boost/linked.hpp')
            link.type, link.linkname = tarfile.SYMTYPE, '../../outside'
            out.addfile(link)
        with self.assertRaisesRegex(ValueError, 'Linked'):
            hosted.extract_boost(archive, self.root / 'boost', 1024)
        with self.assertRaisesRegex(ValueError, 'bounds'):
            hosted.write_member(self.root, 'too-large.h', 3, io.BytesIO(b'abc'), {'names': set(), 'bytes': 0}, 2)
        self.assertFalse((self.root / 'too-large.h').exists())

    def test_boost_only_headers_and_license_are_selected(self):
        archive = self.root / 'boost.tar.gz'
        with tarfile.open(archive, 'w:gz') as out:
            for name in ('boost/beast.hpp', 'LICENSE_1_0.txt', 'bootstrap.bat'):
                info = tarfile.TarInfo('boost_1_92_0/' + name)
                info.size = 4
                out.addfile(info, io.BytesIO(b'test'))
        target = self.root / 'headers'
        result = hosted.extract_boost(archive, target, 1024)
        self.assertEqual(result['files'], 2)
        self.assertFalse((target / 'bootstrap.bat').exists())


if __name__ == '__main__':
    unittest.main()
