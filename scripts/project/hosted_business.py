"""Install the explicitly approved hosted-CI packages, never on a developer machine."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
EXPECTED = {'libsodium-dev', 'libgtest-dev', 'libcurl4-openssl-dev', 'libnghttp2-dev'}
HTTP2_SNAPSHOT = 'https://snapshot.ubuntu.com/ubuntu/20260703T000000Z/'


def load_lock(path):
    lock = json.loads(path.read_text(encoding='utf-8'))
    if (lock.get('schemaVersion') != 1 or lock.get('runner') != 'ubuntu-24.04'
            or set(lock.get('packages', {})) != EXPECTED
            or lock.get('postgresPrefix') != '/usr/lib/postgresql/16'
            or lock.get('minimumFreeBytes') != 8 * 1024**3
            or any(not re.fullmatch(r'[0-9][A-Za-z0-9.+:~_-]{0,100}', version)
                   for version in lock['packages'].values())):
        raise ValueError('Invalid reviewed hosted dependency lock')
    return lock


def transaction(plan):
    if re.search(r'^Remv\s', plan, re.M):
        raise ValueError('Dependency plan would remove software')
    return [{'package': name, 'version': version}
            for name, version in re.findall(r'^Inst ([a-z0-9.+:-]+)(?: \[[^\]]+\])? \((\S+)', plan, re.M)]


def archived_http2(lock, destination, run, opener=urllib.request.urlopen):
    """Use the approved Ubuntu binary after live mirrors retire it; trust signed APT metadata."""
    version = lock['packages']['libnghttp2-dev']
    metadata = run(['apt-cache', 'show', 'libnghttp2-dev=' + version], check=True,
                   capture_output=True, text=True, timeout=60).stdout
    filename = 'pool/main/n/nghttp2/libnghttp2-dev_' + version + '_amd64.deb'
    records = []
    for stanza in metadata.strip().split('\n\n'):
        fields = dict(re.findall(r'^([A-Za-z0-9-]+): (.*)$', stanza, re.M))
        if (fields.get('Package') == 'libnghttp2-dev' and fields.get('Version') == version
                and fields.get('Architecture') == 'amd64' and fields.get('Filename') == filename):
            records.append((fields.get('SHA256', ''), fields.get('Size', '')))
    if len(set(records)) != 1:
        raise RuntimeError('Missing unique approved HTTP/2 binary in signed APT indexes')
    digest, size_text = records[0]
    if not re.fullmatch(r'[a-f0-9]{64}', digest) or not re.fullmatch(r'[0-9]{1,7}', size_text):
        raise RuntimeError('Missing HTTP/2 archive digest or size')
    size = int(size_text)
    if not 0 < size <= 1024**2:
        raise RuntimeError('HTTP/2 archive exceeds the reviewed download bound')
    with opener(HTTP2_SNAPSHOT + filename, timeout=30) as response:
        if response.geturl() != HTTP2_SNAPSHOT + filename:
            raise RuntimeError('Unexpected HTTP/2 archive redirect')
        data = response.read(size + 1)
    if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
        raise RuntimeError('HTTP/2 archive differs from signed APT metadata')
    destination.write_bytes(data)
    return {'source': HTTP2_SNAPSHOT + filename, 'sha256': digest, 'bytes': size}


def provision(lock, run=subprocess.run):
    if sys.platform != 'linux' or os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
        raise RuntimeError('Installation requires an ephemeral GitHub-hosted Linux runner')
    initial_free = shutil.disk_usage(ROOT).free
    if initial_free < lock['minimumFreeBytes']:
        raise RuntimeError('At least 8 GiB free space is required')
    # A local .deb argument does not override an equal-version mirror candidate.
    # APT validates and uses its archive cache before requesting that candidate.
    # This job-owned cache is discarded with the ephemeral runner, not uploaded.
    cache = ROOT / 'build-function3/approved-apt'
    cache.mkdir(parents=True, exist_ok=True)
    binary = cache / ('libnghttp2-dev_' + lock['packages']['libnghttp2-dev'] + '_amd64.deb')
    archive = archived_http2(lock, binary, run)
    pins = [name + '=' + version for name, version in sorted(lock['packages'].items())]
    options = ['-o', 'Dir::Cache::archives=' + str(cache), 'install', '--no-install-recommends', '--no-remove', *pins]
    plan = run(['apt-get', '--simulate', *options], check=True, capture_output=True, text=True, timeout=60)
    changes = transaction(plan.stdout)
    for row in changes:
        if row['package'] in lock['packages'] and row['version'] != lock['packages'][row['package']]:
            raise RuntimeError('APT changed a reviewed package version')
    run(['sudo', '-n', 'apt-get', '--yes', *options], check=True, timeout=180)
    for name, version in lock['packages'].items():
        found = run(['dpkg-query', '-W', '-f', '${Version}', name], check=True, capture_output=True, text=True, timeout=10)
        if found.stdout.strip() != version:
            raise RuntimeError('Installed dependency differs from the reviewed version')
    prefix = Path(lock['postgresPrefix'])
    if not all((prefix / 'bin' / name).is_file() and os.access(prefix / 'bin' / name, os.X_OK)
               for name in ('initdb', 'pg_ctl', 'createdb', 'psql')):
        raise RuntimeError('Existing PostgreSQL toolchain is incomplete')
    destination = os.environ.get('GITHUB_ENV')
    if not destination:
        raise RuntimeError('Missing GitHub job environment file')
    with open(destination, 'a', encoding='utf-8') as stream:
        stream.write('PG_PREFIX=' + str(prefix) + '\n')
        stream.write('NEBULA_CI_BASELINE_FREE=' + str(initial_free) + '\n')
    return {'packages': changes, 'http2Archive': archive}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--install-approved', action='store_true')
    args = parser.parse_args()
    if not args.install_approved:
        parser.error('Explicit --install-approved is required')
    output = ROOT / 'build-function3/hosted-business-preflight.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'passed': False, 'runnerOnly': True, 'productionDatabaseUsed': False}
    try:
        lock = load_lock(ROOT / '.github/hosted-linux-dependencies.json')
        report['approvedPackages'] = lock['packages']
        report['transaction'] = provision(lock)
        report['passed'] = True
    finally:
        output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
