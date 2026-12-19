"""Offline CentOS business, Redis and portable-runtime acceptance inside an owned container."""
from contextlib import contextmanager, closing
import ctypes
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import time
import xml.etree.ElementTree as ET

SOURCE = Path('/work/source')
OUTPUT = Path('/out')
CURL = Path('/opt/nebula-curl/8.24.0')


def extract_owned(archive, destination, maximum=512*1024**2):
    destination.mkdir(parents=True, exist_ok=False)
    total, names = 0, set()
    with tarfile.open(archive, 'r:*') as bundle:
        for item in bundle:
            name = item.name.rstrip('/') if item.isdir() else item.name
            path = PurePosixPath(name)
            if (name in ('', '.') or path.is_absolute() or path.as_posix() != name or '..' in path.parts
                    or '\\' in item.name or name in names or item.size < 0
                    or not (item.isfile() or item.isdir())):
                raise ValueError('Unsafe source archive entry')
            names.add(name); total += item.size
            if total > maximum or len(names) > 20000:
                raise ValueError('Source archive exceeded its extraction bounds')
            target = destination / name
            if item.isdir(): target.mkdir(parents=True, exist_ok=True); continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.extractfile(item) as source, target.open('xb') as output:
                shutil.copyfileobj(source, output)
            target.chmod(0o755 if item.mode & 0o111 else 0o644)


def run(command, log):
    print(json.dumps({'running': Path(str(command[0])).name, 'stageLog': log.name}), flush=True)
    with log.open('wb') as stream:
        try:
            subprocess.run(list(map(str, command)), cwd=SOURCE, check=True, stdout=stream, stderr=stream)
        except subprocess.CalledProcessError as error:
            error.stage_log = log
            raise


def failure_summary(log, build):
    result = {'binaryBuilt': (build/'webserver').is_file(), 'cmakeConfigured': (build/'CMakeCache.txt').is_file()}
    xml = build/'ctest.xml'
    if xml.is_file() and xml.stat().st_size <= 8*1024**2:
        cases = ET.parse(xml).findall('.//testcase')
        result['failedTests'] = [c.attrib.get('name', '')[:200] for c in cases
                                 if any(c.find(k) is not None for k in ('failure','error'))]
        result['skippedTests'] = [c.attrib.get('name', '')[:200] for c in cases if c.find('skipped') is not None]
    if log is not None and log.is_file():
        with log.open('rb') as stream:
            stream.seek(max(0, log.stat().st_size - 65536)); tail = stream.read().decode('utf-8', errors='replace')
        errors = [x for x in tail.splitlines() if re.search(
            r'error:|CMake Error|RuntimeError:|ValueError:|FileNotFoundError:|PermissionError:|TypeError:|ModuleNotFoundError:|AssertionError:', x)]
        safe = []
        for line in errors[-16:]:
            line = re.sub(r'https?://\S+', '<url>', line)
            line = re.sub(r'\b(host|user|dbname|password)=\S+', r'\1=<fixture>', line)
            line = re.sub(r'(?i)(authorization|cookie|token|password|secret)\s*[:=]\s*[^;,\n]+', r'\1=<redacted>', line)
            line = re.sub(r'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', '<redacted>', line)
            line = re.sub(r'/(?:[^\s\x27\x22,;()]+/)*([^/\s\x27\x22,;()]+)', r'<path>/\1', line)
            safe.append(line[:400])
        result.update(stageLog=log.name, diagnostics=safe)
    return result


@contextmanager
def redis_fixture(directory):
    directory.mkdir(exist_ok=False)
    with closing(socket.socket()) as reserved:
        reserved.bind(('127.0.0.1', 0)); port = reserved.getsockname()[1]
    with (directory / 'redis.log').open('wb') as log:
        child = subprocess.Popen(['redis-server', '--bind', '127.0.0.1', '--port', str(port),
            '--save', '', '--appendonly', 'no', '--protected-mode', 'yes', '--daemonize', 'no',
            '--dir', str(directory)], stdout=log, stderr=log)
        try:
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                if child.poll() is not None: raise RuntimeError('Owned Redis fixture exited')
                try:
                    with socket.create_connection(('127.0.0.1', port), timeout=.2) as client:
                        client.sendall(b'*1\r\n$4\r\nPING\r\n')
                        if client.recv(64) == b'+PONG\r\n': break
                except OSError: pass
                time.sleep(.1)
            else: raise RuntimeError('Owned Redis fixture did not become ready')
            yield port
        finally:
            if child.poll() is None:
                child.terminate()
                try: child.wait(timeout=5)
                except subprocess.TimeoutExpired: child.kill(); child.wait(timeout=5)


def license_owners(package, source_rpm, installed):
    if not re.fullmatch(r'[A-Za-z0-9+_.-]+\.src\.rpm', source_rpm) or installed.get(package) != source_rpm:
        raise ValueError('Runtime library source RPM identity is missing or inconsistent')
    return [package] + sorted(name for name, origin in installed.items() if name != package and origin == source_rpm)


def license_paths(metadata):
    paths = []
    for line in metadata.splitlines():
        name, flags = line.split('\t')
        path = PurePosixPath(name)
        legal_doc = path.name.upper().startswith(('COPYING','LICENSE','LICENCE','COPYRIGHT'))
        if (path.is_relative_to('/usr/share') and path.as_posix() == name and '..' not in path.parts
                and (int(flags) & 128 or int(flags) & 2 and legal_doc)):
            paths.append(name)
    return paths


def licenses_for(bundle, info, sources, curl_source):
    directory = bundle / 'runtime-licenses'; directory.mkdir()
    installed = dict(line.split('\t') for line in subprocess.check_output(
        ['rpm','-qa','--qf','%{NAME}\t%{SOURCERPM}\n'],text=True).splitlines())
    cache = {}
    records = []
    for soname, source in sources.items():
        if source.is_relative_to(CURL):
            package, version, license_name = 'curl', '8.24.0', 'curl license'
            source_rpm, owners = 'curl-8.24.0.tar.xz', ['curl']
            files = [('curl', curl_source / 'COPYING')]
        else:
            query = subprocess.check_output(['rpm', '-qf', '--qf', '%{NAME}\t%{VERSION}-%{RELEASE}\t%{LICENSE}\t%{SOURCERPM}', str(source)], text=True)
            package, version, license_name, source_rpm = query.split('\t')
            owners = license_owners(package, source_rpm, installed)
            files = []
            for owner in owners:
                if owner not in cache:
                    metadata = subprocess.check_output(['rpm','-q','--qf','[%{FILENAMES}\t%{FILEFLAGS}\n]',owner],text=True)
                    cache[owner] = [Path(p) for p in license_paths(metadata)
                                    if Path(p).is_file() and Path(p).resolve().is_relative_to('/usr/share')]
                files.extend((owner, path) for path in cache[owner])
        if not files: raise RuntimeError('Runtime library license text is missing: ' + soname)
        if package in ('libstdc++','libgcc') and not any(p.name == 'COPYING.RUNTIME' for _,p in files):
            raise RuntimeError('GCC runtime exception text is missing: ' + soname)
        selected = directory / package; selected.mkdir(exist_ok=True)
        copied, seen = [], set()
        for index, (owner, file) in enumerate(files):
            if file.stat().st_size > 2*1024**2: raise RuntimeError('License text exceeded its bound')
            content = file.read_bytes(); digest = hashlib.sha256(content).hexdigest()
            if digest in seen: continue
            seen.add(digest)
            target = selected / (str(index) + '-' + re.sub(r'[^A-Za-z0-9._+-]', '_', owner+'-'+file.name))
            if not target.exists(): target.write_bytes(content)
            copied.append(target.relative_to(bundle).as_posix())
        records.append({'soname': soname, 'package': package, 'version': version, 'sourceRpm': source_rpm,
                        'license': license_name, 'licenseOwners': owners, 'files': copied})
    (directory / 'inventory.json').write_text(json.dumps({'revision': info['revision'], 'libraries': records}, indent=2)+'\n')


def build(revision):
    if (os.name != 'posix' or os.geteuid() != 65534 or not Path('/.dockerenv').exists()
            or not re.fullmatch(r'[0-9a-f]{40}', revision) or os.environ.get('NEBULA_SOURCE_REVISION') != revision):
        raise RuntimeError('Business acceptance requires the approved unprivileged snapshot container')
    report = {'schema': 1, 'passed': False, 'revision': revision, 'machine': 'x86_64',
              'physicalMediaTested': False, 'vmUsed': False, 'phase': 'extract-reviewed-snapshot'}
    try:
        extract_owned('/work/source.tar', SOURCE)
        sys.path.insert(0, str(SOURCE / 'scripts/project'))
        from package_release import package, extract_payload
        from runtime_libs import prepare, libraries
        extract_owned('/opt/approved/curl.tar.xz', Path('/work/curl-source'), maximum=96*1024**2)
        curl_source = Path('/work/curl-source/curl-8.24.0')
        if not (curl_source / 'CMakeLists.txt').is_file(): raise RuntimeError('Unexpected curl archive layout')
        report['phase'] = 'build-approved-curl'
        run(['cmake', '-S', curl_source, '-B', '/work/curl-build', '-DCMAKE_BUILD_TYPE=Release',
            '-DCMAKE_INSTALL_PREFIX=' + str(CURL), '-DBUILD_CURL_EXE=OFF', '-DBUILD_SHARED_LIBS=ON',
            '-DBUILD_TESTING=OFF', '-DCURL_USE_OPENSSL=ON', '-DUSE_NGHTTP2=ON', '-DHTTP_ONLY=ON',
            '-DCURL_USE_LIBPSL=OFF', '-DCURL_USE_LIBSSH2=OFF', '-DCURL_ZLIB=OFF', '-DCURL_BROTLI=OFF',
            '-DCURL_ZSTD=OFF', '-DENABLE_ARES=OFF', '-DENABLE_THREADED_RESOLVER=ON'], Path('/work/curl-config.log'))
        run(['cmake', '--build', '/work/curl-build', '--parallel', '2'], Path('/work/curl-build.log'))
        run(['cmake', '--install', '/work/curl-build'], Path('/work/curl-install.log'))
        library = ctypes.CDLL(str(next(CURL.rglob('libcurl.so.4.*'))))
        library.curl_version.restype = ctypes.c_char_p
        library.curl_version.argtypes = []
        curl_version = library.curl_version().decode('ascii')
        if not curl_version.startswith('libcurl/8.24.0 ') or 'nghttp2/' not in curl_version:
            raise RuntimeError('Built libcurl lacks its approved version or HTTP/2 support')
        report['curlVersion'] = curl_version
        cache = Path('/work/initial.cmake')
        cache.write_text('set(Python3_EXECUTABLE /usr/bin/python3.11 CACHE FILEPATH "approved interpreter")\n')
        build_dir = SOURCE / 'build-centos'; report['phase'] = 'business-and-owned-redis'
        with redis_fixture(Path('/work/redis-owned')) as port:
            report['temporaryServicesStarted'] = True
            run([sys.executable, 'scripts/project/reproduce.py', 'business', '--with-otlp',
                '--curl-root', CURL, '--sodium-prefix', '/usr', '--postgres-prefix', '/usr',
                '--build-dir', build_dir, '--initial-cache', cache, '--test-redis-port', port, '--jobs', '2'],
                Path('/work/business.log'))
        reproduction = json.loads((build_dir / 'reproduction.json').read_text())
        report.update(ctest=reproduction['ctest'],binarySha256=reproduction['binarySha256'],
                      migration=reproduction['migration'],businessCompleted=True)
        cases = ET.parse(build_dir / 'ctest.xml').findall('.//testcase')
        redis = [case for case in cases if case.attrib.get('name') == 'function3_redis_contract']
        if (len(redis) != 1 or any(redis[0].find(k) is not None for k in ('skipped', 'failure', 'error'))
                or reproduction['ctest']['skipped']):
            raise RuntimeError('Redis or another required CTest was skipped or failed')
        report['redis'] = {'passed': True, 'revision': revision, 'ownedFixture': True,
                           'persistent': False, 'processStopped': True, 'test': 'function3_redis_contract'}
        report['phase'] = 'real-backend-signaling'
        run([sys.executable, 'tests/function3/integration/chat_calls_blackbox.py', '--source', SOURCE,
             '--binary', build_dir / 'webserver', '--postgres-prefix', '/usr', '--output', '/work/call-evidence'],
            Path('/work/signaling.log'))
        report['signaling'] = json.loads(Path('/work/call-evidence/report.json').read_text())
        report['phase'] = 'package-compatible-runtime'
        unbundled = Path('/work/unbundled'); package(build_dir, unbundled, revision)
        staged = Path('/work/staged-runtime'); extract_payload(next(unbundled.glob('*.tar.gz')), staged, revision)
        bundle = Path('/work/bundle'); bundle.mkdir()
        info = prepare(staged, bundle / 'runtime-libs')
        licenses_for(bundle, info, libraries(staged / 'webserver'), curl_source)
        delivery = OUTPUT / 'delivery'; package(build_dir, delivery, revision, runtime_bundle=bundle)
        archive = next(delivery.glob('*.tar.gz'))
        symbols = subprocess.check_output(['readelf', '--version-info', str(build_dir / 'webserver')], text=True)
        required = sorted({tuple(map(int, x.split('.'))) for x in re.findall(r'GLIBC_(\d+(?:\.\d+)+)', symbols)})
        if not required or required[-1] > (2, 34): raise RuntimeError('Binary requires a newer glibc than CentOS 9')
        report.update(archiveSha256=hashlib.sha256(archive.read_bytes()).hexdigest(),
            binarySha256=reproduction['binarySha256'], ctest=reproduction['ctest'],
            requiredGlibc='.'.join(map(str, required[-1])), runtimeLibraries=len(info['libraries']),
            sourceFingerprint=reproduction['smoke']['sourceFingerprint'], migration=reproduction['migration'],
            passed=True, phase='built-awaiting-independent-extraction')
    except Exception as error:
        report['failure'] = str(error)[:1500] if isinstance(error, (ValueError, RuntimeError)) else type(error).__name__
        if isinstance(error, subprocess.CalledProcessError):
            report['exitCode'] = error.returncode
            report.update(failure_summary(getattr(error,'stage_log',None),SOURCE/'build-centos'))
        raise
    finally:
        (OUTPUT / 'centos-business.json').write_text(json.dumps(report, indent=2)+'\n')
    return report


def verify(revision):
    if os.geteuid() != 65534 or not Path('/.dockerenv').exists() or not re.fullmatch(r'[0-9a-f]{40}', revision):
        raise RuntimeError('Independent runtime verification requires the owned nonroot container')
    report = {'schema': 1, 'passed': False, 'gate': 'centos9-abi', 'revision': revision,
              'freshContainer': True, 'vmUsed': False, 'physicalMediaTested': False}
    try:
        extract_owned('/work/source.tar', SOURCE)
        sys.path.insert(0, str(SOURCE / 'scripts/project'))
        from package_release import verify_archive, smoke_archive, extract_payload
        from release_preflight import check
        archive = Path('/work/release.tar.gz')
        manifest = verify_archive(archive, revision)
        smoke_archive(archive, manifest, Path('/usr'))
        root = Path('/work/verified-runtime'); extract_payload(archive, root, revision)
        preflight = check(root, environment={})
        if not preflight['passed'] or preflight['externalLibrariesChecked'] is not True:
            raise RuntimeError('Independent runtime library or manifest verification failed')
        report.update(passed=True, machine='x86_64', glibc='2.34', freshExtraction=True,
            bundledLibrariesVerified=True, allOwnedProcessesStopped=True,
            archiveSha256=hashlib.sha256(archive.read_bytes()).hexdigest(),
            binarySha256=manifest['files']['webserver'], migration=manifest['migration'])
    except Exception as error:
        report['failure'] = str(error)[:1500] if isinstance(error, (ValueError, RuntimeError)) else type(error).__name__
        raise
    finally:
        (OUTPUT / 'centos9-abi.json').write_text(json.dumps(report, indent=2)+'\n')
    return report
