"""显式运行的 ONNX 业务接口探针；不管理服务、数据库、模型或既有凭据。"""
import argparse
from dataclasses import dataclass
import http.client
from http.cookies import CookieError, SimpleCookie
import json
from pathlib import Path
import re
import secrets
import ssl
import time


class ProbeError(Exception):
    def __init__(self, code, status=None):
        super().__init__(code)
        self.code, self.status = code, status


def integer(value, minimum=0, maximum=2**53 - 1):
    return type(value) is int and minimum <= value <= maximum


@dataclass(frozen=True)
class Fixture:
    run: str
    port: int
    database: str
    account: int
    node: int
    version: int
    source: str
    server_digest: str
    worker_digest: str
    fingerprint: str
    migration: int

    @classmethod
    def parse(cls, row):
        keys = {'schema', 'run', 'port', 'database', 'modelAccount', 'modelNode',
                'modelVersion', 'sourceSha', 'serverSha256', 'workerSha256', 'runtime',
                'sourceFingerprint', 'requiredMigration'}
        if (not isinstance(row, dict) or set(row) != keys or type(row['schema']) is not int or row['schema'] != 1
                or not isinstance(row['run'], str) or not re.fullmatch(r'[a-f0-9]{12}', row['run'])
                or row['database'] != 'function382_onnx_' + row['run'] + '_test'
                or not integer(row['port'], 20000, 49000) or row['runtime'] != 'onnx-grpc'
                or not integer(row['requiredMigration'], 1, 999)
                or any(not integer(row[key], 1) for key in ('modelAccount', 'modelNode', 'modelVersion'))
                or any(not isinstance(row[key], str) or not re.fullmatch(pattern, row[key])
                       for key, pattern in (('sourceSha', r'[a-f0-9]{40}'),
                                            ('serverSha256', r'[a-f0-9]{64}'),
                                            ('workerSha256', r'[a-f0-9]{64}'),
                                            ('sourceFingerprint', r'[a-f0-9]{64}')))):
            raise ProbeError('invalid-isolated-fixture')
        return cls(row['run'], row['port'], row['database'], row['modelAccount'],
                   row['modelNode'], row['modelVersion'], row['sourceSha'],
                   row['serverSha256'], row['workerSha256'], row['sourceFingerprint'],
                   row['requiredMigration'])


class Client:
    """固定 IPv4 回环 HTTPS，不跟随重定向，不读取代理、认证文件或环境变量。"""
    def __init__(self, fixture, context, connection=http.client.HTTPSConnection):
        self.fixture, self.context, self.connection = fixture, context, connection
        self.cookie = self.csrf = ''

    def call(self, method, path, body=None, expected=200):
        if (method not in ('GET', 'POST', 'DELETE')
                or not (path.startswith('/api/') or method == 'GET' and path == '/health/version')
                or any(char in path for char in ('\r', '\n', '#', '\\'))):
            raise ProbeError('invalid-request')
        headers = {'Origin': 'https://127.0.0.1:' + str(self.fixture.port),
                   'Content-Type': 'application/json', 'Cookie': self.cookie,
                   'X-CSRF-Token': self.csrf}
        connection = self.connection('127.0.0.1', self.fixture.port,
                                     context=self.context, timeout=5)
        try:
            connection.request(method, path, None if body is None else
                               json.dumps(body, ensure_ascii=False).encode(), headers)
            response = connection.getresponse()
            status = response.status
            data = response.read(65537)
            if len(data) > 65536:
                raise ProbeError('response-too-large', status)
            if status != expected:
                raise ProbeError('unexpected-http-status', status)
            if expected >= 400:
                return None  # 错误正文也可能含账号或请求内容，不进入报告。
            try:
                value = json.loads(data)
            except (ValueError, UnicodeError):
                raise ProbeError('invalid-json', status) from None
            cookies = response.getheader('Set-Cookie')
            if cookies:
                parsed = SimpleCookie()
                try:
                    parsed.load(cookies)
                except CookieError:
                    raise ProbeError('invalid-session-header') from None
                if len(parsed) != 1 or len(cookies) > 4096:
                    raise ProbeError('invalid-session-header')
                self.cookie = next(iter(parsed.values())).OutputString(attrs=[])
            return value
        except ProbeError:
            raise
        except ssl.SSLError:
            raise ProbeError('tls-failed') from None
        except (OSError, http.client.HTTPException):
            # 不自动重试 POST：断连可能发生在服务端接受请求之后。
            raise ProbeError('transport-result-unknown') from None
        finally:
            connection.close()

    def register(self, suffix):
        name = 'onnx_probe_' + self.fixture.run + '_' + suffix
        password = secrets.token_urlsafe(32)
        self.call('POST', '/api/auth/register', {'username': name,
                  'displayName': '合成业务验收', 'password': password}, 201)
        value = self.call('POST', '/api/auth/login', {'username': name, 'password': password})
        csrf = value.get('csrfToken') if isinstance(value, dict) else None
        if (not self.cookie or not isinstance(csrf, str) or not 1 <= len(csrf) <= 1024
                or any(char in csrf for char in ('\r', '\n'))):
            raise ProbeError('invalid-test-login')
        self.csrf = csrf
        user = value.get('user')
        account = user.get('id') if isinstance(user, dict) else None
        if isinstance(account, str) and len(account) <= 16 and account.isascii() and account.isdecimal():
            account = int(account)
        if not integer(account, 1):
            raise ProbeError('invalid-test-account')
        return account

    def clear(self):
        self.cookie = self.csrf = ''


def view(row, key, after):
    if (not isinstance(row, dict) or row.get('id') != key
            or row.get('serverPersistsContent') is not False
            or row.get('state') not in ('queued', 'running', 'completed', 'cancelled', 'failed')
            or not isinstance(row.get('pieces'), list) or len(row['pieces']) > 64
            or any(not isinstance(piece, str) for piece in row['pieces'])
            or not integer(row.get('next')) or row['next'] != after + len(row['pieces'])
            or not integer(row.get('firstTokenMicroseconds'))
            or not integer(row.get('modelNodeId')) or not integer(row.get('modelVersionId'))
            or type(row.get('outputLimited')) is not bool):
        raise ProbeError('invalid-generation-view')
    return row


class Probe:
    def __init__(self, fixture, clients, clock=time.monotonic, sleep=time.sleep, before_generation=None):
        self.fixture, self.clients, self.clock, self.sleep = fixture, clients, clock, sleep
        self.before_generation = before_generation
        self.pending = set()
        self.report = {'schema': 1, 'passed': False, 'mode': 'business-api-probe',
                       'fixtureDeclaration': {'sourceSha': fixture.source,
                                              'serverSha256': fixture.server_digest,
                                              'workerSha256': fixture.worker_digest},
                       'serverBuildStampMatchesFixture': False,
                       'liveProcessIdentityVerified': False, 'databaseIsolationVerified': False,
                       'modelQualityEvaluated': False, 'defaultModelChanged': False,
                       'databasePersistenceAudited': False, 'runs': [], 'checks': [],
                       'cleanupFailures': []}

    def payload(self, key, tokens=32):
        return {'requestId': key, 'aiUserId': str(self.fixture.account), 'messageCount': '1',
                'role0': 'user', 'content0': '请用一句简短的中文问候我。',
                'maxOutputTokens': str(tokens), 'nonConfidentialConsent': 'true'}

    def start(self, key, tokens=32):
        # 在发送前登记；即使接受响应丢失，也只核对/取消同一个请求，不重新生成。
        self.pending.add(key)
        value = self.clients[0].call('POST', '/api/ai/web/generations', self.payload(key, tokens), 202)
        view(value, key, 0)
        return value

    def complete(self, key, started):
        after = total = 0
        first = None
        nonblank = False
        deadline = started + 180
        while self.clock() < deadline:
            row = view(self.clients[0].call('GET', '/api/ai/web/generations/' + key
                                          + '?after=' + str(after)), key, after)
            for piece in row['pieces']:
                try:
                    total += len(piece.encode('utf-8'))
                except UnicodeError:
                    raise ProbeError('invalid-output-encoding') from None
                nonblank |= bool(piece.strip())
            if total > 65536:
                raise ProbeError('generation-output-limit')
            if row['pieces'] and first is None:
                first = self.clock() - started
            after = row['next']
            if row['state'] not in ('queued', 'running') and len(row['pieces']) < 64:
                if (row['state'] != 'completed' or not nonblank or row['outputLimited']
                        or row['modelNodeId'] != self.fixture.node
                        or row['modelVersionId'] != self.fixture.version):
                    raise ProbeError('model-completion-not-accepted')
                self.pending.remove(key)
                return {'firstObservedTokenSeconds': round(first, 3),
                        'serverFirstTokenMicroseconds': row['firstTokenMicroseconds'],
                        'elapsedSeconds': round(self.clock() - started, 3),
                        'outputBytes': total, 'modelTraceMatchesFixture': True}
            self.sleep(.2)
        raise ProbeError('generation-deadline')

    def execute(self):
        owner, other = self.clients
        try:
            stamp = owner.call('GET', '/health/version')
            if (not isinstance(stamp, dict) or stamp.get('revision') != self.fixture.source[:12]
                    or stamp.get('sourceFingerprint') != self.fixture.fingerprint
                    or type(stamp.get('requiredMigration')) is not int
                    or stamp['requiredMigration'] != self.fixture.migration
                    or stamp.get('schemaVerifiedAtStartup') is not True):
                raise ProbeError('server-build-stamp-mismatch')
            self.report['serverBuildStampMatchesFixture'] = True
            owner.register('owner')
            other.register('other')
            models = owner.call('GET', '/api/ai/web/models')
            if not isinstance(models, list):
                raise ProbeError('invalid-model-directory')
            matches = [row for row in models if isinstance(row, dict)
                       and str(row.get('accountId')) == str(self.fixture.account)]
            if (len(matches) != 1 or str(matches[0].get('nodeId')) != str(self.fixture.node)
                    or str(matches[0].get('versionId')) != str(self.fixture.version)
                    or matches[0].get('runtime') != 'onnx-grpc'
                    or matches[0].get('status') != 'configured'):
                raise ProbeError('configured-onnx-model-not-found')
            self.report['checks'].append('configured-onnx-directory')
            if self.before_generation is not None:
                self.before_generation()
            key = self.fixture.run + '_consent'
            owner.call('POST', '/api/ai/web/generations',
                       {**self.payload(key), 'nonConfidentialConsent': 'false'}, 403)
            self.report['checks'].append('missing-consent-rejected')
            for index in range(2):
                key = self.fixture.run + '_complete_' + str(index)
                started = self.clock()
                self.start(key)
                # 此次重复是明确的幂等测试，不是发生错误后的自动重试。
                repeated = owner.call('POST', '/api/ai/web/generations', self.payload(key), 202)
                view(repeated, key, 0)
                owner.call('POST', '/api/ai/web/generations',
                           {**self.payload(key), 'content0': '另一条合成请求。'}, 409)
                other.call('GET', '/api/ai/web/generations/' + key, expected=404)
                other.call('DELETE', '/api/ai/web/generations/' + key, {}, 404)
                self.report['runs'].append(self.complete(key, started))
            self.report['checks'].extend(['idempotent-replay-and-conflict',
                                          'cross-actor-read-and-cancel-denied', 'two-model-completions'])
            key = self.fixture.run + '_cancel'
            self.start(key, 64)
            owner.call('DELETE', '/api/ai/web/generations/' + key, {})
            cancelled = view(owner.call('GET', '/api/ai/web/generations/' + key), key, 0)
            if cancelled['state'] != 'cancelled':
                raise ProbeError('cancellation-not-observed')
            self.pending.remove(key)
            self.report['checks'].append('active-cancellation-observed')
            self.report['passed'] = True
        except ProbeError as error:
            self.report['failure'] = {'code': error.code}
            if error.status is not None:
                self.report['failure']['httpStatus'] = error.status
        finally:
            for key in sorted(self.pending):
                try:
                    owner.call('DELETE', '/api/ai/web/generations/' + key, {})
                except ProbeError as error:
                    # 404 表示请求从未创建或已经过期；不据此再次发起生成。
                    if error.status != 404:
                        self.report['cleanupFailures'].append(error.code)
            if self.report['cleanupFailures']:
                self.report['passed'] = False
            for client in self.clients:
                client.clear()
        return self.report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fixture', type=Path, required=True, help='只含合成身份和组件摘要的隔离夹具声明')
    parser.add_argument('--public-ca', type=Path, required=True, help='公开 CA/证书；不得填写私钥')
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--run', action='store_true', help='执行已单独获批的合成账号/API 写入；默认仅本地检查')
    args = parser.parse_args(argv)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    # 先独占创建报告，再做任何网络操作，防止失败报告被覆盖或同路径触发重复运行。
    with args.output.open('x', encoding='utf-8') as stream:
        json.dump({'schema': 1, 'passed': False, 'state': 'not-completed'}, stream)
        stream.flush()
        try:
            fixture = Fixture.parse(json.loads(args.fixture.read_text(encoding='utf-8')))
            context = ssl.create_default_context(cafile=str(args.public_ca))
            context.set_alpn_protocols(['http/1.1'])
            if args.run:
                result = Probe(fixture, [Client(fixture, context), Client(fixture, context)]).execute()
            else:
                result = {'schema': 1, 'mode': 'offline-fixture-check', 'configurationValid': True,
                          'networkRequested': False, 'businessApiTested': False, 'passed': False}
        except (OSError, ValueError, ssl.SSLError, ProbeError):
            result = {'schema': 1, 'passed': False, 'failure': {'code': 'configuration-rejected'}}
        stream.seek(0)
        stream.truncate()
        json.dump(result, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
    print(json.dumps({'mode': result.get('mode'), 'passed': result['passed'],
                      'failure': result.get('failure')}, ensure_ascii=False))
    return 0 if result.get('configurationValid') or result['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
