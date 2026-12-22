"""跨Python版本的Windows文件名防护；仅合成名称，不访问用户资料。"""
import importlib.util
from pathlib import Path, PureWindowsPath
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'client/yantu/runtime'))
import data_guard
import library_sources

spec = importlib.util.spec_from_file_location('filename_guard_server', ROOT / 'client/yantu/runtime/server.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class WindowsNames(unittest.TestCase):
    def test_reserved_names_case_extensions_and_dos_device_digits(self):
        for value in ('CON', 'nul.txt', 'AUX.pdf', 'prn', 'COM1', 'lpt9.doc',
                      'COM¹.txt', 'LPT².doc', 'COM³', 'CON .txt', 'CONIN$', 'CONOUT$'):
            with self.subTest(value=value):
                self.assertTrue(data_guard.is_reserved_windows_name(value))
                self.assertFalse(server.valid_file_id(value))
                self.assertFalse(library_sources._valid_id(value))
                self.assertFalse(library_sources._component(value))

    def test_valid_ids_and_filenames_remain_usable(self):
        for value in ('fixture-1', 'note_123.pdf', '.hidden-file', 'COM10', 'LPT0', 'normal.CON'):
            with self.subTest(value=value):
                self.assertFalse(data_guard.is_reserved_windows_name(value))
                self.assertTrue(server.valid_file_id(value))
                self.assertTrue(library_sources._valid_id(value))
                self.assertTrue(library_sources._component(value))
        self.assertTrue(library_sources._component('学习资料.pdf'))

    def test_path_escape_trailing_dots_and_illegal_characters_still_rejected(self):
        for value in ('', '.', '..', '../fixture', 'a/b', 'a\\b', 'C:fixture',
                      'fixture.', 'fixture ', 'nul:stream', 'a?b', 'a\x00b'):
            with self.subTest(value=value):
                self.assertFalse(server.valid_file_id(value))
                self.assertFalse(library_sources._valid_id(value))
                self.assertFalse(library_sources._component(value))

    def test_removal_of_pathlib_method_does_not_change_guard_behavior(self):
        with patch.object(PureWindowsPath, 'is_reserved', None, create=True):
            self.assertTrue(server.valid_file_id('fixture.pdf'))
            self.assertFalse(server.valid_file_id('NUL.pdf'))
            self.assertTrue(library_sources._component('资料.pdf'))
            self.assertFalse(library_sources._component('COM1.pdf'))

    def test_external_reference_rejects_reserved_ids_and_display_names(self):
        info = {'id': 'fixture', 'name': '资料.pdf', 'type': 'application/pdf',
                'size': 10, 'sha256': 'a' * 64, 'storage': 'resource-library', 'included': False}
        self.assertEqual(data_guard.validate_resource_reference('fixture', info)['id'], 'fixture')
        for identity, row in [('NUL', {**info, 'id': 'NUL'}), ('fixture', {**info, 'name': 'CON.pdf'})]:
            with self.assertRaises(ValueError):
                data_guard.validate_resource_reference(identity, row)


if __name__ == '__main__':
    unittest.main()
