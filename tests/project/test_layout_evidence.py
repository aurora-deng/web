"""LF/CRLF compatibility without relaxing migration content integrity."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import unittest
from layout_evidence import matches_text_digest, text_variants, reviewed_semantic_digests, reviewed_frontend_manifest_digest

ROOT = Path(__file__).resolve().parents[2]


class LayoutEvidence(unittest.TestCase):
    def test_uniform_lf_and_crlf_match_the_same_recorded_text(self):
        lf = '第一行\nsecond line\n'.encode('utf-8')
        crlf = lf.replace(b'\n', b'\r\n')
        for current, recorded in ((lf, crlf), (crlf, lf), (lf, lf), (crlf, crlf)):
            with self.subTest(current=current):
                self.assertTrue(matches_text_digest(current, hashlib.sha256(recorded).hexdigest()))

    def test_content_changes_and_whitespace_are_not_ignored(self):
        data = b'original\nsecond\n'
        expected = hashlib.sha256(data).hexdigest()
        for changed in (b'changed\nsecond\n', b'original \nsecond\n', b'original\nsecond', b'original\rsecond\n'):
            with self.subTest(changed=changed):
                self.assertFalse(matches_text_digest(changed, expected))

    def test_mixed_line_endings_binary_and_non_utf8_are_not_normalized(self):
        for data in (b'a\r\nb\n', b'\0a\r\n', b'\xff\r\n', b'a\rb\n'):
            with self.subTest(data=data):
                self.assertEqual(list(text_variants(data)), [data])
                changed = data.replace(b'\r\n', b'\n')
                if changed != data:
                    self.assertFalse(matches_text_digest(data, hashlib.sha256(changed).hexdigest()))

    def test_invalid_digest_is_rejected(self):
        for value in ('', 'not-a-hash', 'A' * 64, None):
            self.assertFalse(matches_text_digest(b'data', value))

    def test_actual_git_blobs_match_old_ai_migration_evidence(self):
        manifest = json.loads((ROOT / 'docs/architecture/source-ai-script-migration.json').read_text(encoding='utf-8'))
        for row in manifest['entries']:
            with self.subTest(path=row['new']):
                blob = subprocess.check_output(['git', 'show', 'HEAD:' + row['new']], cwd=ROOT)
                self.assertTrue(matches_text_digest(blob, row['implementationSha256']))

    def test_cpp_semantic_evidence_accepts_git_checkout_line_endings_only(self):
        spec = importlib.util.spec_from_file_location('observability_evidence_test', ROOT / 'scripts/project/layout/migrate_application_observability_layout.py')
        migration = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(migration)
        manifest = json.loads((ROOT / migration.MANIFEST).read_text(encoding='utf-8'))
        evolution = json.loads((ROOT / 'docs/function3/ack-sql-observation-evolution.json').read_text(encoding='utf-8'))
        for name, expected in reviewed_semantic_digests(manifest, evolution).items():
            with self.subTest(path=name):
                blob = subprocess.check_output(['git', 'show', 'HEAD:' + name], cwd=ROOT)
                digest = lambda data: migration.semantic_digest(data.decode('utf-8'))
                self.assertTrue(matches_text_digest(blob, expected, digest))
                self.assertFalse(matches_text_digest(blob + b'// changed behavior evidence\n', expected, digest))

    def test_reviewed_digest_does_not_overwrite_or_weaken_migration_evidence(self):
        path = 'backend/application/observability/tracing/ChatAckTrace.h'
        manifest = {'semanticSha256': {path: 'a' * 64, 'unchanged.h': 'c' * 64}}
        evolution = {'schema': 'reviewed-ack-observation-evolution-v1', 'path': path,
                     'migrationSemanticSha256': 'a' * 64, 'implementationSemanticSha256': 'b' * 64}
        self.assertEqual(reviewed_semantic_digests(manifest, evolution),
                         {path: 'b' * 64, 'unchanged.h': 'c' * 64})
        self.assertEqual(manifest['semanticSha256'][path], 'a' * 64)
        for changed in ({'path': 'unchanged.h'}, {'migrationSemanticSha256': 'd' * 64},
                        {'implementationSemanticSha256': 'invalid'},
                        {'implementationSemanticSha256': 'a' * 64}, {'schema': 'unknown'}):
            with self.subTest(change=changed), self.assertRaises(ValueError):
                reviewed_semantic_digests(manifest, dict(evolution, **changed))

    def test_frontend_release_cannot_replace_an_unrelated_migration_artifact(self):
        item = {'schema': 'reviewed-frontend-asset-evolution-v1',
                'path': 'frontend/phase11/asset-manifest.json',
                'migrationSha256': 'a' * 64, 'implementationSha256': 'b' * 64}
        self.assertEqual(reviewed_frontend_manifest_digest('a' * 64, item), 'b' * 64)
        for change in ({'path': 'another.json'}, {'schema': 'unknown'},
                       {'migrationSha256': 'c' * 64}, {'implementationSha256': 'a' * 64},
                       {'implementationSha256': 'invalid'}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                reviewed_frontend_manifest_digest('a' * 64, dict(item, **change))


if __name__ == '__main__':
    unittest.main()
