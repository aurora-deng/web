"""Synthetic candidate and executable discovery checks; no network or child programs."""
import hashlib
import contextlib
import ctypes
import importlib.util
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests/client'))
import mcp_desktop_e2e as gate
import mcp_lifecycle_fixture as lifecycle
import mcp_document_fixture as documents
import mcp_inspection_fixture as inspection
import mcp_public_page_e2e as public_page
from desktop_identity import CONTRACTS


class McpCandidateGate(unittest.TestCase):
    def setUp(self):
        base = ROOT / 'build-client/mcp-gate-tests'
        base.mkdir(parents=True, exist_ok=True)
        self.root = Path(tempfile.mkdtemp(prefix='fixture-', dir=base))
        self.stage = self.root / 'stage'
        self.stage.mkdir()
        self.binary = self.stage / 'nebula_companion.exe'
        self.binary.write_bytes(b'synthetic executable; never run')
        self.frontend = self.stage / 'frontend/phase11'
        self.frontend.mkdir(parents=True)
        self.receipt = self.root / 'receipt.json'
        self.revision = 'a' * 40
        self.data = {
            'schema': 1, 'revision': self.revision, 'platform': 'windows-x64',
            'configuration': 'release', 'sourceClean': True, 'sourceUnchanged': True,
            'contractsPassed': True, 'contracts': [{'name': name, 'passed': True} for name in sorted(CONTRACTS)],
            'frontendVersion': 'fixture', 'extensionVersion': 'fixture',
            'files': {name: hashlib.sha256(body).hexdigest() for name, body in self.resources().items()},
        }
        self.write_receipt()

    def resources(self):
        return {'nebula_companion.exe': self.binary.read_bytes(),
                'frontend/phase11/asset-manifest.json': b'{"version":"fixture"}',
                'browser-runtime/RecruitmentExtension/manifest.json': b'{"version":"fixture"}'}

    def test_browser_sdk_path_is_bound_to_the_task_directory_before_program_discovery(self):
        with patch.object(inspection.shutil, 'which') as which:
            with self.assertRaises(ValueError): inspection.configuration(self.root / 'unreviewed-sdk.js')
        which.assert_not_called()

    def test_public_page_summary_keeps_only_counts_and_digest(self):
        secret_fixture = 'SYNTHETIC_PUBLIC_BODY_DO_NOT_RETAIN'
        receipt = {'result': {'structuredContent': {'source_url': public_page.URL, 'text': secret_fixture,
                   'policy': {'robots_checked': True, 'training_approved': False}}}}
        result = public_page.summarize(receipt)
        self.assertTrue(result['passed'])
        self.assertEqual(result['textCharacters'], len(secret_fixture))
        self.assertNotIn(secret_fixture, json.dumps(result))
        self.assertFalse(result['bodyRetained'])

    def test_public_page_summary_refuses_failed_or_unapproved_receipts(self):
        for value in ({'result': {'isError': True}}, {'result': {'structuredContent': {'source_url': 'https://unapproved.invalid'}}},
                      {'error': {'message': 'synthetic-only'}}):
            with self.assertRaises(ValueError): public_page.summarize(value)

    def test_public_page_failure_category_never_copies_arbitrary_error_text(self):
        for text, expected in [('页面状态 403，未采集或重试', {'kind': 'page-http-failure', 'httpStatus': 403}),
                               ('无法确认 robots.txt 规则', {'kind': 'robots-not-approved'}),
                               ('synthetic-private-diagnostic', {'kind': 'tool-execution-failure'})]:
            result = public_page.failure_category({'result': {'isError': True, 'content': [{'type': 'text', 'text': text}]}})
            self.assertEqual(result, expected)
            self.assertNotIn(text, json.dumps(result))

    def write_receipt(self):
        self.receipt.write_text(json.dumps(self.data), encoding='utf-8')

    def identity(self, frontend=None, revision=None):
        with patch.object(gate, 'runtime_files', side_effect=lambda *unused: self.resources()):
            return gate.candidate_identity(self.binary, frontend or self.frontend, self.receipt,
                                           revision or self.revision)

    def test_receipt_identity_contains_digests_and_versions_without_locations(self):
        result = self.identity()
        self.assertTrue(result['candidateEvidence'])
        self.assertEqual(result['revision'], self.revision)
        self.assertEqual(result['binarySha256'], hashlib.sha256(self.binary.read_bytes()).hexdigest())
        self.assertEqual(result['buildReceiptSha256'], hashlib.sha256(self.receipt.read_bytes()).hexdigest())
        self.assertNotIn(str(self.root), json.dumps(result))

    def test_short_or_different_source_revision_is_rejected(self):
        for revision in ('a' * 12, 'b' * 40):
            with self.subTest(revision=revision), self.assertRaises(ValueError):
                self.identity(revision=revision)

    def test_binary_or_frontend_changes_do_not_borrow_the_old_receipt(self):
        original = self.binary.read_bytes()
        self.binary.write_bytes(b'changed executable')
        with self.assertRaises(ValueError):
            self.identity()
        self.binary.write_bytes(original)
        self.data['frontendVersion'] = 'another-version'
        self.write_receipt()
        with self.assertRaises(ValueError):
            self.identity()

    def test_source_frontend_cannot_replace_the_frozen_candidate(self):
        other = self.root / 'source-frontend'
        other.mkdir()
        with self.assertRaisesRegex(ValueError, 'frozen'):
            self.identity(frontend=other)

    def test_non_object_receipt_is_rejected(self):
        self.receipt.write_text('[]', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'receipt object'):
            self.identity()

    def test_existing_path_openssl_is_selected_without_discovering_git(self):
        executable = self.root / 'openssl.exe'
        executable.write_bytes(b'fixture; never execute')
        with patch.object(gate.shutil, 'which', return_value=str(executable)) as which:
            self.assertEqual(gate.existing_openssl(), executable.resolve())
        self.assertEqual([call.args[0] for call in which.call_args_list], ['openssl'])

    def test_existing_git_bundle_is_used_without_installation(self):
        git = self.root / 'git/cmd/git.exe'
        git.parent.mkdir(parents=True)
        git.write_bytes(b'fixture')
        openssl = self.root / 'git/usr/bin/openssl.exe'
        openssl.parent.mkdir(parents=True)
        openssl.write_bytes(b'fixture')
        with patch.object(gate.shutil, 'which', side_effect=lambda name: str(git) if name == 'git' else None):
            self.assertEqual(gate.existing_openssl(), openssl.resolve())

    def test_missing_openssl_fails_without_installing_or_starting_a_process(self):
        with patch.object(gate.shutil, 'which', return_value=None), patch.object(gate.subprocess, 'run') as run:
            with self.assertRaisesRegex(ValueError, 'no installation'):
                gate.existing_openssl()
            run.assert_not_called()

    def test_invalid_explicit_openssl_does_not_silently_switch_programs(self):
        with patch.object(gate.shutil, 'which') as which:
            with self.assertRaises(ValueError):
                gate.existing_openssl(self.root / 'absent.exe')
            which.assert_not_called()

    def test_lifecycle_protocol_only_declares_owned_read_and_write_tools(self):
        tools = lifecycle.definitions()
        self.assertEqual({tool['name'] for tool in tools}, set(lifecycle.TOOLS))
        for tool in tools:
            schema = tool['inputSchema']
            self.assertFalse(schema['additionalProperties'])
            self.assertEqual(schema['properties']['case']['enum'], sorted(lifecycle.CASES))

    def test_lifecycle_fixture_rejects_paths_and_oversized_argument_shapes(self):
        for arguments in ({'case': '../outside'}, {'case': 'probe', 'extra': 1}, [], {'case': []}):
            with self.subTest(arguments=arguments), patch.object(lifecycle.time, 'sleep') as sleep:
                self.assertTrue(lifecycle.fixture_call(self.root, 'slow_write', arguments)['isError'])
                sleep.assert_not_called()
        self.assertFalse(list(self.root.glob('*.calls')))

    def test_lifecycle_probe_has_one_marker_without_waiting(self):
        with patch.object(lifecycle.time, 'sleep') as sleep:
            result = lifecycle.fixture_call(self.root, 'slow_read', {'case': 'probe'})
        self.assertNotIn('isError', result)
        sleep.assert_not_called()
        self.assertEqual((self.root / 'probe.calls').read_text(encoding='ascii'), '1\n')

    def test_lifecycle_slow_call_records_dispatch_before_its_bounded_child_wait(self):
        def verify(seconds):
            self.assertEqual(seconds, 120)
            self.assertEqual((self.root / 'timeout-read.calls').read_text(encoding='ascii'), '1\n')
        with patch.object(lifecycle.time, 'sleep', side_effect=verify) as sleep:
            lifecycle.fixture_call(self.root, 'slow_read', {'case': 'timeout-read'})
        sleep.assert_called_once()

    def test_document_registry_only_selects_a_new_synthetic_library(self):
        resources = {'.docx': b'Synthetic Office fixture', '.xlsx': b'Synthetic sheet fixture'}
        path, expected = documents.registry(self.root, resources)
        registration = json.loads(path.read_text(encoding='utf-8'))
        self.assertEqual(registration['servers'], [])
        library = Path(registration['documentDirectory'])
        self.assertEqual(library, (self.root / 'synthetic-library').resolve())
        self.assertEqual(set(expected), {'notes.txt', 'source.md', 'generated.docx', 'generated.xlsx'})
        self.assertEqual((library / 'generated.docx').read_bytes(), resources['.docx'])
        self.assertIn('合成资料', (library / 'notes.txt').read_text(encoding='utf-8'))
        self.assertEqual((library / 'notes.txt').read_bytes(), documents.BODY.encode('utf-8'))
        self.assertEqual((library / 'source.md').read_bytes(),
                         documents.TEXT_SAMPLES['source.md'].encode('utf-8'))
        self.assertNotIn('\r', documents.TEXT_SAMPLES['notes.txt'])
        self.assertIn('\r\n', documents.TEXT_SAMPLES['source.md'])
        self.assertNotIn('outside.txt', expected)
        self.assertNotIn('ignored.bin', expected)

    def test_document_fixture_refuses_unknown_artifact_extensions(self):
        with self.assertRaises(ValueError):
            documents.registry(self.root, {'.docx': b'fixture', '../outside': b'fixture'})
        self.assertFalse((self.root / 'synthetic-library').exists())

    def test_document_fixture_refuses_oversized_or_non_binary_artifacts(self):
        for value in ('fixture', b'x' * (2 * 1024 * 1024 + 1)):
            with self.subTest(kind=type(value).__name__), self.assertRaises(ValueError):
                documents.registry(self.root, {'.docx': value, '.xlsx': b'fixture'})
        self.assertFalse((self.root / 'synthetic-library').exists())

    def test_explicit_document_fixture_uses_a_new_workspace_sandbox(self):
        resources = {'.docx': b'Synthetic fixture', '.xlsx': b'Synthetic sheet'}
        selected = self.root / 'visible-library-parent'
        path, expected = documents.registry(self.root, resources, selected)
        library = Path(json.loads(path.read_text(encoding='utf-8'))['documentDirectory'])
        self.assertTrue(library.is_relative_to(selected.resolve()))
        self.assertNotEqual(library.parent, selected.resolve())
        self.assertEqual((library.parent / 'outside.txt').read_text(encoding='utf-8'),
                         'OUTSIDE_SYNTHETIC_SENTINEL')
        self.assertEqual(len(expected), 4)

    def test_document_fixture_refuses_to_write_outside_the_selected_workspace(self):
        selected = Path.cwd().parent / ('outside-fixture-' + self.root.name)
        with self.assertRaises(ValueError):
            documents.registry(self.root, {'.docx': b'fixture', '.xlsx': b'fixture'}, selected)
        self.assertFalse(selected.exists())

    def document_module(self):
        spec = importlib.util.spec_from_file_location('synthetic_approved_documents',
            ROOT / 'client/companion/McpRuntime/approved_documents.py')
        module = importlib.util.module_from_spec(spec)
        # Only the Windows API imports are shimmed. Listing uses real fixture
        # files and filesystem metadata, including actual hard-link counts.
        with patch.object(ctypes, 'WinDLL', return_value=Mock(), create=True), \
                patch.object(ctypes, 'WinError', return_value=OSError(), create=True), \
                patch.object(ctypes, 'get_last_error', return_value=0, create=True), \
                patch.dict(sys.modules, {'msvcrt': SimpleNamespace()}):
            spec.loader.exec_module(module)
        return module

    def list_documents(self, module):
        original = os.stat
        def metadata(path, **kwargs):
            value = original(path, **kwargs)
            return SimpleNamespace(st_mode=value.st_mode, st_nlink=value.st_nlink, st_size=value.st_size,
                                   st_file_attributes=getattr(value, 'st_file_attributes', 0))
        with patch.object(module.os, 'stat', side_effect=metadata) as direct:
            result = module.available_files(self.root)
        return result, direct

    def test_library_lists_real_single_link_document(self):
        (self.root / 'notes.txt').write_bytes(b'Synthetic')
        result, direct = self.list_documents(self.document_module())
        self.assertEqual(result, [{'name': 'notes.txt', 'size': 9}])
        self.assertTrue(direct.called)

    def test_library_does_not_use_windows_cached_zero_link_metadata(self):
        path = self.root / 'notes.txt'
        path.write_bytes(b'Synthetic')
        entry = SimpleNamespace(name='notes.txt', path=str(path), stat=Mock(return_value=SimpleNamespace(
            st_mode=stat.S_IFREG, st_nlink=0, st_size=9, st_file_attributes=0)))
        module = self.document_module()
        with patch.object(module.os, 'scandir', return_value=contextlib.nullcontext(iter([entry]))):
            result, direct = self.list_documents(module)
        self.assertEqual(result, [{'name': 'notes.txt', 'size': 9}])
        direct.assert_called_once_with(str(path), follow_symlinks=False)
        entry.stat.assert_not_called()

    def test_library_still_rejects_real_hard_links(self):
        path = self.root / 'notes.txt'
        path.write_bytes(b'Synthetic')
        os.link(path, self.root / 'linked.txt')
        self.assertEqual(os.stat(path).st_nlink, 2)
        result, _ = self.list_documents(self.document_module())
        self.assertEqual(result, [])

    def test_library_skips_a_document_removed_after_directory_enumeration(self):
        path = self.root / 'missing.txt'
        entry = SimpleNamespace(name='missing.txt', path=str(path), stat=Mock())
        module = self.document_module()
        with patch.object(module.os, 'scandir', return_value=contextlib.nullcontext(iter([entry]))):
            result, _ = self.list_documents(module)
        self.assertEqual(result, [])
        entry.stat.assert_not_called()


if __name__ == '__main__':
    unittest.main()
