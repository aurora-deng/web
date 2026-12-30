"""Install the reviewed Fleet toolchain only on an ephemeral Ubuntu 24.04 runner."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys

from hosted_business import failure_summary

ROOT = Path(__file__).resolve().parents[2]
GRPC_VERSION = '1.51.1-4.1build5'
PROTOBUF_VERSION = '3.21.12-8.2ubuntu0.4'
PINS = {name: GRPC_VERSION for name in (
    'libgrpc++-dev', 'libgrpc-dev', 'protobuf-compiler-grpc', 'libgrpc++1.51t64', 'libgrpc29t64')}
PINS.update({name: PROTOBUF_VERSION for name in (
    'libprotobuf-dev', 'protobuf-compiler', 'libprotobuf32t64', 'libprotobuf-lite32t64', 'libprotoc32t64')})
RELATED = {'libabsl-dev', 'libabsl20220623t64', 'libc-ares-dev', 'libc-ares2',
           'libre2-dev', 'libre2-10', 'libssl-dev', 'libssl3t64', 'zlib1g-dev', 'zlib1g',
           'pkgconf', 'pkgconf-bin', 'libpkgconf3', 'pkg-config'}
ARCHIVE_LIMIT = 64 * 1024**2
INSTALL_LIMIT = 256 * 1024**2
DISK_LIMIT = 8 * 1024**3


def reviewed_changes(text):
    """Reject removals, unreviewed packages, architecture changes and pin drift."""
    rows = {}
    for line in text.splitlines():
        line = line.strip()
        if line.startswith('Remv '):
            raise ValueError('Fleet transaction would remove software')
        if not line.startswith('Inst '):
            continue
        match = re.fullmatch(r'Inst ([a-z0-9.+-]+)(?::(amd64|all))?(?: \[([^\]]+)\])? \(([^\s]+) .+\)', line)
        if not match:
            raise ValueError('Unrecognized Fleet package transaction')
        name, _, old, version = match.groups()
        if name in rows or name not in PINS.keys() | RELATED:
            raise ValueError('Unreviewed or duplicate Fleet dependency')
        if not re.fullmatch(r'[0-9][A-Za-z0-9.+:~_-]{0,100}', version):
            raise ValueError('Invalid Fleet dependency version')
        if name in PINS and version != PINS[name]:
            raise ValueError('Fleet dependency differs from approved pin')
        if old is not None and name not in PINS:
            raise ValueError('Fleet transaction would upgrade an unrelated installed package')
        rows[name] = version
    return [{'package':name,'version':version} for name,version in sorted(rows.items())]


def package_metadata(text, name, version):
    identities = set()
    for stanza in text.strip().split('\n\n'):
        fields = dict(re.findall(r'^([A-Za-z0-9-]+): (.*)$', stanza, re.M))
        if fields.get('Package') != name or fields.get('Version') != version:
            continue
        if fields.get('Architecture') not in ('amd64','all'):
            continue
        digest, size, installed = (fields.get(k, '') for k in ('SHA256','Size','Installed-Size'))
        if (not re.fullmatch(r'[a-f0-9]{64}', digest) or not re.fullmatch(r'[0-9]{1,9}', size)
                or not re.fullmatch(r'[0-9]{1,9}', installed)):
            raise ValueError('Fleet dependency metadata lacks bounded size or digest')
        identities.add((digest,int(size),int(installed)*1024))
    if len(identities) != 1:
        raise ValueError('Missing unique Fleet package in signed APT metadata')
    digest, size, installed = identities.pop()
    if not 0 < size <= ARCHIVE_LIMIT or not 0 < installed <= INSTALL_LIMIT:
        raise ValueError('Fleet dependency exceeds reviewed size limit')
    return {'package':name,'version':version,'sha256':digest,'bytes':size,'installedBytes':installed}


def budget(rows):
    archives = sum(row['bytes'] for row in rows)
    installed = sum(row['installedBytes'] for row in rows)
    if archives > ARCHIVE_LIMIT or installed > INSTALL_LIMIT:
        raise ValueError('Fleet dependency transaction exceeds reviewed budget')
    return {'archiveBytes':archives,'installedBytesUpperBound':installed}


def verify_archives(cache, rows):
    found = {}
    for file in cache.glob('*.deb'):
        if file.is_symlink() or not file.is_file() or file.stat().st_size > ARCHIVE_LIMIT:
            raise ValueError('Invalid Fleet archive cache entry')
        digest = hashlib.sha256(file.read_bytes()).hexdigest()
        if digest in found:
            raise ValueError('Duplicate Fleet archive')
        found[digest] = file.stat().st_size
    expected = {row['sha256']:row['bytes'] for row in rows}
    if len(expected) != len(rows) or found != expected:
        raise ValueError('Fleet archives differ from signed dependency plan')


def provision(run=subprocess.run, checkpoint=lambda stage, details=None: None):
    checkpoint('runner-preflight')
    if (sys.platform != 'linux' or platform.machine() != 'x86_64'
            or os.environ.get('GITHUB_ACTIONS') != 'true'
            or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted'):
        raise RuntimeError('Fleet installation requires an ephemeral GitHub-hosted Ubuntu runner')
    release = Path('/etc/os-release').read_text(encoding='utf-8')
    if not re.search(r'^ID=ubuntu$',release,re.M) or not re.search(r'^VERSION_ID="24\.04"$',release,re.M):
        raise RuntimeError('Fleet installation requires Ubuntu 24.04')
    baseline = shutil.disk_usage(ROOT).free
    if baseline < DISK_LIMIT:
        raise RuntimeError('Fleet installation requires 8 GiB free space')
    destination = os.environ.get('GITHUB_ENV')
    if not destination:
        raise RuntimeError('Missing ephemeral runner environment file')
    keyring = Path('/usr/share/keyrings/ubuntu-archive-keyring.gpg')
    if not keyring.is_file():
        raise RuntimeError('Ubuntu archive keyring is unavailable')
    cache = ROOT / 'build-function3/approved-fleet-apt'
    cache.mkdir(parents=True, exist_ok=False)
    (cache/'lists/partial').mkdir(parents=True)
    (cache/'archives/partial').mkdir(parents=True)
    source = cache/'official.list'
    source.write_text(''.join(f'deb [arch=amd64 signed-by={keyring}] {url} {suite} main universe\n'
                             for url,suite in (
                                 ('https://archive.ubuntu.com/ubuntu/','noble'),
                                 ('https://archive.ubuntu.com/ubuntu/','noble-updates'),
                                 ('https://security.ubuntu.com/ubuntu/','noble-security'))),encoding='utf-8')
    indexes = ['-o','Dir::Etc::sourcelist='+str(source),'-o','Dir::Etc::sourceparts=-',
               '-o','Dir::State::lists='+str(cache/'lists'),'-o','Dir::Cache::pkgcache=',
               '-o','Dir::Cache::srcpkgcache=','-o','Acquire::Languages=none',
               '-o','Acquire::AllowInsecureRepositories=false','-o','Acquire::AllowDowngradeToInsecureRepositories=false',
               '-o','APT::Get::AllowUnauthenticated=false','-o','Acquire::Retries=0',
               '-o','Acquire::https::Timeout=30','-o','Acquire::GzipIndexes=true',
               '-o','Acquire::IndexTargets::deb::DEP-11::DefaultEnabled=false',
               '-o','Acquire::IndexTargets::deb::CNF::DefaultEnabled=false']
    env = dict(os.environ,LC_ALL='C',DEBIAN_FRONTEND='noninteractive')
    def invoke(args, timeout=60, check=True):
        return run(args,check=check,capture_output=True,text=True,timeout=timeout,env=env)
    checkpoint('signed-index')
    invoke(['apt-get',*indexes,'update','--error-on=any'],timeout=120)
    index_bytes = sum(file.stat().st_size for file in (cache/'lists').iterdir() if file.is_file())
    if index_bytes > ARCHIVE_LIMIT:
        raise RuntimeError('Fleet metadata cache exceeds download budget')
    base = ['-o','Dir::Cache::archives='+str(cache/'archives'),*indexes,
            'install','--no-install-recommends','--no-remove']
    pins = [name+'='+version for name,version in sorted(PINS.items())]
    checkpoint('apt-plan')
    changes = reviewed_changes(invoke(['apt-get','--simulate',*base,*pins]).stdout)
    rows = [package_metadata(invoke(['apt-cache',*indexes,'show',row['package']+'='+row['version']]).stdout,
                             row['package'],row['version']) for row in changes]
    sizes = budget(rows)
    if sizes['archiveBytes'] + index_bytes > ARCHIVE_LIMIT:
        raise RuntimeError('Fleet metadata and archives exceed download budget')
    detail = {'packages':rows,**sizes,'metadataCacheBytes':index_bytes}
    checkpoint('reviewed-transaction',detail)
    frozen = dict(PINS);frozen.update({row['package']:row['version'] for row in changes})
    frozen_pins = [name+'='+version for name,version in sorted(frozen.items())]
    def unchanged():
        if reviewed_changes(invoke(['apt-get','--simulate',*base,*frozen_pins]).stdout) != changes:
            raise RuntimeError('Fleet package plan changed after review')
    unchanged()
    checkpoint('apt-download')
    invoke(['sudo','-n','apt-get','--yes','--download-only',*base,*frozen_pins],timeout=180)
    verify_archives(cache/'archives',rows)
    unchanged()
    checkpoint('apt-install')
    invoke(['sudo','-n','apt-get','--yes','--no-download',*base,*frozen_pins],timeout=180)
    checkpoint('installed-version')
    for name,version in frozen.items():
        installed = invoke(['dpkg-query','-W','-f','${db:Status-Status}\t${Version}',name],timeout=10).stdout.strip()
        if installed != 'installed\t'+version:
            raise RuntimeError('Installed Fleet dependency differs from reviewed transaction')
    if baseline - shutil.disk_usage(ROOT).free > DISK_LIMIT:
        raise RuntimeError('Fleet installation exceeded disk budget')
    with open(destination,'a',encoding='utf-8') as stream:
        stream.write('NEBULA_CI_BASELINE_FREE='+str(baseline)+'\n')
    return detail


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--install-approved',action='store_true')
    args = parser.parse_args(argv)
    if not args.install_approved:
        parser.error('Explicit --install-approved is required')
    output = ROOT/'build-function3/hosted-fleet-dependencies.json'
    output.parent.mkdir(parents=True,exist_ok=True)
    report = {'passed':False,'runnerOnly':True,'approvedPackages':PINS,'installationAttempted':False}
    def checkpoint(stage, details=None):
        report['stage'] = stage
        if stage == 'apt-install':report['installationAttempted'] = True
        if details is not None:report['transaction'] = details
        output.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    try:
        report['transaction'] = provision(checkpoint=checkpoint)
        report['passed'] = True
        report['stage'] = 'complete'
    except Exception as error:
        report['failure'] = failure_summary(error)
    output.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
