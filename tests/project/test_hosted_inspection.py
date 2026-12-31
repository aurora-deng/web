"""Synthetic archives only; no real SDK downloads, imports or browser launches."""
import base64
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import hosted_inspection as sdk


class InspectionSdk(unittest.TestCase):
    def test_local_or_self_hosted_refused_before_any_file_or_network_probe(self):
        with patch.dict(sdk.os.environ, {'GITHUB_ACTIONS': 'true', 'RUNNER_ENVIRONMENT': 'self-hosted'}), \
             patch.object(sdk, 'download') as download, patch.object(sdk.shutil, 'disk_usage') as disk:
            with self.assertRaises(RuntimeError): sdk.provision({})
        download.assert_not_called(); disk.assert_not_called()

    def response(self, data, url=sdk.URL, length=None):
        value = io.BytesIO(data)
        value.geturl = lambda: url
        value.headers = {'Content-Length': str(len(data)) if length is None else length}
        return value

    def test_fixed_digest_is_required_before_extraction(self):
        data = b'synthetic SDK archive'
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / 'sdk.tgz'
            with patch.object(sdk, 'DIGEST', base64.b64encode(hashlib.sha512(data).digest()).decode()):
                result = sdk.download(target, lambda *a, **k: self.response(data))
            self.assertTrue(result['verified'])
            self.assertEqual(target.read_bytes(), data)
            with self.assertRaisesRegex(ValueError, 'digest'):
                sdk.download(Path(folder) / 'wrong', lambda *a, **k: self.response(data))

    def test_size_redirect_and_existing_file_are_refused(self):
        for url, length in [(sdk.URL, str(sdk.MAX_DOWNLOAD + 1)), ('https://unapproved.invalid/sdk', '1')]:
            with tempfile.TemporaryDirectory() as folder:
                with self.assertRaises(ValueError):
                    sdk.download(Path(folder) / 'sdk', lambda *a, **k: self.response(b'x', url, length))
                self.assertFalse((Path(folder) / 'sdk').exists())
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / 'old'; target.write_bytes(b'old')
            with self.assertRaises(FileExistsError): sdk.download(target, lambda *a, **k: self.response(b'x'))
            self.assertEqual(target.read_bytes(), b'old')

    def archive(self, folder, entries):
        path = Path(folder) / 'fixture.tgz'
        with tarfile.open(path, 'w:gz') as archive:
            for name, body, kind in entries:
                item = tarfile.TarInfo(name); item.type = kind; item.size = len(body)
                if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE): item.linkname = 'outside'
                archive.addfile(item, io.BytesIO(body))
        return path

    def files(self, changes=None):
        metadata = {'name': 'playwright-core', 'version': sdk.VERSION, 'license': 'Apache-2.0'}
        metadata.update(changes or {})
        return [('package/package.json', json.dumps(metadata).encode(), tarfile.REGTYPE),
                *[('package/' + name, b'synthetic', tarfile.REGTYPE) for name in ('index.js', 'LICENSE', 'NOTICE')]]

    def unpack(self, entries, passes=False):
        with tempfile.TemporaryDirectory() as folder:
            archive = self.archive(folder, entries)
            target = Path(folder) / 'output'; target.mkdir()
            with patch.object(sdk, 'EXPECTED_FILES', len(entries)), \
                 patch.object(sdk, 'EXPECTED_BYTES', sum(len(row[1]) for row in entries)):
                if passes: return sdk.extract(archive, target)
                with self.assertRaises((ValueError, OSError)): sdk.extract(archive, target)

    def test_only_reviewed_file_set_and_metadata_can_be_loaded(self):
        self.assertEqual(self.unpack(self.files(), True)['files'], 4)
        for change in ({'version': 'latest'}, {'license': 'unknown'}, {'scripts': {'install': 'never execute'}},
                       {'dependencies': {'unexpected': '1'}}):
            self.unpack(self.files(change))

    def test_links_traversal_wrong_roots_case_collisions_and_special_entries_refused(self):
        for name, kind in [('../outside', tarfile.REGTYPE), ('other/file', tarfile.REGTYPE),
                           ('package/link', tarfile.SYMTYPE), ('package/link', tarfile.LNKTYPE),
                           ('package/pipe', tarfile.FIFOTYPE), ('package/CON.js', tarfile.REGTYPE)]:
            self.unpack(self.files() + [(name, b'', kind)])
        self.unpack(self.files() + [('package/INDEX.JS', b'collision', tarfile.REGTYPE)])

    def test_missing_or_changed_file_counts_and_total_size_fail(self):
        with tempfile.TemporaryDirectory() as folder:
            archive = self.archive(folder, self.files())
            with self.assertRaises(ValueError): sdk.extract(archive, Path(folder) / 'output')

    def test_redirect_handler_refuses_followup(self):
        self.assertIsNone(sdk.NoRedirect().redirect_request(None, None, 302, '', {}, 'https://unapproved.invalid'))


if __name__ == '__main__': unittest.main()
