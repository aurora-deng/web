"""Approved dependency transaction, executed only inside the owned disposable container.

No project mounts, credentials, database records or host configuration are used.
DNF is imported only after the container guard, so unit tests remain offline.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.parse
import urllib.request

EPEL_FINGERPRINT = 'FF8AD1344597106ECE813B918A3872BF3228467C'
REPOS = {
    'baseos': 'https://mirror.stream.centos.org/9-stream/BaseOS/x86_64/os/',
    'appstream': 'https://mirror.stream.centos.org/9-stream/AppStream/x86_64/os/',
    'crb': 'https://mirror.stream.centos.org/9-stream/CRB/x86_64/os/',
    'epel': 'https://dl.fedoraproject.org/pub/epel/9/Everything/x86_64/',
}


def key_fingerprint(armor):
    """Compute the v4 primary public-key fingerprint; never parse secret keys."""
    text = armor.decode('ascii')
    if not text.startswith('-----BEGIN PGP PUBLIC KEY BLOCK-----\n') or len(armor) > 16384:
        raise ValueError('Invalid EPEL public-key armor')
    body = text.split('\n\n', 1)[1].split('-----END PGP PUBLIC KEY BLOCK-----', 1)[0]
    data = base64.b64decode(''.join(line for line in body.splitlines() if not line.startswith('=')), validate=True)
    keys, offset = [], 0
    while offset < len(data):
        first = data[offset]; offset += 1
        if not first & 0x80:
            raise ValueError('Invalid public-key packet')
        if first & 0x40:
            tag = first & 63
            size = data[offset]; offset += 1
            if 192 <= size < 224:
                size = ((size - 192) << 8) + data[offset] + 192; offset += 1
            elif size == 255:
                size = int.from_bytes(data[offset:offset+4], 'big'); offset += 4
            elif size >= 224:
                raise ValueError('Partial public-key packet not accepted')
        else:
            tag, count = (first >> 2) & 15, 1 << (first & 3)
            if count == 8:
                raise ValueError('Indeterminate public-key packet not accepted')
            size = int.from_bytes(data[offset:offset+count], 'big'); offset += count
        packet = data[offset:offset+size]; offset += size
        if len(packet) != size:
            raise ValueError('Truncated public-key packet')
        if tag == 6:
            if not packet or packet[0] != 4 or size > 65535:
                raise ValueError('Unsupported public-key fingerprint format')
            keys.append(hashlib.sha1(b'\x99' + size.to_bytes(2, 'big') + packet).hexdigest().upper())
        elif tag in (5, 7):
            raise ValueError('Secret keys are forbidden')
    if len(keys) != 1:
        raise ValueError('Expected exactly one primary public key')
    return keys[0]


def approved_url(url):
    p = urllib.parse.urlsplit(url)
    hosts = {'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com',
             'dl.fedoraproject.org', 'download-ib01.fedoraproject.org'}
    if p.scheme != 'https' or p.hostname not in hosts or p.port not in (None, 443) or p.username or p.password:
        raise ValueError('Dependency left its approved HTTPS source')
    return url


class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        approved_url(new_url)
        return super().redirect_request(request, fp, code, message, headers, new_url)


def download(url, limit):
    approved_url(url)
    with urllib.request.build_opener(Redirect()).open(url, timeout=30) as reply:
        approved_url(reply.geturl())
        data = reply.read(limit + 1)
    if len(data) > limit:
        raise ValueError('Dependency download exceeded its bound')
    return data


def validate_transaction(rows, removals, lock):
    if removals:
        raise ValueError('RPM transaction would replace or remove an installed base package')
    if len(rows) > 256 or any(type(r[k]) is not int or r[k] < 0 for r in rows
                             for k in ('downloadBytes', 'installedBytes')):
        raise ValueError('RPM transaction contains invalid sizes or too many dependencies')
    if (sum(r['downloadBytes'] for r in rows) + lock['curl']['bytes'] > lock['maximumDownloadBytes']
            or sum(r['installedBytes'] for r in rows) > lock['maximumInstalledBytes']):
        raise ValueError('RPM transaction exceeds the approved dependency budget')
    for row in rows:
        if (row['repository'] not in REPOS or row['arch'] not in ('x86_64', 'noarch')
                or not row['license'] or not re.fullmatch(r'[a-zA-Z0-9+_.-]+', row['name'])):
            raise ValueError('RPM transaction includes an unreviewed origin or architecture')
        if row['name'] in lock['packages'] and row['version'] != lock['packages'][row['name']]:
            raise ValueError('RPM transaction changed a fixed dependency version')
        if row['repository'] == 'epel' and row['name'] not in ('libsodium', 'libsodium-devel', 'gtest', 'gtest-devel', 'gmock'):
            raise ValueError('EPEL is restricted to the approved Sodium and GTest packages')


def provision(lock, output):
    if (os.name != 'posix' or os.geteuid() != 0 or not Path('/.dockerenv').exists()
            or os.environ.get('NEBULA_HOSTED_CENTOS_APPROVED') != 'true'
            or subprocess.check_output(['getconf', 'GNU_LIBC_VERSION'], text=True).strip() != 'glibc 2.34'):
        raise RuntimeError('Provisioning requires the explicitly approved owned CentOS container')
    work = Path('/opt/approved'); work.mkdir(exist_ok=False)
    report = {'schema': 1, 'passed': False, 'softwareInstalled': False, 'serviceStarted': False,
              'projectMounted': False, 'phase': 'verify-public-key'}
    def save():
        output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    try:
        import dnf
        import dnf.module.module_base
        key = download('https://dl.fedoraproject.org/pub/epel/RPM-GPG-KEY-EPEL-9', 16384)
        if key_fingerprint(key) != EPEL_FINGERPRINT or lock['epelKeyFingerprint'] != EPEL_FINGERPRINT:
            raise ValueError('EPEL public-key fingerprint mismatch')
        key_path = work / 'epel9-public.asc'; key_path.write_bytes(key)
        centos_key = Path('/etc/pki/rpm-gpg/RPM-GPG-KEY-centosofficial')
        if not centos_key.is_file():
            raise ValueError('The fixed image lacks its official CentOS signing key')
        subprocess.run(['rpmkeys', '--import', str(centos_key), str(key_path)], check=True)
        report['publicKeyFingerprint'] = EPEL_FINGERPRINT
        report['phase'] = 'resolve-fixed-transaction'; save()
        with dnf.Base() as base:
            base.conf.cachedir = str(work / 'cache')
            base.conf.install_weak_deps = False
            base.conf.gpgcheck = True
            base.conf.assumeyes = True
            base.conf.best = True
            base.conf.obsoletes = False
            for name, url in REPOS.items():
                repo = base.repos.add_new_repo(name, base.conf, baseurl=[url])
                repo.gpgcheck = True
                repo.sslverify = True
                repo.skip_if_unavailable = False
                repo.timeout = 30
                repo.retries = 2
                if name == 'epel':
                    repo.includepkgs = ['libsodium', 'libsodium-devel', 'gtest', 'gtest-devel', 'gmock']
            base.fill_sack(load_system_repo=True)
            dnf.module.module_base.ModuleBase(base).enable(['postgresql:16'])
            for name, version in sorted(lock['packages'].items()):
                base.install(name + '-' + version, strict=True)
            base.resolve()
            packages = list(base.transaction.install_set)
            rows = [{'name': p.name, 'version': p.version + '-' + p.release, 'epoch': str(p.epoch),
                     'arch': p.arch, 'repository': p.reponame, 'downloadBytes': p.downloadsize,
                     'installedBytes': p.installsize, 'license': p.license} for p in packages]
            removals = [{'name': p.name, 'version': p.version + '-' + p.release, 'arch': p.arch}
                        for p in base.transaction.remove_set]
            report.update(packages=rows, removedOrReplaced=sorted(removals, key=lambda p: p['name']))
            save()
            validate_transaction(rows, removals, lock)
            report['phase'] = 'download-and-verify-rpms'; save()
            base.download_packages(packages)
            for package, row in zip(packages, rows):
                archive = Path(package.localPkg())
                if archive.stat().st_size != row['downloadBytes']:
                    raise ValueError('Downloaded RPM size changed')
                row['sha256'] = hashlib.sha256(archive.read_bytes()).hexdigest()
                checked = subprocess.run(['rpmkeys', '--checksig', '--verbose', str(archive)],
                                         capture_output=True, text=True, timeout=15)
                if checked.returncode or re.search(r'NOT OK|NOKEY|NOTTRUSTED', checked.stdout + checked.stderr):
                    raise ValueError('RPM signature verification failed')
                if not re.search(r'Signature.*: OK', checked.stdout):
                    raise ValueError('RPM has no verified official signature')
                row['signatureVerified'] = True
            curl = download(lock['curl']['url'], lock['curl']['bytes'])
            if len(curl) != lock['curl']['bytes'] or hashlib.sha256(curl).hexdigest() != lock['curl']['sha256']:
                raise ValueError('curl source archive does not match the approved digest')
            (work / 'curl.tar.xz').write_bytes(curl)
            report['curl'] = {k: lock['curl'][k] for k in ('version', 'bytes', 'sha256', 'license')}
            report['downloadedCacheBytes'] = sum(p.stat().st_size for p in work.rglob('*') if p.is_file())
            if report['downloadedCacheBytes'] > lock['maximumDownloadBytes']:
                raise ValueError('RPM metadata and archives exceeded the total download budget')
            report.update(phase='install-verified-transaction', installationAttempted=True); save()
            base.do_transaction()
        for name, version in lock['packages'].items():
            found = subprocess.check_output(['rpm', '-q', '--qf', '%{VERSION}-%{RELEASE}', name], text=True)
            if found != version:
                raise ValueError('Installed RPM differs from its fixed version: ' + name)
        for name in ('/work', '/out', '/opt/nebula-curl/8.24.0'):
            path = Path(name); path.mkdir(parents=True, exist_ok=True); os.chown(path, 65534, 65534)
        processes = []
        for path in Path('/proc').glob('[0-9]*/comm'):
            try: processes.append(path.read_text().strip())
            except OSError: pass
        if any(name in ('postgres', 'postmaster', 'redis-server') for name in processes):
            report['serviceStarted'] = True
            raise ValueError('Dependency installation unexpectedly started a database service')
        report.update(passed=True, softwareInstalled=True, phase='dependencies-verified')
    except Exception as error:
        report['failure'] = (str(error)[:1500] if isinstance(error, (ValueError, RuntimeError))
                             else type(error).__name__ + ': ' + str(error)[:1500])
        raise
    finally:
        save()
    return report
