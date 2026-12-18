"""Inspect the approved CentOS image on a hosted runner; never install RPMs.

No project files, credentials, device paths or host directories enter the container.
It runs as an unprivileged user with a read-only root and no network.
"""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[2]
IMAGE = 'quay.io/centos/centos@sha256:b33c02027732769fe042ef2c4b9ae7ba3f60bd9c04cc4bc0bae4ab99b25c9da9'
PACKAGES = ('glibc', 'libstdc++', 'gcc-c++', 'cmake', 'python3', 'postgresql', 'postgresql-server',
            'postgresql-devel', 'libsodium-devel', 'libcurl-devel', 'openssl-devel',
            'libnghttp2-devel', 'gtest-devel', 'redis')


def load_lock(path):
    lock = json.loads(Path(path).read_text(encoding='utf-8'))
    if (lock.get('schemaVersion') != 1 or lock.get('image') != IMAGE or lock.get('platform') != 'linux/amd64'
            or lock.get('state') != 'approved-inventory-only' or lock.get('packageInstallApproved') is not False
            or lock.get('targetGlibc') != '2.34'):
        raise ValueError('CentOS lock differs from the approved inspection scope.')
    return lock


def inspection_script():
    return """set -eu
printf 'machine\t%s\n' "$(uname -m)"
printf 'glibc-version\t%s\n' "$(getconf GNU_LIBC_VERSION)"
for name in """ + ' '.join(PACKAGES) + """; do
  if record=$(rpm -q --qf '%{NAME}\t%{VERSION}-%{RELEASE}\t%{LICENSE}\n' "$name" 2>/dev/null); then
    printf '%s\n' "$record"
  elif [ "$record" = "package $name is not installed" ]; then
    printf '%s\tmissing\t-\n' "$name"
  else
    printf 'RPM query failed\n' >&2
    exit 1
  fi
done
"""


def parse_inventory(output):
    records, identity = {}, {}
    for line in output.splitlines():
        fields = line.split('\t')
        if len(fields) == 2 and fields[0] in ('machine', 'glibc-version'):
            if fields[0] in identity:
                raise ValueError('Duplicate container identity field.')
            identity[fields[0]] = fields[1]
        elif len(fields) == 3 and fields[0] in PACKAGES:
            name, version, license_name = fields
            if name in records or not re.fullmatch(r'[A-Za-z0-9._+~:-]{1,120}', version):
                raise ValueError('Duplicate or malformed RPM version record.')
            if len(license_name) > 1024 or any(ord(char) < 32 for char in license_name):
                raise ValueError('Invalid RPM license metadata.')
            records[name] = {'name': name, 'version': None if version == 'missing' else version,
                             'license': None if version == 'missing' else license_name}
        else:
            raise ValueError('Unexpected container inventory output.')
    if set(records) != set(PACKAGES) or identity != {'machine': 'x86_64', 'glibc-version': 'glibc 2.34'}:
        raise ValueError('Incomplete inventory or incompatible CentOS identity.')
    missing = sorted(name for name, row in records.items() if row['version'] is None)
    return {'machine': 'x86_64', 'glibc': '2.34', 'packages': list(records.values()),
            'missing': missing, 'buildReady': not missing}


def inspect(lock, run=subprocess.run, progress=None):
    progress = {} if progress is None else progress
    progress['phase'] = 'host-guard'
    if (not sys.platform.startswith('linux') or os.environ.get('GITHUB_ACTIONS') != 'true'
            or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted'):
        raise RuntimeError('CentOS inspection requires an ephemeral GitHub-hosted Linux runner.')
    if not shutil.which('docker') or shutil.disk_usage(ROOT).free < 2 * 1024**3:
        raise RuntimeError('Existing Docker and at least 2 GiB free space are required.')
    initial_free = shutil.disk_usage(ROOT).free
    progress['phase'] = 'pull-fixed-image'
    run(['docker', 'pull', '--platform=linux/amd64', lock['image']], check=True,
        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=180)
    progress['phase'] = 'verify-image-identity'
    info = json.loads(run(['docker', 'image', 'inspect', lock['image']], check=True,
        capture_output=True, text=True, timeout=15).stdout)
    if (len(info) != 1 or lock['image'] not in info[0].get('RepoDigests', [])
            or info[0].get('Architecture') != 'amd64' or info[0].get('Os') != 'linux'
            or not 0 < info[0].get('Size', 0) <= 2 * 1024**3):
        raise ValueError('Downloaded image identity, architecture or size differs from the approved image.')
    owner = uuid.uuid4().hex
    name = 'nebula-centos-inspection-' + owner
    command = ['docker', 'run', '--rm', '--name', name, '--label', 'nebula.inspection=' + owner,
        '--platform=linux/amd64', '--read-only', '--network=none', '--user', '65534:65534',
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--memory=256m', '--pids-limit=32',
        '--cpus=1', '--tmpfs', '/tmp:rw,noexec,nosuid,size=1m,uid=65534,gid=65534',
        '-i', lock['image'], '/bin/sh', '-s']
    try:
        progress['phase'] = 'query-readonly-container'
        result = run(command, input=inspection_script(), capture_output=True, text=True, check=True, timeout=60)
        report = parse_inventory(result.stdout)
    finally:
        # A timeout may leave our own container behind. Never remove by prefix.
        owned = run(['docker', 'inspect', '--format', '{{index .Config.Labels "nebula.inspection"}}', name],
                    capture_output=True, text=True, timeout=15)
        if owned.returncode == 0 and owned.stdout.strip() == owner:
            run(['docker', 'rm', '-f', name], check=True, stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE, timeout=15)
    if initial_free - shutil.disk_usage(ROOT).free > 2 * 1024**3:
        raise RuntimeError('CentOS inspection exceeded its 2 GiB storage budget.')
    return {**report, 'imageBytes': info[0]['Size'], 'inspectionCompleted': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--inspect-approved', action='store_true')
    args = parser.parse_args()
    if not args.inspect_approved:
        parser.error('Explicit --inspect-approved is required.')
    output = ROOT / 'build-function3/centos9-inventory.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'schema': 1, 'passed': False, 'image': IMAGE, 'revision': os.environ.get('GITHUB_SHA'),
              'softwareInstalled': False, 'serviceStarted': False, 'applicationAbiTested': False,
              'vmUsed': False, 'containerNetwork': 'none', 'hostDirectoriesMounted': False}
    try:
        report.update(inspect(load_lock(ROOT / '.github/centos9-build-environment.json'), progress=report))
        report['phase'] = 'completed-inventory-only'
        report['passed'] = True
    except Exception as error:
        report['failure'] = str(error) if isinstance(error, (ValueError, RuntimeError)) else type(error).__name__
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
