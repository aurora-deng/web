"""默认仅生成计划；获批后在无外网的独立网络空间验收既有ONNX组件。"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import ssl
import subprocess
import sys
import time

SOURCE = Path(__file__).resolve().parents[3]
VM_HOME = Path.home()
SCRATCH = VM_HOME / 'phase11-validation/onnx-private'
MODEL_ROOT = VM_HOME / 'phase11-models'
MODEL = 'phi3-mini-4k-instruct-cpu-int4'
PG = VM_HOME / 'phase11-deps/postgresql/18.6'
LIBRARIES = (VM_HOME / 'phase11-deps/onnxruntime/1.28.0/lib',
             VM_HOME / 'phase11-deps/onnxruntime-genai/0.17.0/lib')


class SessionError(Exception):
    pass


def load_module(name, relative):
    spec = importlib.util.spec_from_file_location(name, SOURCE / relative)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def environment(runtime):
    # 不枚举/复制宿主环境，不查找用户的PG、云服务、代理或模型凭据。
    return {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8',
            'LD_LIBRARY_PATH': ':'.join(map(str, LIBRARIES)),
            'PGPASSFILE': str(runtime / 'no-password'),
            'PGSERVICEFILE': str(runtime / 'no-service'),
            'PGSYSCONFDIR': str(runtime)}


def verify_boundary(before_net, before_user, *, proc=Path('/proc'), uid=None):
    uid = os.geteuid() if uid is None else uid
    net = os.readlink(proc / 'self/ns/net')
    user = os.readlink(proc / 'self/ns/user')
    if uid == 0 or net == before_net or user == before_user:
        raise SessionError('namespace-isolation-not-established')
    mapping = (proc / 'self/uid_map').read_text().split()
    if mapping != [str(uid), str(uid), '1']:
        raise SessionError('unexpected-user-mapping')
    interfaces = [line.split(':', 1)[0].strip()
                  for line in (proc / 'net/dev').read_text().splitlines() if ':' in line]
    if interfaces != ['lo']:
        raise SessionError('non-loopback-interface-in-test-namespace')
    return {'differentNetworkNamespace': True, 'differentUserNamespace': True,
            'onlyLoopbackInterface': True, 'hostRootUsed': False}


def validate_run(run):
    if not isinstance(run, str) or re.fullmatch(r'[a-f0-9]{12}', run) is None:
        raise SessionError('invalid-run-id')


def owned_directory(base, run, *, create=False):
    validate_run(run)
    base = base.absolute()
    for path in [base, *base.parents]:
        if path.is_symlink():
            raise SessionError('symlink-in-session-path')
    root = base / ('onnx-business-' + run)
    if create:
        base.mkdir(mode=0o700, parents=True, exist_ok=True)
        if base.stat().st_uid != os.geteuid() or base.stat().st_mode & 0o077:
            raise SessionError('session-base-not-private')
        root.mkdir(mode=0o700)  # 禁止复用/覆盖已有测试目录。
        (root / 'owner.json').write_text(json.dumps({'schema': 1, 'run': run}), encoding='utf-8')
    if (root.resolve() != root or root.is_symlink() or not root.is_dir()
            or root.stat().st_uid != os.geteuid()
            or (os.name != 'nt' and root.stat().st_mode & 0o077)
            or (root / 'owner.json').is_symlink() or not (root / 'owner.json').is_file()
            or (root / 'owner.json').stat().st_size > 128
            or json.loads((root / 'owner.json').read_text()) != {'schema': 1, 'run': run}):
        raise SessionError('session-directory-identity-mismatch')
    return root


def cleanup_runtime(base, run, stopped):
    root = owned_directory(base, run)
    if not stopped:
        return False
    runtime = root / 'runtime'
    if runtime.is_symlink() or runtime.resolve() != runtime:
        raise SessionError('runtime-cleanup-path-mismatch')
    if runtime.exists():
        shutil.rmtree(runtime)  # 仅单独获批的本次合成库、证书与私有日志。
    return True


def digest(path):
    value = hashlib.sha256()
    with path.open('rb') as stream:
        for data in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(data)
    return value.hexdigest()


def preflight(args):
    if sys.platform != 'linux' or os.geteuid() == 0:
        raise SessionError('unprivileged-linux-required')
    for name in ('unshare', 'ip', 'openssl'):
        if not shutil.which(name, path='/usr/bin:/bin:/usr/sbin:/sbin'):
            raise SessionError('installed-tool-missing')
    for path, expected in ((args.server, args.server_sha256), (args.worker, args.worker_sha256)):
        if not path.is_file() or not os.access(path, os.X_OK) or digest(path) != expected:
            raise SessionError('binary-digest-mismatch')
    for name in ('postgres', 'initdb', 'psql', 'createdb'):
        if not (PG / 'bin' / name).is_file():
            raise SessionError('postgres-tool-missing')
    if not (MODEL_ROOT / MODEL / 'genai_config.json').is_file() or any(not p.is_dir() for p in LIBRARIES):
        raise SessionError('installed-model-or-sdk-missing')
    available = int(next(line.split()[1] for line in Path('/proc/meminfo').read_text().splitlines()
                         if line.startswith('MemAvailable:'))) // 1024
    if available < 4800 or shutil.disk_usage(SCRATCH.parent).free < 2 * 1024**3:
        raise SessionError('insufficient-memory-or-disk')


class Children:
    """只控制本对象Popen创建、尚未回收且起始时间相符的子进程。"""
    def __init__(self, runtime, seconds=600):
        self.runtime, self.env = runtime, environment(runtime)
        self.deadline = time.monotonic() + seconds
        self.children = []
        self.peak_rss_kib = 0
        self.last_disk_check = 0.

    def check(self):
        if time.monotonic() >= self.deadline:
            raise SessionError('session-deadline')
        available = int(next(line.split()[1] for line in Path('/proc/meminfo').read_text().splitlines()
                             if line.startswith('MemAvailable:')))
        rss = 0
        for child, ticks, name in self.children:
            if child.poll() is None:
                self.identity(child, ticks)
                for line in Path('/proc', str(child.pid), 'status').read_text().splitlines():
                    if line.startswith('VmRSS:'): rss += int(line.split()[1])
            elif name in ('postgres', 'worker', 'server'):
                raise SessionError('owned-service-exited')
        self.peak_rss_kib = max(rss, self.peak_rss_kib)
        if available < 512 * 1024 or rss > 4800 * 1024:
            raise SessionError('memory-watchdog')
        if time.monotonic() - self.last_disk_check > 2:
            self.last_disk_check = time.monotonic()
            size = sum(path.stat().st_size for path in self.runtime.rglob('*') if path.is_file())
            if size > 1024**3 or shutil.disk_usage(self.runtime).free < 1024**3:
                raise SessionError('disk-watchdog')

    @staticmethod
    def identity(child, ticks):
        if child.poll() is not None:
            return
        fields = Path('/proc', str(child.pid), 'stat').read_text().rsplit(')', 1)[1].split()
        if (fields[19] != ticks[0]
                or os.readlink('/proc/' + str(child.pid) + '/exe') != ticks[1]):
            raise SessionError('child-identity-mismatch')

    def spawn(self, command, name, extra=None, input_data=None):
        import ctypes
        import resource
        libc = ctypes.CDLL(None, use_errno=True)
        parent = os.getpid()
        def guarded_child():
            resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
            resource.setrlimit(resource.RLIMIT_FSIZE, (64 * 1024**2, 64 * 1024**2))
            os.nice(5)
            os.sched_setaffinity(0, sorted(os.sched_getaffinity(0))[:2])
            if libc.prctl(1, signal.SIGKILL, 0, 0, 0) != 0 or os.getppid() != parent:
                os._exit(127)
        command = list(map(str, command))
        executable = shutil.which(command[0], path=self.env['PATH'])
        if executable is None:
            raise SessionError('owned-command-missing')
        command[0] = str(Path(executable).resolve())
        with (self.runtime / (name + '.log')).open('wb') as log:
            child = subprocess.Popen(command, cwd=self.runtime,
                                     env={**self.env, **(extra or {})}, stdout=log,
                                     stderr=subprocess.STDOUT, preexec_fn=guarded_child,
                                     stdin=subprocess.PIPE if input_data is not None else subprocess.DEVNULL)
        try:
            ticks = Path('/proc', str(child.pid), 'stat').read_text().rsplit(')', 1)[1].split()[19]
        except FileNotFoundError:
            child.wait()
            raise SessionError('child-exited-before-identity') from None
        self.children.append((child, (ticks, command[0]), name))
        if input_data is not None:
            try:
                child.stdin.write(input_data)
                child.stdin.close()
            except BrokenPipeError:
                pass
        return child

    def command(self, command, name, *, input_data=None, timeout=30):
        child = self.spawn(command, name, input_data=input_data)
        end = min(self.deadline, time.monotonic() + timeout)
        while child.poll() is None:
            self.check()
            if time.monotonic() >= end:
                raise SessionError('command-deadline')
            time.sleep(.05)
        if child.returncode != 0:
            raise SessionError('owned-command-failed')
        with (self.runtime / (name + '.log')).open('rb') as stream:
            data = stream.read(65537)
        if len(data) > 65536:
            raise SessionError('command-output-limit')
        return data.decode('utf-8')

    def stop(self):
        success = True
        for child, ticks, name in reversed(self.children):
            if child.poll() is not None:
                continue
            try:
                self.identity(child, ticks)
                # PostgreSQL的SIGINT为快速关闭，仅作用于本次前台postmaster。
                child.send_signal(signal.SIGINT if name == 'postgres' else signal.SIGTERM)
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    self.identity(child, ticks)
                    child.kill()
                    child.wait(timeout=5)
                    # 强制停止后不声称PostgreSQL子进程/磁盘状态已完整收束。
                    success = False
            except (OSError, SessionError, subprocess.TimeoutExpired):
                success = False
        return success


def inner(args):
    report = {'schema': 1, 'passed': False, 'scope': 'existing-component-diagnostic',
              'candidateReleaseAccepted': False, 'modelQualityEvaluated': False,
              'cleanupComplete': False, 'originalServicesControlled': False}
    root = owned_directory(SCRATCH, args.run_id)
    runtime = root / 'runtime'
    children = None
    try:
        report['boundary'] = verify_boundary(args.parent_net, args.parent_user)
        runtime.mkdir(mode=0o700)
        children = Children(runtime, args.seconds)
        children.command(['ip', 'link', 'set', 'lo', 'up'], 'loopback')
        stamp = load_module('onnx_session_stamp', 'scripts/project/build_stamp.py')
        migrations = stamp.migration_files(SOURCE)
        pgdata, socket = runtime / 'pgdata', runtime / 's'
        socket.mkdir(mode=0o700)
        children.command([PG / 'bin/initdb', '-D', pgdata, '-U', 'onnx_probe',
                          '--auth-local=trust', '--auth-host=reject', '--encoding=UTF8', '--locale=C'], 'initdb')
        children.spawn([PG / 'bin/postgres', '-D', pgdata, '-k', socket, '-p', '5432',
                        '-c', 'listen_addresses=', '-c', 'max_connections=16',
                        '-c', 'shared_buffers=32MB', '-c', 'unix_socket_permissions=0700'], 'postgres')
        flags = ['-X', '-w', '-h', str(socket), '-p', '5432', '-U', 'onnx_probe', '-A', '-t', '-v', 'ON_ERROR_STOP=1']
        database = 'function382_onnx_' + args.run_id + '_test'
        ready = time.monotonic() + 20
        while not (socket / '.s.PGSQL.5432').exists():
            children.check()
            if time.monotonic() >= ready: raise SessionError('postgres-startup-deadline')
            time.sleep(.1)
        children.command([PG / 'bin/createdb', '-w', '-h', socket, '-p', '5432', '-U', 'onnx_probe', database], 'createdb')
        psql = [PG / 'bin/psql', *flags, '-d', database]
        for path in migrations:
            children.command([*psql, '-f', path], 'migration-' + path.name[:3])
        seen = children.command([*psql, '-c', 'SELECT current_database(); SELECT version FROM phase11_schema_migrations ORDER BY version'], 'database-identity').split()
        if seen != [database, *[str(int(path.name[:3])) for path in migrations]]:
            raise SessionError('test-database-identity-mismatch')
        report['databaseIdentityAndMigrationsVerified'] = True
        cert, key = runtime / 'public.crt', runtime / 'private.key'
        children.command(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                          '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
                          '-keyout', key, '-out', cert], 'temporary-certificate')
        authkey = runtime / 'test-token-key'
        authkey.write_text(secrets.token_hex(32) + '\n')
        rpc = secrets.token_hex(32)
        worker_env = {'WEB_PRODUCTION_MODE': '1', 'WEB_PHASE11_ONNX_MODEL_ROOT': str(MODEL_ROOT), 'WEB_PHASE11_ONNX_WORKERS': '1',
                      'WEB_PHASE11_ONNX_MODELS': '1', 'WEB_PHASE11_ONNX_QUEUE': '2',
                      'WEB_PHASE11_ONNX_WORKER_ADDRESS': '127.0.0.1:50072',
                      'WEB_PHASE11_ONNX_RPC_TOKEN': rpc,
                      'WEB_PHASE11_ONNX_WORKER_TLS_CERT': str(cert), 'WEB_PHASE11_ONNX_WORKER_TLS_KEY': str(key)}
        children.spawn([args.worker], 'worker', worker_env)
        connection = (f'host={socket} port=5432 user=onnx_probe dbname={database} '
                      f'passfile={runtime}/no-password connect_timeout=5 application_name=onnx_probe_{args.run_id}')
        server_env = {'WEB_PRODUCTION_MODE': '1', 'WEB_AUTH_SECRET': secrets.token_hex(32),
                      'WEB_ALLOWED_ORIGINS': 'https://127.0.0.1:28444',
                      'WEB_SERVER_PORT': '28094', 'WEB_TLS_PORT': '28444',
                      'WEB_SERVER_REACTORS': '2', 'WEB_HTTP_WORKERS': '2', 'WEB_WS_WORKERS': '2',
                      'WEB_GRPC_ADDRESS': '127.0.0.1:50074', 'WEB_PHASE11_DATABASE': connection,
                      'WEB_GRPC_TLS_CERT': str(cert), 'WEB_GRPC_TLS_KEY': str(key),
                      'WEB_PHASE11_DB_WORKERS': '2', 'WEB_PHASE11_DB_POOL': '2',
                      'WEB_PHASE11_TOKEN_KEY_FILE': str(authkey), 'WEB_FUNCTION3_ENABLE': '1',
                      'WEB_TLS_CERT': str(cert), 'WEB_TLS_KEY': str(key),
                      'WEB_PHASE11_FILE_ROOT': str(runtime / 'files'),
                      'WEB_FUNCTION3_MEDIA_ROOT': str(runtime / 'media'),
                      'WEB_PHASE11_ONNX_GRPC_TARGET': '127.0.0.1:50072', 'WEB_PHASE11_ONNX_RPC_TOKEN': rpc,
                      'WEB_PHASE11_ONNX_GRPC_TLS_CA': str(cert), 'WEB_PHASE11_ONNX_GRPC_TLS_NAME': 'localhost',
                      'WEB_PHASE11_ONNX_GRPC_WORKERS': '1', 'WEB_PHASE11_ONNX_GRPC_QUEUE': '2',
                      'WEB_PHASE11_ONNX_GRPC_STREAM_BYTES': '65536'}
        children.spawn([args.server], 'server', server_env)
        probe = load_module('onnx_session_probe', 'tests/function3/integration/onnx_business_probe.py')
        fixture_row = {'schema': 1, 'run': args.run_id, 'port': 28444, 'database': database,
                       'modelAccount': 1, 'modelNode': 1, 'modelVersion': 1, 'runtime': 'onnx-grpc',
                       'sourceSha': args.source_sha, 'sourceFingerprint': args.source_fingerprint,
                       'serverSha256': args.server_sha256, 'workerSha256': args.worker_sha256,
                       'requiredMigration': int(migrations[-1].name[:3])}
        fixture = probe.Fixture.parse(fixture_row)
        context = ssl.create_default_context(cafile=str(cert))
        context.set_alpn_protocols(['http/1.1'])
        client = probe.Client(fixture, context)
        ready = time.monotonic() + 30
        while True:
            children.check()
            try:
                version = client.call('GET', '/health/version')
                break
            except probe.ProbeError as error:
                if error.code == 'tls-failed' or time.monotonic() >= ready:
                    raise SessionError('server-startup-failed') from None
                time.sleep(.2)
        if (version.get('revision') != args.source_sha[:12] or version.get('sourceFingerprint') != args.source_fingerprint
                or version.get('schemaVerifiedAtStartup') is not True
                or version.get('requiredMigration') != fixture.migration):
            raise SessionError('server-build-stamp-mismatch')
        connections = children.command([*psql, '-c',
            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
            f"AND application_name='onnx_probe_{args.run_id}' AND client_addr IS NULL"], 'server-database-connection').strip()
        if not connections.isdecimal() or not 1 <= int(connections) <= 4:
            raise SessionError('server-isolated-database-connection-not-proven')
        report['serverDatabaseConnectionVerified'] = True
        # 模型树摘要通过已有单文件工具在有截止时间的自有子进程中计算。
        checksum = children.command([sys.executable, SOURCE / 'scripts/ai/export/model_checksum.py',
                                     MODEL_ROOT / MODEL], 'model-checksum', timeout=120).strip()
        if not re.fullmatch(r'sha256-tree-v1:[a-f0-9]{64}', checksum):
            raise SessionError('invalid-model-checksum')
        account = client.register('model')
        client.clear()
        sql = f"""BEGIN;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM users WHERE id={account} AND username='onnx_probe_{args.run_id}_model') THEN RAISE EXCEPTION 'synthetic account unavailable in isolated database'; END IF; END $$;
UPDATE users SET ai_account=true WHERE id={account} AND username='onnx_probe_{args.run_id}_model';
INSERT INTO model_nodes(name,kind,created_at) VALUES('onnx_probe_{args.run_id}','specialist',now());
INSERT INTO model_versions(node_id,runtime,model_artifact,checksum,state,created_at)
SELECT id,'onnx-grpc','{MODEL}','{checksum}','active',now() FROM model_nodes WHERE name='onnx_probe_{args.run_id}';
UPDATE model_nodes SET active_version_id=(SELECT id FROM model_versions WHERE node_id=model_nodes.id) WHERE name='onnx_probe_{args.run_id}';
INSERT INTO model_bindings(ai_user_id,model_node_id) SELECT {account},id FROM model_nodes WHERE name='onnx_probe_{args.run_id}';
COMMIT;
SELECT n.id,v.id FROM model_nodes n JOIN model_versions v ON v.node_id=n.id WHERE n.name='onnx_probe_{args.run_id}';
"""
        result = children.command(psql, 'synthetic-model-binding', input_data=sql.encode()).splitlines()[-1].split('|')
        fixture_row.update(modelAccount=account, modelNode=int(result[0]), modelVersion=int(result[1]))
        fixture = probe.Fixture.parse(fixture_row)
        def checked_sleep(seconds):
            children.check()
            time.sleep(seconds)
        audit_sql = 'SELECT count(*) FROM messages; SELECT count(*) FROM knowledge_documents'
        baseline = []
        def capture_baseline():
            baseline.extend(children.command([*psql, '-c', audit_sql], 'persistence-before').split())
        outcome = probe.Probe(fixture, [probe.Client(fixture, context), probe.Client(fixture, context)],
                              sleep=checked_sleep, before_generation=capture_baseline).execute()
        report['businessProbe'] = outcome
        persisted = children.command([*psql, '-c', audit_sql], 'persistence-audit').split()
        report['syntheticContentRowsBeforeProbe'] = list(map(int, baseline))
        report['syntheticContentRowsAfterProbe'] = list(map(int, persisted))
        report['databasePersistenceAuditPassed'] = len(baseline) == 2 and persisted == baseline
        report['passed'] = outcome['passed'] and report['databasePersistenceAuditPassed']
        report['modelArtifactChecksum'] = checksum
        after_checksum = children.command([sys.executable, SOURCE / 'scripts/ai/export/model_checksum.py',
                                           MODEL_ROOT / MODEL], 'model-checksum-after', timeout=120).strip()
        report['modelTreeUnchanged'] = after_checksum == checksum
        report['passed'] = report['passed'] and report['modelTreeUnchanged']
    except Exception as error:
        code = str(error) if isinstance(error, SessionError) else 'isolated-operation-failed'
        report['failure'] = {'code': code}
    finally:
        stopped = children.stop() if children else True
        if children: report['trackedDirectChildrenPeakRssKiB'] = children.peak_rss_kib
        report['ownedChildrenStopped'] = stopped
        try:
            report['cleanupComplete'] = cleanup_runtime(SCRATCH, args.run_id, stopped)
        except Exception:
            report['cleanupComplete'] = False
            report['cleanupFailure'] = 'runtime-cleanup-rejected'
        if not report['cleanupComplete']: report['passed'] = False
        (root / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return 0 if report['passed'] else 1


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run-id', required=True)
    parser.add_argument('--source-sha', required=True)
    parser.add_argument('--source-fingerprint', required=True)
    parser.add_argument('--server-sha256', required=True)
    parser.add_argument('--worker-sha256', required=True)
    parser.add_argument('--server', type=Path, default=VM_HOME / 'function3-src/build-release/webserver')
    parser.add_argument('--worker', type=Path, default=VM_HOME / 'function3-src/build-release/webserver-onnx-worker')
    parser.add_argument('--seconds', type=int, default=600)
    parser.add_argument('--run', action='store_true', help='仅执行逐项获批的VM上传/隔离环境/合成库/清理范围')
    parser.add_argument('--parent-net', help=argparse.SUPPRESS)
    parser.add_argument('--parent-user', help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    validate_run(args.run_id)
    if not 60 <= args.seconds <= 600:
        raise SessionError('invalid-session-budget')
    for name, length in (('source_sha', 40), ('source_fingerprint', 64), ('server_sha256', 64), ('worker_sha256', 64)):
        if not re.fullmatch('[a-f0-9]{' + str(length) + '}', getattr(args, name)):
            raise SessionError('invalid-component-identity')
    if not args.run:
        print(json.dumps({'schema': 1, 'mode': 'plan-only', 'networkRequested': False,
                          'servicesStarted': False, 'databaseWritten': False,
                          'scope': 'existing-component-diagnostic', 'maximumSeconds': args.seconds,
                          'portsInPrivateNamespace': [28094, 28444, 50072, 50074],
                          'maximumScratchBytes': 1024**3, 'modelQualityEvaluated': False}))
        return 0
    preflight(args)
    os.umask(0o077)
    if args.parent_net or args.parent_user:
        if not args.parent_net or not args.parent_user:
            raise SessionError('incomplete-namespace-identity')
        return inner(args)
    root = owned_directory(SCRATCH, args.run_id, create=True)
    command = ['unshare', '--user', '--map-current-user', '--keep-caps', '--net', '--fork',
               '--kill-child=SIGTERM', sys.executable, str(Path(__file__).resolve()),
               *list(argv if argv is not None else sys.argv[1:]),
               '--parent-net', os.readlink('/proc/self/ns/net'),
               '--parent-user', os.readlink('/proc/self/ns/user')]
    with (root / 'launcher.log').open('wb') as log:
        child = subprocess.Popen(command, env=environment(root), stdout=log,
                                 stderr=subprocess.STDOUT, start_new_session=True)
        try:
            status = child.wait(timeout=args.seconds + 40)
        except subprocess.TimeoutExpired:
            child.terminate()
            try:
                status = child.wait(timeout=30)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                status = child.wait(timeout=10)
    if status != 0 or not (root / 'report.json').is_file():
        print(json.dumps({'passed': False, 'code': 'isolated-session-not-accepted',
                          'runtimeFilesMayRemain': (root / 'runtime').exists()}))
        return 1
    print(json.dumps({'passed': True, 'scope': 'existing-component-diagnostic',
                      'candidateReleaseAccepted': False, 'modelQualityEvaluated': False}))
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except SessionError as error:
        print(json.dumps({'passed': False, 'code': str(error)}))
        raise SystemExit(1)
