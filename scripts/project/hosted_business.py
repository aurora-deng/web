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
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
EXPECTED = {'libsodium-dev', 'libgtest-dev', 'libcurl4-openssl-dev', 'libnghttp2-dev'}
HTTP2_SNAPSHOT = 'https://snapshot.ubuntu.com/ubuntu/20260703T000000Z/'
CURL_SOURCE = 'https://security.ubuntu.com/ubuntu/'
CURL_ARCHIVE_MIRROR = 'https://snapshot.ubuntu.com/ubuntu/20261230T000000Z/'
CURL_PACKAGES = {'libcurl4-openssl-dev', 'libcurl4t64', 'curl', 'libcurl3t64-gnutls'}


class NoArchiveRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        return None


def open_curl_archive(url, timeout):
    return urllib.request.build_opener(NoArchiveRedirect()).open(url, timeout=timeout)


def load_lock(path):
    lock = json.loads(path.read_text(encoding='utf-8'))
    if (lock.get('schemaVersion') != 1 or lock.get('runner') != 'ubuntu-24.04'
            or set(lock.get('packages', {})) != EXPECTED
            or lock.get('postgresPrefix') != '/usr/lib/postgresql/16'
            or lock.get('minimumFreeBytes') != 8 * 1024**3
            or any(not re.fullmatch(r'[0-9][A-Za-z0-9.+:~_-]{0,100}', version)
                   for version in lock['packages'].values())):
        raise ValueError('Invalid reviewed hosted dependency lock')
    security = lock.get('curlSecurity', {})
    if (security.get('version') != lock['packages']['libcurl4-openssl-dev']
            or set(security.get('archives', {})) != CURL_PACKAGES
            or any(not isinstance(row, dict) or set(row) != {'bytes', 'sha256'} or type(row['bytes']) is not int
                   or not 0 < row['bytes'] <= 1024**2
                   or not re.fullmatch(r'[a-f0-9]{64}', row['sha256'])
                   for row in security['archives'].values())
            or sum(row['bytes'] for row in security['archives'].values()) > 1355128):
        raise ValueError('Invalid reviewed curl security archives')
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


def archived_curl(lock, cache, run, opener=open_curl_archive, checkpoint=lambda stage: None):
    """Verify official signed metadata in job-owned lists, retaining the other approved indexes."""
    security = lock['curlSecurity']
    version = security['version']
    keyring = Path('/usr/share/keyrings/ubuntu-archive-keyring.gpg')
    if not keyring.is_file():
        raise RuntimeError('Existing Ubuntu archive keyring is unavailable')
    metadata = cache / 'curl-security'
    (metadata / 'lists/partial').mkdir(parents=True, exist_ok=True)
    sources = metadata / 'official.list'
    sources.write_text('deb [arch=amd64 signed-by=' + keyring.as_posix() + '] '
                       + CURL_SOURCE + ' noble-security main\n', encoding='utf-8')
    indexes = ['-o', 'Dir::Etc::sourcelist=' + str(sources), '-o', 'Dir::Etc::sourceparts=-',
               '-o', 'Dir::State::lists=' + str(metadata / 'lists'),
               '-o', 'Dir::Cache::pkgcache=', '-o', 'Dir::Cache::srcpkgcache=',
               '-o', 'Acquire::AllowInsecureRepositories=false',
               '-o', 'Acquire::AllowDowngradeToInsecureRepositories=false',
               '-o', 'APT::Get::AllowUnauthenticated=false',
               '-o', 'Acquire::Languages=none', '-o', 'Acquire::Retries=0',
               '-o', 'Acquire::https::Timeout=30']
    # No sudo and no global source/index changes. A bad or expired signature is fatal.
    checkpoint('curl-signature-index')
    run(['apt-get', *indexes, 'update', '--error-on=any'], check=True,
        capture_output=True, text=True, timeout=120)
    required = {'libcurl4-openssl-dev', 'libcurl4t64'}
    # The preinstalled curl CLI requires exactly the same libcurl4t64 version.
    # GnuTLS libcurl is independent: do not upgrade it merely because it exists.
    for package in ('curl',):
        installed = run(['dpkg-query', '-W', '-f', '${db:Status-Status}', package],
                        check=False, capture_output=True, text=True, timeout=10)
        if installed.returncode == 0 and installed.stdout.strip() == 'installed':
            required.add(package)
    result = []
    for package in sorted(required):
        row = security['archives'][package]
        filename = 'pool/main/c/curl/' + package + '_' + version + '_amd64.deb'
        checkpoint('curl-metadata/' + package)
        records = run(['apt-cache', *indexes, 'show', package + '=' + version], check=True,
                      capture_output=True, text=True, timeout=60).stdout
        matches = []
        for stanza in records.strip().split('\n\n'):
            fields = dict(re.findall(r'^([A-Za-z0-9-]+): (.*)$', stanza, re.M))
            if fields.get('Package') == package and fields.get('Version') == version and fields.get('Architecture') == 'amd64':
                matches.append((fields.get('Filename'), fields.get('SHA256'), fields.get('Size')))
        if not matches or set(matches) != {(filename, row['sha256'], str(row['bytes']))}:
            raise RuntimeError('curl archive differs from reviewed and signed APT metadata')
        url = CURL_SOURCE + filename
        checkpoint('curl-download/' + package)
        source=url;primary_status=None
        try:
            response=opener(url, timeout=30)
        except urllib.error.HTTPError as error:
            # 用户已确认的同一 Ubuntu 发布物固定快照；索引、版本、摘要及认证方式保持。
            # 认证失败、限流、重定向、TLS 与摘要错误均不触发此回退。
            if error.code not in (403,404) or error.geturl()!=url:raise
            primary_status=error.code;error.close()
            source=CURL_ARCHIVE_MIRROR+filename
            checkpoint('curl-download-mirror/' + package)
            response=opener(source, timeout=30)
        with response:
            if response.geturl() != source:
                raise RuntimeError('Unexpected curl archive redirect')
            data = response.read(row['bytes'] + 1)
        checkpoint('curl-digest/' + package)
        if len(data) != row['bytes'] or hashlib.sha256(data).hexdigest() != row['sha256']:
            raise RuntimeError('curl archive download differs from its reviewed digest')
        target = cache / filename.rsplit('/', 1)[1]
        target.write_bytes(data)
        receipt={'package': package, 'version': version, 'source': source,
                 'sha256': row['sha256'], 'bytes': row['bytes']}
        if primary_status is not None:receipt['primaryHttpStatus']=primary_status
        result.append(receipt)
    return result


def provision(lock, run=subprocess.run, checkpoint=lambda stage: None):
    checkpoint('runner-preflight')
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
    checkpoint('http2-archive')
    archive = archived_http2(lock, binary, run)
    checkpoint('curl-security-archives')
    curl_archives = archived_curl(lock, cache, run, checkpoint=checkpoint)
    pins = [name + '=' + version for name, version in sorted(lock['packages'].items())]
    sources = [arg for row in curl_archives for arg in ('--with-source',
               str(cache / row['source'].rsplit('/', 1)[1]))]
    related = {row['package']: row['version'] for row in curl_archives}
    pins += [name + '=' + version for name, version in sorted(related.items()) if name not in lock['packages']]
    options = ['-o', 'Dir::Cache::archives=' + str(cache), *sources,
               'install', '--no-install-recommends', '--no-remove', *pins]
    checkpoint('apt-plan')
    plan = run(['apt-get', '--simulate', *options], check=True, capture_output=True, text=True, timeout=60)
    changes = transaction(plan.stdout)
    reviewed = {**lock['packages'], **{name: lock['curlSecurity']['version'] for name in CURL_PACKAGES}}
    for row in changes:
        name = row['package'].split(':', 1)[0]
        if name in reviewed and row['version'] != reviewed[name]:
            raise RuntimeError('APT changed a reviewed package version')
    checkpoint('apt-install')
    # Keep raw package-manager output out of logs and uploaded diagnostics.
    # A failed transaction may already have applied some packages; do not mark it as rolled back.
    run(['sudo', '-n', 'apt-get', '--yes', *options], check=True, capture_output=True, text=True, timeout=180)
    checkpoint('installed-version')
    for name, version in {**lock['packages'], **related}.items():
        found = run(['dpkg-query', '-W', '-f', '${Version}', name], check=True, capture_output=True, text=True, timeout=10)
        if found.stdout.strip() != version:
            raise RuntimeError('Installed dependency differs from the reviewed version')
    checkpoint('postgres-preflight')
    prefix = Path(lock['postgresPrefix'])
    if not all((prefix / 'bin' / name).is_file() and os.access(prefix / 'bin' / name, os.X_OK)
               for name in ('initdb', 'pg_ctl', 'createdb', 'psql')):
        raise RuntimeError('Existing PostgreSQL toolchain is incomplete')
    checkpoint('job-environment')
    destination = os.environ.get('GITHUB_ENV')
    if not destination:
        raise RuntimeError('Missing GitHub job environment file')
    with open(destination, 'a', encoding='utf-8') as stream:
        stream.write('PG_PREFIX=' + str(prefix) + '\n')
        stream.write('NEBULA_CI_BASELINE_FREE=' + str(initial_free) + '\n')
    return {'packages': changes, 'http2Archive': archive, 'curlArchives': curl_archives}


def failure_summary(error):
    """Only a bounded category and numeric status leave the failing operation."""
    if isinstance(error, subprocess.TimeoutExpired):
        return {'kind': 'deadline-exceeded'}
    if isinstance(error, subprocess.CalledProcessError):
        summary = {'kind': 'command-failed'}
        if type(error.returncode) is int and -255 <= error.returncode <= 255:
            summary['exitCode'] = error.returncode
        return summary
    if isinstance(error, urllib.error.HTTPError):
        summary = {'kind': 'download-failed'}
        if type(error.code) is int and 100 <= error.code <= 599:
            summary['httpStatus'] = error.code
        return summary
    if isinstance(error, urllib.error.URLError):
        return {'kind': 'download-failed'}
    if isinstance(error, (ValueError, RuntimeError)):
        return {'kind': 'validation-failed'}
    if isinstance(error, OSError):
        return {'kind': 'os-failed'}
    return {'kind': 'unexpected-failure'}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--install-approved', action='store_true')
    args = parser.parse_args(argv)
    if not args.install_approved:
        parser.error('Explicit --install-approved is required')
    output = ROOT / 'build-function3/hosted-business-preflight.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'passed': False, 'runnerOnly': True, 'productionDatabaseUsed': False,
              'stage': 'approved-lock', 'installationAttempted': False}
    def checkpoint(stage):
        report['stage'] = stage
        if stage == 'apt-install':
            report['installationAttempted'] = True
    try:
        lock = load_lock(ROOT / '.github/hosted-linux-dependencies.json')
        report['approvedPackages'] = lock['packages']
        report['transaction'] = provision(lock, checkpoint=checkpoint)
        report['passed'] = True
        report['stage'] = 'complete'
    except Exception as error:
        report['failure'] = failure_summary(error)
    finally:
        output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
