"""Run the browser request-policy contracts without downloading a browser SDK."""
from pathlib import Path
import subprocess
import unittest

ROOT=Path(__file__).resolve().parents[2]


class BrowserInspectionPolicy(unittest.TestCase):
    def test_node_request_policy_without_browser_or_network(self):
        subprocess.run(['node','--test','tests/client/browser_inspection.test.cjs'],cwd=ROOT,check=True,timeout=15)


if __name__=='__main__':unittest.main()
