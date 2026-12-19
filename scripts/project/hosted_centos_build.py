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
REQUIRED_TEST_SOURCES = {'examples/reliable_websocket_consumer.py', 'benchmarks/phase15_business_benchmark.py',
                         'benchmarks/phase15_aggregate.py'}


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


def snapshot_path(name):
    path = Path(name)
    roots = {'backend', 'client', 'frontend', 'shared', 'scripts', 'tests', 'tools', 'config', 'static', 'cmake'}
    return (not any(p.startswith('.') for p in path.parts) and '.local.' not in name
            and not name.endswith('.local') and '.env' not in path.name.lower()
            and path.suffix.lower() not in ('.key', '.pem', '.p12', '.pfx', '.db', '.sqlite', '.onnx')
            and path.name not in ('auth.json', 'credentials.json', 'secrets.json')
            and (path.parts[0] in roots or name.startswith('docs/contracts/')
                 or path.parts[0] in ('examples', 'benchmarks') and path.suffix == '.py'
                 or name in ('main.cpp', 'CMakeLists.txt', 'LICENSE')))


def snapshot_selection(names):
    selected = [name for name in names if name and snapshot_path(name)]
    missing = REQUIRED_TEST_SOURCES - set(selected)
    if missing:
        raise ValueError('Required acceptance sources are missing: ' + ', '.join(sorted(missing)))
    if len(selected) > 20000 or sum(len(name.encode('utf-8')) for name in selected) > 1024**2:
        raise ValueError('Source snapshot file list exceeded its bound')
    return selected


def source_snapshot(destination, revision):
    actual = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    if actual != revision:
        raise ValueError('Hosted source SHA changed before snapshot')
    names = subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', '-z', 'HEAD'], cwd=ROOT).decode().split('\0')
    selected = snapshot_selection(names)
    with destination.open('xb') as output:
        subprocess.run(['git', '--literal-pathspecs', 'archive', '--format=tar', 'HEAD', '--', *selected],
                       cwd=ROOT, stdout=output, check=True, timeout=60)
    if destination.stat().st_size > 512*1024**2:
        raise ValueError('Source snapshot exceeded its size bound')
    return {'sha256': hashlib.sha256(destination.read_bytes()).hexdigest(), 'files': len(selected),
            'bytes': destination.stat().st_size, 'gitCredentialsIncluded': False}


def run_attached(name, program, log, baseline, timeout):
    with log.open('wb') as stream:
        child = subprocess.Popen(['docker', 'start', '-a', '-i', name], stdin=subprocess.PIPE, stdout=stream, stderr=stream)
        try:
            child.stdin.write(program.encode()); child.stdin.close()
            deadline = time.monotonic() + timeout
            while child.poll() is None:
                if baseline - shutil.disk_usage(ROOT).free > 8*1024**3:
                    raise RuntimeError('CentOS gate exceeded its 8 GiB space budget')
                if time.monotonic() > deadline:
                    raise RuntimeError('CentOS container exceeded its stage deadline')
                time.sleep(1)
            return child.returncode
        finally:
            if child.poll() is None: child.terminate(); child.wait(timeout=10)


def business_command(image, name, owner, revision):
    return ['docker', 'create', '-i', '--name', name, '--label', 'nebula.centos-run=' + owner,
        '--platform=linux/amd64', '--network=none', '--user=65534:65534', '--memory=3g', '--pids-limit=512',
        '--cpus=2', '--cap-drop=ALL', '--security-opt=no-new-privileges',
        '--env=NEBULA_SOURCE_REVISION=' + revision, '--env=LC_ALL=C.UTF-8', image, '/usr/bin/python3.11', '-u', '-']


def business_stages(dependency_container, owner, output, report, baseline):
    revision = report['revision']
    if not isinstance(revision, str) or not re.fullmatch(r'[a-f0-9]{40}', revision):
        raise ValueError('Full source SHA is required for the compatible build')
    source = output.parent / 'centos-source.tar'
    report['sourceSnapshot'] = source_snapshot(source, revision)
    program = (ROOT / 'scripts/project/centos_business.py').read_text(encoding='utf-8')
    build_name, verify_name = 'nebula-centos-build-' + owner, 'nebula-centos-verify-' + owner
    delivery = output.parent / 'centos-delivery'; delivery.mkdir(exist_ok=False)
    image = subprocess.check_output(['docker', 'commit', dependency_container], text=True, timeout=60).strip()
    if not re.fullmatch(r'sha256:[a-f0-9]{64}', image):
        raise ValueError('Unexpected owned dependency image identity')
    try:
        subprocess.run(business_command(image, build_name, owner, revision), check=True, capture_output=True, timeout=30)
        subprocess.run(['docker', 'cp', str(source), build_name + ':/work/source.tar'], check=True, capture_output=True, timeout=60)
        report['phase'] = 'offline-business-build-and-redis'
        try:
            code = run_attached(build_name, program + '\nbuild(' + repr(revision) + ')\n',
                                output.parent / 'centos-business.log', baseline, 17*60)
        finally:
            subprocess.run(['docker', 'cp', build_name + ':/out/.', str(delivery)], capture_output=True, timeout=60)
        proof_path = delivery / 'centos-business.json'
        if proof_path.exists():
            report['business'] = json.loads(proof_path.read_text())
            report['serviceStarted'] = report['business'].get('temporaryServicesStarted') is True
            report['temporaryServicesOnly'] = True
        if code or report.get('business', {}).get('passed') is not True:
            raise RuntimeError('CentOS offline business build failed; see structured business evidence')
        report.update(buildCompleted=True, serviceStarted=True, temporaryServicesOnly=True)
        subprocess.run(business_command(image, verify_name, owner, revision), check=True, capture_output=True, timeout=30)
        subprocess.run(['docker', 'cp', str(source), verify_name + ':/work/source.tar'], check=True, capture_output=True, timeout=60)
        archive = delivery / 'delivery/nebula-linux-x86_64.tar.gz'
        subprocess.run(['docker', 'cp', str(archive), verify_name + ':/work/release.tar.gz'], check=True, capture_output=True, timeout=60)
        report['phase'] = 'independent-container-extraction'
        try:
            code = run_attached(verify_name, program + '\nverify(' + repr(revision) + ')\n',
                                output.parent / 'centos-extraction.log', baseline, 3*60)
        finally:
            subprocess.run(['docker', 'cp', verify_name + ':/out/centos9-abi.json', str(output.parent / 'centos9-abi.json')],
                           capture_output=True, timeout=30)
        proof_path = output.parent / 'centos9-abi.json'
        if proof_path.exists(): report['abi'] = json.loads(proof_path.read_text())
        if code or report.get('abi', {}).get('passed') is not True:
            raise RuntimeError('Independent CentOS runtime extraction failed')
        if report['abi']['archiveSha256'] != report['business']['archiveSha256']:
            raise ValueError('Independent runtime proof belongs to another archive')
        report.update(applicationAbiTested=True, phase='compatible-business-and-redis-verified')
    finally:
        remove_owned(verify_name, owner); remove_owned(build_name, owner)
        found = subprocess.run(['docker', 'image', 'inspect', '--format', '{{index .Config.Labels "nebula.centos-run"}}', image],
                               capture_output=True, text=True, timeout=15)
        if found.returncode == 0 and found.stdout.strip() == owner:
            subprocess.run(['docker', 'image', 'rm', image], check=True, capture_output=True, timeout=30)


def execute(lock, output, report, build_business=False):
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
        report.update(phase='dependencies-verified', softwareInstalled=True)
        if build_business:
            business_stages(name, owner, output, report, baseline)
        report['passed'] = True
    finally:
        remove_owned(name, owner)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--provision-approved', action='store_true')
    mode.add_argument('--build-approved', action='store_true')
    args = parser.parse_args()
    output = ROOT / 'build-function3/centos9-build.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'schema': 1, 'passed': False, 'revision': os.environ.get('GITHUB_SHA'), 'image': IMAGE,
              'buildCompleted': False, 'applicationAbiTested': False, 'vmUsed': False,
              'softwareInstalled': False, 'serviceStarted': False, 'sourceMountedDuringInstall': False}
    try:
        execute(load_lock(ROOT / '.github/hosted-centos-dependencies.json'), output, report, args.build_approved)
    except Exception as error:
        report['passed'] = False
        report['failure'] = str(error) if isinstance(error, (ValueError, RuntimeError)) else type(error).__name__
        if report.get('dependencies', {}).get('failure'):
            report['dependencyFailure'] = report['dependencies']['failure']
        if report.get('business', {}).get('passed') is False:
            report['businessFailure'] = {key: value for key, value in report['business'].items()
                if key in ('phase','failure','exitCode','binaryBuilt','cmakeConfigured','stageLog','diagnostics','failedTests','skippedTests','ctest','redis','businessCompleted')}
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: value for key, value in report.items() if key not in ('inventory', 'dependencies', 'business')}))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
