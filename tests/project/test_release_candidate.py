"""Release decisions reject stale proofs and incomplete delivery, not just red CI."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import release_candidate as release


class ReleaseCandidate(unittest.TestCase):
    def setUp(self):
        base = ROOT / 'build-function3/release-policy-tests'
        base.mkdir(parents=True, exist_ok=True)
        self.root = Path(tempfile.mkdtemp(prefix='synthetic-', dir=base))
        self.candidate = {'schema': 2, 'profile': 'maintenance-rc', 'version': 'Function3.8.2-rc.1',
            'revision': 'a' * 40, 'declaredCapabilities': sorted(release.REQUIRED_CAPABILITIES),
            'artifacts': {}, 'gates': {}}
        for platform in ('windows-x64', 'linux-x86_64-centos9'):
            path = self.root / (platform + '.synthetic')
            path.write_bytes(b'not-a-real-archive')
            self.candidate['artifacts'][platform] = {'file': path.name, 'sha256': release.digest(path)}
        required = release.BASE_GATES | set().union(*(release.CAPABILITIES[key] for key in release.REQUIRED_CAPABILITIES))
        for name in required:
            proof = {'passed': True, 'revision': 'a' * 40}
            if name == 'windows-hosted-build':
                proof.update(runnerEnvironment='github-hosted', platform='windows-x64', contractsPassed=True)
            if name in ('desktop-archive', 'linux-archive'):
                platform = 'windows-x64' if name == 'desktop-archive' else 'linux-x86_64-centos9'
                proof.update(archiveSha256=self.candidate['artifacts'][platform]['sha256'],
                             candidateEvidence=True, archiveIntegrity=True, freshExtraction=True, launcherChecked=True,
                             binarySha256='b' * 64)
            if name == 'desktop-lifecycle':
                proof.update(binarySha256='b' * 64, desktopWindowTested=True, allOwnedProcessesStopped=True,
                    checks=['existingRuntimeNavigationReady', 'ownedIndependentWindow', 'desktopWindowStopsCleanly'])
            self.proof(name, proof)

    def proof(self, name, proof):
        path = self.root / (name + '.json')
        path.write_text(json.dumps(proof), encoding='utf-8')
        self.candidate['gates'][name] = {'file': path.name, 'sha256': release.digest(path)}

    def evaluate(self):
        return release.evaluate(self.candidate, self.root)

    def test_complete_synthetic_evidence_decision_does_not_publish(self):
        result = self.evaluate()
        self.assertTrue(result['passed'])
        self.assertFalse(result['published'])
        self.assertIn('single-windows-media', result['undeclaredCapabilities'])

    def test_required_delivery_cannot_be_removed_to_make_gate_green(self):
        self.candidate['declaredCapabilities'] = ['windows-portable']
        self.assertFalse(self.evaluate()['passed'])

    def test_each_gate_rejects_stale_failed_or_skipped_proof(self):
        original = deepcopy(self.candidate)
        for name in original['gates']:
            for change in ({'revision': 'b' * 40}, {'passed': False}, {'skipped': ['required-test']}):
                with self.subTest(name=name, change=change):
                    self.candidate = deepcopy(original)
                    path = self.root / self.candidate['gates'][name]['file']
                    prior = path.read_text(encoding='utf-8')
                    self.proof(name, {**json.loads(prior), **change})
                    self.assertFalse(self.evaluate()['passed'])
                    path.write_text(prior, encoding='utf-8')
        self.candidate = original

    def test_missing_redis_or_vm_cannot_be_replaced_by_business_pass(self):
        for name in ('redis', 'vm-startup', 'centos9-abi', 'windows-hosted-build'):
            removed = self.candidate['gates'].pop(name)
            self.assertFalse(self.evaluate()['passed'])
            self.candidate['gates'][name] = removed

    def test_modified_artifact_and_evidence_hashes_are_rejected(self):
        path = self.root / self.candidate['artifacts']['windows-x64']['file']
        path.write_bytes(b'new-binary-after-tests')
        self.assertFalse(self.evaluate()['passed'])

    def test_archive_check_must_include_fresh_extraction(self):
        path = self.root / self.candidate['gates']['desktop-archive']['file']
        self.proof('desktop-archive', {**json.loads(path.read_text()), 'freshExtraction': False})
        self.assertFalse(self.evaluate()['passed'])

    def test_file_check_or_a_different_executable_cannot_replace_desktop_lifecycle(self):
        path = self.root / self.candidate['gates']['desktop-lifecycle']['file']
        original = json.loads(path.read_text())
        for change in ({'desktopWindowTested': False}, {'binarySha256': 'c' * 64},
                       {'allOwnedProcessesStopped': False}, {'checks': []}):
            self.proof('desktop-lifecycle', {**original, **change})
            self.assertFalse(self.evaluate()['passed'])

    def test_declaring_media_adds_real_device_requirements(self):
        self.candidate['declaredCapabilities'].append('single-windows-media')
        result = self.evaluate()
        self.assertFalse(result['passed'])
        self.assertEqual(len([row for row in result['requiredGates'] if row['gate'].startswith('physical-')]), 3)

    def test_synthetic_media_or_insufficient_duration_cannot_pass_physical_gate(self):
        self.candidate['declaredCapabilities'].append('single-windows-media')
        metrics = {'maxLocalReleaseMs': 2000, 'maxOnlinePeerCloseMs': 5000,
                   'completedCalls': 40, 'continuousSeconds': 1200, 'cycles': 10, 'returnedToBaseline': True}
        for gate in release.CAPABILITIES['single-windows-media']:
            self.proof(gate, {'passed': True, 'revision': 'a' * 40, 'mediaSource': 'physical',
                             'signalingBackend': 'real', 'metrics': metrics})
        self.assertTrue(self.evaluate()['passed'])
        for change in ({'mediaSource': 'synthetic'}, {'signalingBackend': 'mock'},
                       {'metrics': {**metrics, 'continuousSeconds': 1199}},
                       {'metrics': {**metrics, 'maxLocalReleaseMs': 2001}}):
            self.proof('physical-long-audio', {'passed': True, 'revision': 'a' * 40, 'mediaSource': 'physical',
                'signalingBackend': 'real', 'metrics': metrics, **change})
            self.assertFalse(self.evaluate()['passed'])

    def test_legacy_and_escape_are_rejected(self):
        self.candidate['schema'] = 1
        self.assertFalse(self.evaluate()['passed'])
        self.candidate['schema'] = 2
        self.candidate['gates']['source']['file'] = '../outside.json'
        self.assertFalse(self.evaluate()['passed'])


if __name__ == '__main__':
    unittest.main()
