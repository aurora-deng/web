"""The normal tool UI must execute through a governed adapter, never a terminal recipe."""
from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[2]


class ToolUiContract(unittest.TestCase):
    def test_no_terminal_recipe_in_frontend(self):
        hits=[]
        for path in (ROOT/'frontend/phase11').rglob('*'):
            if path.suffix not in ('.js','.html') or 'vendor' in path.parts:
                continue
            if 'python -m tools.' in path.read_text(encoding='utf-8'):
                hits.append(path.relative_to(ROOT).as_posix())
        self.assertEqual(hits,[], 'Normal tool use must not require copied terminal commands')


if __name__=='__main__':
    unittest.main()
