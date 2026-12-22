"""Keep workflow capacity regression mandatory in the isolated native test gate."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("cpp_systems_gate", ROOT / "scripts/project/cpp_systems.py")
gate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gate)


class CppSystemsGate(unittest.TestCase):
    baseline = {"nebula_workflow_contract", "nebula_workflow_runtime_contract", "nebula_workflow_recovery", "nebula_fleet_contract", "nebula_agent_contract", "nebula_study_note_workflow_contract", "nebula_study_note_bridge_contract"}

    def invoke(self, directory, names):
        discovered = json.dumps({"tests": [{"name": name} for name in sorted(names)]}).encode()
        def output(command, **_):
            return 'a' * 40 if command[0] == 'git' else discovered
        with patch.object(sys, "argv", ["cpp_systems.py", "--build-dir", str(directory)]), \
                patch.object(gate, "source_digest", return_value="0" * 64), \
                patch.object(gate.platform, "platform", return_value="isolated-unit-test"), \
                patch.object(gate.subprocess, "check_output", side_effect=output), \
                patch.object(gate.subprocess, "run") as run:
            gate.main()
            return run.call_args_list

    def test_missing_capacity_is_failure_not_green(self):
        with tempfile.TemporaryDirectory(prefix="nebula-gate-") as directory:
            with self.assertRaisesRegex(RuntimeError, "nebula_workflow_journal_capacity"):
                self.invoke(Path(directory), self.baseline)
            evidence = json.loads((Path(directory) / "cpp-systems-evidence.json").read_text())
            self.assertFalse(evidence["passed"])
            self.assertEqual(evidence["phase"], "test-discovery")

    def test_registered_capacity_reaches_ctest(self):
        with tempfile.TemporaryDirectory(prefix="nebula-gate-") as directory:
            calls = self.invoke(Path(directory), self.baseline | {"nebula_workflow_journal_capacity"})
            self.assertEqual(len(calls), 3)
            self.assertIn(f'-DPython3_EXECUTABLE:FILEPATH={sys.executable}', calls[0].args[0])
            self.assertEqual(calls[-1].args[0][0], "ctest")
            evidence = json.loads((Path(directory) / "cpp-systems-evidence.json").read_text())
            self.assertTrue(evidence["passed"])
            self.assertEqual(evidence['revision'], 'a' * 40)
            self.assertEqual(evidence['pythonVersion'], sys.version.split()[0])
            self.assertIs(evidence['pythonPinnedToLauncher'], True)
            self.assertIn("nebula_workflow_journal_capacity", evidence["tests"])

    def test_missing_multi_workflow_coverage_is_failure(self):
        with tempfile.TemporaryDirectory(prefix="nebula-gate-") as directory:
            names = (self.baseline - {"nebula_workflow_runtime_contract"}) | {"nebula_workflow_journal_capacity"}
            with self.assertRaisesRegex(RuntimeError, "nebula_workflow_runtime_contract"):
                self.invoke(Path(directory), names)
            evidence = json.loads((Path(directory) / "cpp-systems-evidence.json").read_text())
            self.assertFalse(evidence["passed"])
            self.assertEqual(evidence["phase"], "test-discovery")

    def test_missing_study_note_recovery_coverage_is_failure(self):
        with tempfile.TemporaryDirectory(prefix="nebula-gate-") as directory:
            names = (self.baseline - {"nebula_study_note_workflow_contract"}) | {"nebula_workflow_journal_capacity"}
            with self.assertRaisesRegex(RuntimeError, "nebula_study_note_workflow_contract"):
                self.invoke(Path(directory), names)
            evidence = json.loads((Path(directory) / "cpp-systems-evidence.json").read_text())
            self.assertFalse(evidence["passed"])
            self.assertEqual(evidence["phase"], "test-discovery")

    def test_missing_account_note_bridge_coverage_is_failure(self):
        with tempfile.TemporaryDirectory(prefix="nebula-gate-") as directory:
            names = (self.baseline - {"nebula_study_note_bridge_contract"}) | {"nebula_workflow_journal_capacity"}
            with self.assertRaisesRegex(RuntimeError, "nebula_study_note_bridge_contract"):
                self.invoke(Path(directory), names)
            evidence = json.loads((Path(directory) / "cpp-systems-evidence.json").read_text())
            self.assertFalse(evidence["passed"])
            self.assertEqual(evidence["phase"], "test-discovery")

    def test_study_module_changes_native_source_identity(self):
        with tempfile.TemporaryDirectory(prefix="nebula-study-source-") as directory:
            root = Path(directory)
            source = root / 'backend/study/StudyNoteWorkflow/StudyNoteWorkflow.cpp'
            source.parent.mkdir(parents=True)
            source.write_text('fixture version one', encoding='utf-8')
            with patch.object(gate, 'ROOT', root):
                before = gate.source_digest()
                source.write_text('fixture version two', encoding='utf-8')
                self.assertNotEqual(before, gate.source_digest())


if __name__ == "__main__":
    unittest.main()
