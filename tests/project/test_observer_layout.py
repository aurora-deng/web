"""Observer path, import and executable-AST parity; no listeners or DB writes."""
import ast
import hashlib
import importlib
import importlib.util
import json
from pathlib import Path
import sys
import unittest
from layout_evidence import matches_text_digest

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location('observer_layout_migration', ROOT / 'scripts/project/layout/migrate_observer_layout.py')
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)


def catalog_before_followup(text):
    """Reverse only the recorded catalog path move; keep original AST evidence."""
    manifest = json.loads((ROOT / 'docs/architecture/source-application-observability-migration.json').read_text(encoding='utf-8'))
    old = '/'.join(('backend/application/observability', 'OperationCatalog', 'OperationCatalog.def'))
    new = 'backend/application/observability/catalog/OperationCatalog.def'
    module = 'tools/observability/observer/contracts/operation_catalog.py'
    if manifest['moves'].count([old, new]) != 1:
        raise AssertionError('Unrecorded catalog path migration')
    records = {(entry['old'], entry['new']): entry for entry in manifest['files']}
    target = records[(old, new)]
    if target['beforeSha256'] != target['afterSha256'] or not matches_text_digest((ROOT / new).read_bytes(), target['afterSha256']):
        raise AssertionError('Catalog contents changed during path migration')
    record = records[(module, module)]
    if text.count(new) != 1 or old in text:
        raise AssertionError('Unexpected catalog path')
    if not matches_text_digest(text.encode('utf-8'), record['afterSha256']):
        raise AssertionError('Catalog reader differs from recorded migration')
    original = text.replace(new, old)
    if not matches_text_digest(original.encode('utf-8'), record['beforeSha256']):
        raise AssertionError('Catalog migration changed more than its path')
    return original


def store_before_fifo_followup(text):
    """Verify the bounded FIFO fix separately, retaining the original move AST."""
    text = text.replace('\r\n', '\n')
    record = json.loads((ROOT / 'docs/architecture/observer-write-fifo-review.json').read_text(encoding='utf-8'))
    if (record['schema'] != 'reviewed-observer-write-fifo-v1' or
            migration.semantic_digest(text) != record['implementationSemanticSha256']):
        raise AssertionError('Observer write admission differs from reviewed fix')
    gates = [node for node in ast.parse(text).body if isinstance(node, ast.ClassDef) and node.name == 'WriteGate']
    if len(gates) != 1:
        raise AssertionError('Unexpected write gate definition')
    gate = gates[0]
    lines = text.splitlines(keepends=True)
    original = ''.join(lines[:gate.lineno-1] + lines[gate.end_lineno:])
    for new, old in [('from collections import deque\n', ''),
                     ('from threading import Condition', 'from threading import Lock'),
                     ('self._write_lock = WriteGate()', 'self._write_lock = Lock()')]:
        if original.count(new) != 1:
            raise AssertionError('Unexpected write admission change')
        original = original.replace(new, old)
    if migration.semantic_digest(original) != record['previousSemanticSha256']:
        raise AssertionError('FIFO fix changed unrelated storage behavior')
    return original


def diagnostics_before_drain_followup(text):
    """Reverse only the recorded drain repair, keeping the original move digest."""
    text = text.replace('\r\n', '\n')
    record = json.loads((ROOT / 'docs/architecture/observer-diagnostic-close-review.json').read_text(encoding='utf-8'))
    if (record['schema'] != 'reviewed-observer-diagnostic-close-v1' or
            migration.semantic_digest(text) != record['implementationSemanticSha256']):
        raise AssertionError('Diagnostic shutdown differs from reviewed fix')
    changes = [
        ('        self.admission = threading.Lock()\n', ''),
        ('        with self.admission:\n'
         '            if self.done.is_set():\n'
         '                self.dropped += 1\n'
         '                return\n'
         '            try:\n'
         '                self.queue.put_nowait(row)\n'
         '            except queue.Full:\n'
         '                self.dropped += 1\n',
         '        try:\n'
         '            self.queue.put_nowait(row)\n'
         '        except queue.Full:\n'
         '            self.dropped += 1\n'),
        ('        with self.admission:\n'
         '            self.done.set()\n'
         '        self.worker.join()\n',
         '        self.done.set()\n'
         '        self.worker.join(timeout=2)\n')]
    for new, old in changes:
        if text.count(new) != 1:
            raise AssertionError('Unexpected diagnostic shutdown change')
        text = text.replace(new, old)
    if migration.semantic_digest(text) != record['previousSemanticSha256']:
        raise AssertionError('Diagnostic shutdown fix changed unrelated logging behavior')
    return text


class ObserverLayout(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = json.loads((ROOT / migration.MANIFEST).read_text(encoding='utf-8'))

    def test_all_components_have_one_responsibility_home(self):
        self.assertEqual(self.manifest['moves'], [list(move) for move in migration.MOVES])
        self.assertEqual(len(self.manifest['semanticSha256']), len(migration.MOVES))
        for old, new in migration.MOVES:
            with self.subTest(module=new):
                self.assertTrue((ROOT / new).is_file())
                if old not in self.manifest['compatibilityEntrypoints']:
                    self.assertFalse((ROOT / old).exists())

    def test_moved_code_behavior_ast_is_unchanged(self):
        for name, expected in self.manifest['semanticSha256'].items():
            with self.subTest(module=name):
                text = (ROOT / name).read_bytes().decode('utf-8')
                if name == 'tools/observability/observer/contracts/operation_catalog.py':
                    text = catalog_before_followup(text)
                if name == 'tools/observability/observer/storage/store.py':
                    text = store_before_fifo_followup(text)
                if name == 'tools/observability/observer/logs/structured_logging.py':
                    text = diagnostics_before_drain_followup(text)
                if name == 'tools/observability/observer/http/server.py':
                    # The later v5 asset registrations are exercised by the real
                    # Observer browser fixture. Keep all other move AST frozen.
                    for asset, mime in (('reference-v5.js', 'text/javascript'),
                                        ('reference-v5.css', 'text/css')):
                        addition = f'         "/{asset}": ("{asset}", "{mime}; charset=utf-8"),'
                        self.assertEqual(text.count(addition), 1)
                        text = text.replace(addition, '')
                if name == 'tools/observability/observer/logs/gateway_logs.py':
                    # The later workspace alias is covered by test_gateway.py.
                    # Reverse only that addition to retain the original move evidence.
                    newline = '\r\n' if '\r\n' in text else '\n'
                    addition = ',' + newline + '                    "workspace_page"'
                    self.assertEqual(text.count(addition), 1)
                    text = text.replace(addition, '')
                self.assertEqual(migration.semantic_digest(text), expected)

    def test_fifo_review_rejects_unrelated_durability_and_timeout_changes(self):
        text = (ROOT / 'tools/observability/observer/storage/store.py').read_text(encoding='utf-8')
        for changed in (text.replace('synchronous=FULL', 'synchronous=OFF'),
                        text.replace('SQLITE_WAIT_SECONDS = 1', 'SQLITE_WAIT_SECONDS = 10'),
                        text + '\nraise RuntimeError("unexpected change")\n'):
            with self.subTest(change=changed[-40:]), self.assertRaises(AssertionError):
                store_before_fifo_followup(changed)

    def test_diagnostic_drain_review_rejects_unrelated_queue_and_file_policy_changes(self):
        text = (ROOT / 'tools/observability/observer/logs/structured_logging.py').read_text(encoding='utf-8')
        for changed in (text.replace('capacity=512','capacity=1024'),
                        text.replace('8*1024**2','64*1024**2'),
                        text.replace('while len(batch)<64:','while len(batch)<128:'),
                        text+'\nraise RuntimeError("unexpected change")\n'):
            with self.subTest(change=changed[-40:]), self.assertRaises(AssertionError):
                diagnostics_before_drain_followup(changed)

    def test_catalog_followup_rejects_unknown_paths_and_behavior_changes(self):
        text = (ROOT / 'tools/observability/observer/contracts/operation_catalog.py').read_bytes().decode('utf-8')
        for changed in (text.replace('observability/catalog/', 'observability/unknown/'),
                        text + '\nraise RuntimeError("unexpected change")\n'):
            with self.subTest(changed=changed[-60:]), self.assertRaises(AssertionError):
                catalog_before_followup(changed)

    def test_moved_modules_import_without_running_service_entrypoints(self):
        for _, new in migration.MOVES:
            with self.subTest(module=new):
                importlib.import_module(new[:-3].replace('/', '.'))

    def test_checkout_roots_resolve_to_original_source(self):
        for name in ['contracts.operation_catalog', 'http.server']:
            module = importlib.import_module('tools.observability.observer.' + name)
            self.assertEqual(module.ROOT, ROOT)

    def test_legacy_server_cli_is_thin_and_uses_same_server_class(self):
        old = importlib.import_module('tools.observability.observer.server')
        current = importlib.import_module('tools.observability.observer.http.server')
        self.assertIs(old.ObserverServer, current.ObserverServer)
        self.assertIs(old.main, current.main)
        tree = ast.parse((ROOT / migration.PREFIX / 'server.py').read_text(encoding='utf-8'))
        self.assertFalse(any(isinstance(node, (ast.FunctionDef, ast.ClassDef)) for node in tree.body))

    def test_responsibility_packages_have_no_startup_side_effects(self):
        for group in migration.GROUPS:
            path = ROOT / migration.PREFIX / group / '__init__.py'
            tree = ast.parse(path.read_text(encoding='utf-8'))
            self.assertEqual(len(tree.body), 1)
            self.assertIsInstance(tree.body[0], ast.Expr)
            self.assertIsInstance(tree.body[0].value, ast.Constant)

    def test_migration_replay_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, 'already applied'):
            migration.plan(ROOT, 'unused-git')

    def test_import_transform_handles_relative_imports_bom_and_module_alias(self):
        output = migration.import_rewrite('\ufefffrom .events import Invalid\n', migration.PREFIX + '/server.py')
        self.assertEqual(output, '\ufefffrom tools.observability.observer.contracts.events import Invalid\n')
        output = migration.import_rewrite('from . import service_levels\n', migration.PREFIX + '/prometheus_service_levels.py')
        self.assertEqual(output, 'from tools.observability.observer.metrics import service_levels\n')
        output = migration.import_rewrite('from tools.observability.observer.sources import PANELS\n', 'tests/project/example.py')
        self.assertEqual(output, 'from tools.observability.observer.sources.sources import PANELS\n')
        self.assertNotIn('.sources.sources.sources', output)


if __name__ == '__main__':
    unittest.main()
