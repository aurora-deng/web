"""Private roadmap inputs cannot silently become public catalog entries."""
import importlib.util
from pathlib import Path
import unittest
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('doc_links',ROOT/'scripts/project/check_doc_links.py')
doc_links=importlib.util.module_from_spec(spec);spec.loader.exec_module(doc_links)
class PlanningPrivacy(unittest.TestCase):
    def test_only_named_private_inputs_and_local_notes_are_excluded(self):
        for name in ('docs/roadmap/next_plan.md','docs/roadmap/nebula-ux-v2-plan.md','docs/function3/function381-progress.local.md'):
            self.assertTrue(doc_links.immutable(name))
        for name in ('docs/roadmap/next-plan-delivery.md','docs/architecture/README.md'):
            self.assertFalse(doc_links.immutable(name))
if __name__=='__main__':unittest.main()
