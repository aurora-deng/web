"""Fail closed on maintenance release evidence, artifact identity and capability gaps.

This command never publishes, installs, downloads, starts services or records media.
All evidence and archives must be placed together in the reviewed candidate folder.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re

CAPABILITIES = {
    'windows-portable': {'desktop-contracts', 'desktop-archive', 'desktop-lifecycle', 'windows-hosted-build'},
    'linux-business-centos9': {'business', 'redis', 'linux-archive', 'centos9-abi', 'vm-startup'},
    'single-windows-media': {'physical-short-calls', 'physical-long-audio', 'physical-long-video', 'media-resources'},
    'native-workers': {'native-build', 'native-processes', 'native-model-quality'},
    'fleet-grpc': {'fleet-build', 'fleet-processes'},
}
BASE_GATES = {'source', 'cpp-systems', 'browser'}
REQUIRED_CAPABILITIES = {'windows-portable', 'linux-business-centos9'}


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024**2), b''):
            result.update(chunk)
    return result.hexdigest()


def selected_file(root, row):
    name = row.get('file')
    if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._/-]{0,200}', name):
        raise ValueError('Evidence filename must be a portable relative path.')
    path = root / name
    if ('..' in Path(name).parts or path.is_symlink() or path.resolve() != path.absolute()
            or not path.resolve().is_relative_to(root) or not path.is_file()):
        raise ValueError('Candidate evidence is missing or escapes its reviewed folder.')
    if not re.fullmatch(r'[a-f0-9]{64}', row.get('sha256', '')) or digest(path) != row['sha256']:
        raise ValueError('Candidate evidence digest differs from its manifest.')
    return path


def evaluate(candidate, root):
    if not isinstance(candidate, dict):
        return {'passed': False, 'errors': ['Invalid candidate document.']}
    errors = []
    root = Path(root).resolve()
    revision = candidate.get('revision', '')
    version = candidate.get('version', '')
    declared = candidate.get('declaredCapabilities', [])
    if (candidate.get('schema') != 2 or candidate.get('profile') != 'maintenance-rc'
            or not re.fullmatch(r'[a-f0-9]{40}', revision)
            or not re.fullmatch(r'Function3\.8\.2-rc\.[1-9][0-9]*', version)
            or not isinstance(declared, list) or not all(isinstance(item, str) for item in declared)):
        return {'passed': False, 'errors': ['Invalid or legacy maintenance candidate identity.']}
    declared = set(declared)
    if not REQUIRED_CAPABILITIES <= declared or declared - CAPABILITIES.keys():
        errors.append('Required delivery platforms are missing or an unknown capability was declared.')
    required = BASE_GATES | set().union(*(CAPABILITIES.get(key, set()) for key in declared))
    artifacts = candidate.get('artifacts', {})
    if not isinstance(artifacts, dict):
        artifacts = {}
        errors.append('Invalid artifact collection.')
    artifact_hashes = {}
    for platform in ('windows-x64', 'linux-x86_64-centos9'):
        try:
            row = artifacts.get(platform, {})
            selected_file(root, row)
            artifact_hashes[platform] = row['sha256']
        except (ValueError, OSError) as error:
            errors.append(platform + ': ' + str(error))
    gates = candidate.get('gates', {})
    if not isinstance(gates, dict):
        gates = {}
        errors.append('Invalid evidence collection.')
    results = []
    windows_binary = None
    for name in sorted(required):
        passed = False
        try:
            row = gates.get(name, {})
            proof = json.loads(selected_file(root, row).read_text(encoding='utf-8'))
            if proof.get('revision') != revision or proof.get('passed') is not True or proof.get('skipped'):
                raise ValueError('Required gate is missing, failed, skipped or from another source revision.')
            if name == 'windows-hosted-build' and (proof.get('runnerEnvironment') != 'github-hosted'
                    or proof.get('platform') != 'windows-x64' or proof.get('contractsPassed') is not True):
                raise ValueError('Windows hosted build evidence cannot be replaced by a local build.')
            if name == 'desktop-archive' and (proof.get('archiveSha256') != artifact_hashes.get('windows-x64')
                    or not all(proof.get(key) is True for key in
                               ('candidateEvidence', 'archiveIntegrity', 'freshExtraction', 'launcherChecked'))):
                raise ValueError('Windows extraction evidence does not match the candidate archive.')
            if name == 'desktop-archive':
                windows_binary = proof.get('binarySha256')
                if not isinstance(windows_binary, str) or not re.fullmatch(r'[a-f0-9]{64}', windows_binary):
                    raise ValueError('Windows extraction report lacks the executable digest.')
            if name == 'desktop-lifecycle' and (proof.get('binarySha256') != windows_binary
                    or proof.get('desktopWindowTested') is not True or proof.get('allOwnedProcessesStopped') is not True
                    or not {'existingRuntimeNavigationReady', 'ownedIndependentWindow', 'desktopWindowStopsCleanly'}
                    <= set(proof.get('checks', []))):
                raise ValueError('Real desktop lifecycle proof must match the extracted executable and stop all owned processes.')
            if name == 'linux-archive' and proof.get('archiveSha256') != artifact_hashes.get('linux-x86_64-centos9'):
                raise ValueError('Linux extraction evidence does not match the candidate archive.')
            if name in CAPABILITIES['single-windows-media']:
                if proof.get('mediaSource') != 'physical' or proof.get('signalingBackend') != 'real':
                    raise ValueError('Physical media and real backend evidence is required.')
                metrics = proof.get('metrics', {})
                def at_least(key, minimum):
                    value = metrics.get(key)
                    return type(value) in (int, float) and math.isfinite(value) and value >= minimum
                def at_most(key, maximum):
                    value = metrics.get(key)
                    return type(value) in (int, float) and math.isfinite(value) and 0 <= value <= maximum
                if not at_most('maxLocalReleaseMs', 2000) or not at_most('maxOnlinePeerCloseMs', 5000):
                    raise ValueError('Media release or peer close exceeded the acceptance bound.')
                if name == 'physical-short-calls' and not at_least('completedCalls', 40):
                    raise ValueError('At least 40 physical short calls are required.')
                if name in ('physical-long-audio', 'physical-long-video') and not at_least('continuousSeconds', 1200):
                    raise ValueError('At least 20 continuous minutes are required for each media type.')
                if name == 'media-resources' and (not at_least('cycles', 10) or metrics.get('returnedToBaseline') is not True):
                    raise ValueError('Resources must return to baseline after at least 10 cycles.')
            passed = True
        except (ValueError, OSError, TypeError) as error:
            errors.append(name + ': ' + str(error))
        results.append({'gate': name, 'passed': passed})
    unverified = sorted(set(CAPABILITIES) - declared)
    return {'schema': 1, 'passed': not errors, 'version': version, 'revision': revision,
            'declaredCapabilities': sorted(declared), 'requiredGates': results,
            'undeclaredCapabilities': unverified, 'errors': errors, 'published': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate', type=Path)
    parser.add_argument('--report', required=True, type=Path)
    args = parser.parse_args()
    report = evaluate(json.loads(args.candidate.read_text(encoding='utf-8')), args.candidate.resolve().parent)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
