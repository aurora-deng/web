"""Run the approved CentOS dependency gate only on an ephemeral hosted runner.

No developer-machine install, VM access, secret forwarding or host bind mounts.
The next business gate must consume a verified dependency image, not inventory.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import uuid

from hosted_centos import IMAGE, inspect

ROOT = Path(__file__).resolve().parents[2]


def load_lock(path):
    row = json.loads(Path(path).read_text(encoding='utf-8'))
    if (row.get('schemaVersion') != 1 or row.get('image') != IMAGE or row.get('approvedAt') != '2026-12-18'
            or row.get('maximumDownloadBytes') != 1024**3 or row.get('maximumInstalledBytes') != 3*1024**3
            or row.get('maximumIncrementalBytes') != 8*1024**3
            or hashlib.sha256(json.dumps(row.get('packages'), sort_keys=True, separators=(',', ':')).encode()).hexdigest()
                != 'ad4377a85631819a3a9a2a6630922af8f87f666283e64f98deb1be17b7c99015'
            or any(not re.fullmatch(r'[a-z0-9+_.-]+', k) or not re.fullmatch(r'[0-9][A-Za-z0-9.+_-]+', v)
                   for k, v in row['packages'].items())
            or row.get('epelKeyFingerprint') != 'FF8AD1344597106ECE813B918A3872BF3228467C'
            or row.get('curl', {}).get('sha256') != 'fc2186817a3966cc99567da5d7284bcd5ed0538d654a634f666ebeeeebe4b174'
            or row['curl'].get('bytes') != 3043492 or row['curl'].get('version') != '8.24.0'
            or row['curl'].get('url') != 'https://github.com/curl/curl/releases/download/curl-8_24_0/curl-8.24.0.tar.xz'):
        raise ValueError('CentOS dependency lock differs from the approved execution scope')
    return row


def container_command(lock, name, owner):
    return ['docker', 'create', '-i', '--name', name, '--label', 'nebula.centos-run=' + owner,
        '--platform=linux/amd64', '--memory=2g', '--pids-limit=256', '--cpus=2', '--cap-drop=ALL',
        '--cap-add=CHOWN', '--cap-add=DAC_OVERRIDE', '--cap-add=FOWNER', '--cap-add=SETUID', '--cap-add=SETGID',
        '--security-opt=no-new-privileges', '--env=NEBULA_HOSTED_CENTOS_APPROVED=true',
        lock['image'], '/usr/bin/python3', '-u', '-']


def remove_owned(name, owner, run=subprocess.run):
    found = run(['docker', 'inspect', '--format', '{{index .Config.Labels "nebula.centos-run"}}', name],
                capture_output=True, text=True, timeout=15)
    if found.returncode == 0 and found.stdout.strip() == owner:
        run(['docker', 'rm', '-f', name], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=20)


def execute(lock, output, report):
    if (sys.platform != 'linux' or os.environ.get('GITHUB_ACTIONS') != 'true'
            or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted'):
        raise RuntimeError('CentOS build requires an ephemeral GitHub-hosted Linux runner')
    baseline = shutil.disk_usage(ROOT).free
    if baseline < lock['maximumIncrementalBytes'] or not shutil.which('docker'):
        raise RuntimeError('Existing Docker and at least 8 GiB free space are required')
    report['phase'] = 'verify-fixed-base-image'
    report['inventory'] = inspect({'image': IMAGE})
    owner = uuid.uuid4().hex; name = 'nebula-centos-deps-' + owner
    program = (ROOT / 'scripts/project/centos_provision.py').read_text(encoding='utf-8')
    program += '\nprovision(json.loads(' + repr(json.dumps(lock)) + "), Path('/opt/approved/provision.json'))\n"
    try:
        subprocess.run(container_command(lock, name, owner), check=True, capture_output=True, text=True, timeout=30)
        report['phase'] = 'dependency-transaction'
        # This log contains only public dependency operations. It stays on this
        # disposable runner; only structured dependency evidence is uploaded.
        try:
            with (output.parent / 'centos-dependencies.log').open('wb') as log:
                child = subprocess.Popen(['docker', 'start', '-a', '-i', name], stdin=subprocess.PIPE,
                                         stdout=log, stderr=log)
                try:
                    child.stdin.write(program.encode()); child.stdin.close()
                    deadline = time.monotonic() + 480
                    while child.poll() is None:
                        if baseline - shutil.disk_usage(ROOT).free > lock['maximumIncrementalBytes']:
                            raise RuntimeError('CentOS dependency gate exceeded its 8 GiB space budget')
                        if time.monotonic() > deadline:
                            raise RuntimeError('CentOS dependency transaction exceeded its 8 minute deadline')
                        time.sleep(1)
                    code = child.returncode
                finally:
                    if child.poll() is None:
                        child.terminate(); child.wait(timeout=10)
        finally:
            destination = output.parent / 'centos9-dependencies.json'
            copied = subprocess.run(['docker', 'cp', name + ':/opt/approved/provision.json', str(destination)],
                                    capture_output=True, text=True, timeout=20)
            if copied.returncode == 0:
                report['dependencies'] = json.loads(destination.read_text(encoding='utf-8'))
        if code or report.get('dependencies', {}).get('passed') is not True:
            raise RuntimeError('CentOS dependency transaction failed; see structured dependency evidence')
        if baseline - shutil.disk_usage(ROOT).free > lock['maximumIncrementalBytes']:
            raise RuntimeError('CentOS dependency gate exceeded its 8 GiB space budget')
        report.update(passed=True, phase='dependencies-verified', softwareInstalled=True)
    finally:
        remove_owned(name, owner)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--provision-approved', action='store_true')
    args = parser.parse_args()
    if not args.provision_approved:
        parser.error('Explicit --provision-approved is required')
    output = ROOT / 'build-function3/centos9-build.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'schema': 1, 'passed': False, 'revision': os.environ.get('GITHUB_SHA'), 'image': IMAGE,
              'buildCompleted': False, 'applicationAbiTested': False, 'vmUsed': False,
              'softwareInstalled': False, 'serviceStarted': False, 'sourceMountedDuringInstall': False}
    try:
        execute(load_lock(ROOT / '.github/hosted-centos-dependencies.json'), output, report)
    except Exception as error:
        report['failure'] = str(error) if isinstance(error, (ValueError, RuntimeError)) else type(error).__name__
        if report.get('dependencies', {}).get('failure'):
            report['dependencyFailure'] = report['dependencies']['failure']
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: value for key, value in report.items() if key not in ('inventory', 'dependencies')}))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
