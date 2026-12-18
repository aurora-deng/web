import importlib.util
import hashlib
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('source_inventory',ROOT/'scripts/project/source_guard.py')
inventory=importlib.util.module_from_spec(spec);spec.loader.exec_module(inventory)
spec=importlib.util.spec_from_file_location('build_stamp',ROOT/'scripts/project/build_stamp.py')
stamp=importlib.util.module_from_spec(spec);spec.loader.exec_module(stamp)
class Inventory(unittest.TestCase):
    def test_explicit_snapshot_sha_is_checked_and_cannot_override_a_checkout(self):
        with patch.object(stamp.subprocess, 'check_output', side_effect=FileNotFoundError):
            self.assertEqual(stamp.public_revision({'NEBULA_SOURCE_REVISION': 'a'*40}), 'a'*12)
            self.assertEqual(stamp.public_revision({}), 'source-snapshot')
            with self.assertRaises(ValueError): stamp.public_revision({'NEBULA_SOURCE_REVISION': 'short'})
        with patch.object(stamp.subprocess, 'check_output', return_value='b'*40):
            with self.assertRaises(ValueError): stamp.public_revision({'NEBULA_SOURCE_REVISION': 'a'*40})
            self.assertEqual(stamp.public_revision({}), 'b'*12)
    def test_linux_archive_normalizes_shell_line_endings_and_hashes_archived_bytes(self):
        base = ROOT / 'build-function3/inventory-contract'
        base.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as folder:
            root = Path(folder)
            archive_path = root / 'source.tar.gz'
            entries = {'supervisor.sh': b'#!/bin/bash\r\nset -eu\r\n', 'README.md': b'notes\r\n'}
            for name, data in entries.items():
                (root / name).write_bytes(data)
            with patch.object(inventory, 'ROOT', root):
                hashes = inventory.archive_sources(archive_path, entries)
            with tarfile.open(archive_path) as archive:
                for name, original in entries.items():
                    expected = original.replace(b'\r\n', b'\n') if name.endswith('.sh') else original
                    self.assertEqual(archive.extractfile(name).read(), expected)
                    self.assertEqual(hashes[name], hashlib.sha256(expected).hexdigest())
                    self.assertEqual((root / name).read_bytes(), original)

    def test_build_stamp_uses_latest_contiguous_migration(self):
        base=ROOT/'build-function3/inventory-contract';base.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as folder:
            root=Path(folder);migrations=root/'backend/application/storage/postgres/migrations'
            migrations.mkdir(parents=True)
            for number in (1,2,3):
                (migrations/f'{number:03d}_fixture.sql').write_text('-- fixture\n')
            with patch.object(stamp,'ROOT',root):
                self.assertEqual(stamp.required_migration(),3)
                (migrations/'003_duplicate.sql').write_text('-- duplicate\n')
                with self.assertRaises(ValueError):stamp.required_migration()
                (migrations/'003_duplicate.sql').unlink()
                (migrations/'002_fixture.sql').unlink()
                with self.assertRaises(ValueError):stamp.required_migration()

    def test_build_fingerprint_uses_portable_case_and_newline_order(self):
        base=ROOT/'build-function3/inventory-contract';base.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as folder:
            root=Path(folder)
            # B precedes a in the canonical manifest, regardless of host Path rules.
            entries=[('CMakeLists.txt',b'cmake\n'),('backend/B.cpp',b'B\n'),
                     ('backend/a.cpp',b'a\n'),('backend/operations.def',b'fixed catalog\n'),
                     ('cmake/GrpcTlsCompatibility.cmake',b'guard\n'),('main.cpp',b'main\n')]
            for name,data in entries:
                p=root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data.replace(b'\n',b'\r\n'))
            expected=hashlib.sha256(b''.join(name.encode()+b'\0'+data for name,data in entries)).hexdigest()
            with patch.object(stamp,'ROOT',root):self.assertEqual(stamp.fingerprint(),expected)
    def test_cmake_guard_changes_binary_source_fingerprint(self):
        base=ROOT/'build-function3/inventory-contract';base.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as folder:
            root=Path(folder);(root/'main.cpp').write_text('main');(root/'CMakeLists.txt').write_text('cmake')
            guard=root/'cmake/GrpcTlsCompatibility.cmake';guard.parent.mkdir();guard.write_text('guard v1')
            with patch.object(stamp,'ROOT',root):
                before=stamp.fingerprint();guard.write_text('guard v2');self.assertNotEqual(before,stamp.fingerprint())
    def test_public_build_scripts_and_workflow_included_private_outputs_excluded(self):
        base=(ROOT/'build-function3/inventory-contract').resolve();assert base.is_relative_to(ROOT.resolve());base.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as folder:
            root=Path(folder)
            names=['scripts/project/build_stamp.py','.github/workflows/ci.yml','.gitignore','.env.example','.env.production','build-release/generated.cpp','artifacts/run.json','models/private.txt','docs/database/accounts.local.md','secret.key','main.cpp']
            for name in names:
                p=root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_text('fixture')
            with patch.object(inventory,'ROOT',root),patch.object(inventory.subprocess,'check_output',return_value=('\0'.join(names)+'\0').encode()):
                self.assertEqual(set(inventory.names()),{'scripts/project/build_stamp.py','.github/workflows/ci.yml','.gitignore','.env.example','main.cpp'})
if __name__=='__main__':unittest.main()
