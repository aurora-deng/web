"""Synthetic candidate and executable discovery checks; no network or child programs."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests/client'))
import mcp_desktop_e2e as gate
import mcp_lifecycle_fixture as lifecycle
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


if __name__ == '__main__':
    unittest.main()
