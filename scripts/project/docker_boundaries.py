"""Finite fault probes against only the caller's owned loopback Docker listener.

No discovery, production accounts or external network. Reports contain case
names, status codes, counts and timings; never bodies, cookies or credentials.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import argparse
from http import client as http_client
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
import time
from types import SimpleNamespace

MAX_REPLY = 65536
MAX_CASE_SECONDS = 3
ROOT = Path(__file__).resolve().parents[2]


class BoundaryFailure(RuntimeError):
    def __init__(self, status=None):
        super().__init__('Owned Docker boundary acceptance failed')
        self.status = status if type(status) is int else None


def require(value, status=None):
    if not value: raise BoundaryFailure(status)


def http(port, method, path, body=None, client=None, *, csrf=True, origin='http://localhost', authorization=None):
    require(type(port) is int and 1024 <= port <= 65535)
    require(isinstance(path, str) and path.startswith('/') and not path.startswith('//'))
    raw = json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode() if body is not None else b''
    return raw_http(port, method, path, raw, client, csrf=csrf, origin=origin, authorization=authorization)


def raw_http(port, method, path, body, client=None, *, csrf=True, origin='http://localhost', authorization=None):
    require(type(port) is int and 1024 <= port <= 65535 and isinstance(body, bytes) and len(body) <= 65536)
    require(isinstance(path, str) and path.startswith('/') and not path.startswith('//') and '\r' not in path and '\n' not in path)
    headers = {'Content-Type': 'application/json'}
    if origin is not None: headers['Origin'] = origin
    if authorization is not None: headers['Authorization'] = authorization
    if client:
        headers['Cookie'] = client.cookie
        if csrf: headers['X-CSRF-Token'] = client.csrf
    with closing(http_client.HTTPConnection('127.0.0.1', port, timeout=MAX_CASE_SECONDS)) as connection:
        connection.request(method, path, body, headers)
        response = connection.getresponse()
        data = response.read(MAX_REPLY + 1)
        require(len(data) <= MAX_REPLY)
        return response.status, json.loads(data) if data else None


class Wire:
    def __init__(self, port):
        require(type(port) is int and 1024 <= port <= 65535)
        self.socket = socket.create_connection(('127.0.0.1', port), timeout=MAX_CASE_SECONDS)
        self.socket.settimeout(MAX_CASE_SECONDS)
        self.reader = self.socket.makefile('rb')

    def close(self):
        self.reader.close(); self.socket.close()

    def response(self):
        line = self.reader.readline(512)
        if not line: return 0, b''
        require(line.startswith(b'HTTP/1.1 ') and len(line.split()) >= 2)
        status = int(line.split()[1]); size = 0; headers = {}
        while True:
            line = self.reader.readline(8193); size += len(line)
            require(bool(line) and size <= 8192)
            if line == b'\r\n': break
            key, value = line.split(b':', 1); headers[key.lower()] = value.strip()
        length = int(headers.get(b'content-length', b'0'))
        require(0 <= length <= MAX_REPLY and b'transfer-encoding' not in headers)
        body = self.reader.read(length); require(len(body) == length)
        return status, body


def malformed_cases():
    base = b'GET /health/live HTTP/1.1\r\nHost: localhost\r\n'
    cases = [(name, base + header + b'\r\n\r\n') for name, header in (
        ('negative-length', b'Content-Length: -1'),
        ('signed-length', b'Content-Length: +1'),
        ('overflow-length', b'Content-Length: 18446744073709551616'),
        ('over-budget-length', b'Content-Length: 1048577'),
        ('duplicate-length', b'Content-Length: 0\r\nContent-Length: 1'),
        ('conflicting-framing', b'Content-Length: 0\r\nTransfer-Encoding: chunked'),
        ('duplicate-host', b'Host: another.invalid'),
        ('control-header', b'X-Probe: synthetic\x00value'),
    )]
    cases.extend([
        ('unsupported-version', b'GET /health/live HTTP/9.9\r\nHost: localhost\r\n\r\n'),
        ('oversized-target', b'GET /'+b'x'*8193+b' HTTP/1.1\r\nHost: localhost\r\n\r\n'),
        ('oversized-headers', base+b'X-Probe: '+b'x'*65537+b'\r\n\r\n'),
    ])
    return cases


def run(port, browser, report, resources, save=lambda: None):
    require(type(port) is int and 1024 <= port <= 65535)
    report.update(schema=1, passed=False, syntheticOnly=True, externalNetwork=False,
                  maximumSeconds=120, maximumReplyBytes=MAX_REPLY, checks=[])
    deadline = time.monotonic() + 120

    def healthy():
        status, value = http(port, 'GET', '/health/live')
        require(status == 200 and value == {'status': 'alive'}, status)

    def case(name, operation):
        entry = {'name': name, 'passed': False}; report['checks'].append(entry)
        save()
        start = time.monotonic()
        try:
            require(start < deadline)
            metrics = operation()
            healthy()
            entry.update(metrics or {}, passed=True)
        except Exception as error:
            entry['failure'] = type(error).__name__
            if isinstance(error, BoundaryFailure) and error.status is not None: entry['actualStatus'] = error.status
        finally:
            entry['milliseconds'] = round((time.monotonic() - start) * 1000)
            save()

    def reject_wire(data):
        with closing(Wire(port)) as wire:
            try: wire.socket.sendall(data); status, _ = wire.response()
            except (BrokenPipeError, ConnectionResetError): status = 0
        require(status == 0 or 400 <= status < 500, status)
        return {'status': status}

    for label, data in malformed_cases():
        report['phase'] = 'wire-checks'
        case('http-' + label, lambda data=data: reject_wire(data))

    def fragmented():
        with closing(Wire(port)) as wire:
            for part in (b'GET /hea', b'lth/live HTTP/1.1\r\nHo', b'st: localhost\r\n', b'\r\n'):
                wire.socket.sendall(part); time.sleep(.02)
            status, body = wire.response()
        require(status == 200 and json.loads(body) == {'status': 'alive'}, status)

    def pipeline():
        with closing(Wire(port)) as wire:
            wire.socket.sendall(b'GET /health/live HTTP/1.1\r\nHost: localhost\r\n\r\n' * 8)
            for _ in range(8):
                status, body = wire.response()
                require(status == 200 and json.loads(body) == {'status': 'alive'}, status)
        return {'responses': 8}

    case('http-fragmented-valid', fragmented)
    case('http-pipeline-valid-after-rejections', pipeline)

    report['phase'] = 'account-fixture'; save()
    owner, other = (browser.BrowserClient('127.0.0.1', port) for _ in range(2))
    for client in (owner, other):
        client.register_and_login('docker_boundary_' + secrets.token_hex(8), secrets.token_urlsafe(24))
    status, categories = http(port, 'GET', '/api/tree/categories', client=owner)
    require(status == 200 and categories, status)
    base = {'requestId': 'boundary_' + secrets.token_hex(10), 'categoryId': str(categories[0]['id']), 'body': 'Synthetic boundary post'}

    def expect(method, path, payload, expected, client=owner, **options):
        status, value = http(port, method, path, payload, client, **options)
        require(status == expected, status)
        return value

    report['phase'] = 'business-checks'; save()
    post = expect('POST', '/api/tree/posts', base, 201)
    post_path = '/api/tree/posts/' + str(post['id'])
    case('authentication-required-read', lambda: (expect('GET', '/api/me', None, 401, client=None), None)[1])
    case('authentication-required-write', lambda: (expect('POST', '/api/tree/posts', base, 401, client=None), None)[1])
    invalid_cookie = SimpleNamespace(cookie='phase11_session=invalid-synthetic-cookie', csrf=owner.csrf)
    case('tampered-session-denied', lambda: (expect('GET', '/api/me', None, 401, client=invalid_cookie), None)[1])
    duplicate = b'{"requestId":"synthetic-duplicate",' + json.dumps(base).encode()[1:]
    invalid_utf8 = json.dumps({**base, 'requestId': base['requestId']+'-utf8', 'body':'BAD_UTF8'}).encode().replace(b'BAD_UTF8', b'\xff')
    orphan = json.dumps({**base, 'requestId': base['requestId']+'-orphan', 'body':'\ud800'}).encode()
    valid_json = json.dumps(base).encode()
    ignored_invalid = json.dumps({**base, 'padding':'BAD_UTF8'}).encode().replace(b'BAD_UTF8', b'\xff')
    key_invalid = valid_json[:-1] + b',"\xff":"synthetic"}'
    for label, raw in [('scalar-json', b'null'), ('array-json', b'[]'), ('truncated-json', b'{"body":'),
                       ('duplicate-json-field', duplicate), ('invalid-utf8', invalid_utf8), ('orphan-json-surrogate', orphan),
                       ('json-vertical-tab-prefix', b'\v'+valid_json), ('json-formfeed-member', b'{\f'+valid_json[1:]),
                       ('json-vertical-tab-suffix', valid_json+b'\v'), ('json-invalid-utf8-ignored-field', ignored_invalid),
                       ('json-invalid-utf8-key', key_invalid)]:
        def malformed(raw=raw):
            status, _ = raw_http(port, 'POST', '/api/tree/posts', raw, owner)
            require(status == 400, status); return {'status': status}
        case(label, malformed)
    padding = {**base, 'padding': ''}
    encoded = json.dumps(padding, ensure_ascii=False, separators=(',', ':')).encode()
    padding['padding'] = 'x' * (32768 - len(encoded))
    at_limit = json.dumps(padding, ensure_ascii=False, separators=(',', ':')).encode()
    require(len(at_limit) == 32768)
    for label, raw, expected in [('flat-json-at-byte-limit', at_limit, 201),
                                 ('flat-json-over-byte-limit', at_limit[:-1] + b' ' + at_limit[-1:], 400)]:
        def body_limit(raw=raw, expected=expected):
            status, _ = raw_http(port, 'POST', '/api/tree/posts', raw, owner)
            require(status == expected, status); return {'status': status, 'requestBytes': len(raw)}
        case(label, body_limit)
    for label, change in [('empty-request-key', {'requestId': ''}), ('oversized-request-key', {'requestId': 'x'*129}),
                          ('reserved-request-key', {'requestId': 'wish:boundary'}), ('oversized-text', {'requestId': base['requestId']+'-long', 'body': '中'*2001})]:
        case(label, lambda change=change: (expect('POST', '/api/tree/posts', {**base, **change}, 400), None)[1])
    for limit in ('0', '101', '-1', '18446744073709551616'):
        case('page-limit-' + ('overflow' if len(limit)>10 else limit),
             lambda limit=limit: (expect('GET', '/api/tree/posts?limit='+limit, None, 400), None)[1])
    case('csrf-required', lambda: (expect('POST', '/api/tree/posts', base, 403, csrf=False), None)[1])
    case('origin-required', lambda: (expect('POST', '/api/tree/posts', base, 403, origin='https://unapproved.invalid'), None)[1])
    case('origin-missing', lambda: (expect('POST', '/api/tree/posts', base, 403, origin=None), None)[1])
    case('origin-null', lambda: (expect('POST', '/api/tree/posts', base, 403, origin='null'), None)[1])
    case('origin-cannot-bypass-with-bearer', lambda: (expect('POST', '/api/tree/posts', base, 403,
         origin='https://unapproved.invalid', authorization='Bearer invalid-synthetic-token'), None)[1])
    case('cross-account-delete-denied', lambda: (expect('DELETE', post_path, None, 403, client=other), expect('GET', post_path, None, 200), None)[2])
    case('idempotent-repeat', lambda: require(expect('POST', '/api/tree/posts', base, 201)['id'] == post['id']))
    case('idempotent-payload-conflict', lambda: (expect('POST', '/api/tree/posts', {**base, 'body': 'Different synthetic content'}, 409), None)[1])
    case('unicode-at-published-limit', lambda: (expect('POST', '/api/tree/posts', {**base, 'requestId': base['requestId']+'-unicode', 'body': '中'*2000}, 201), None)[1])

    def concurrent():
        payload = {**base, 'requestId': base['requestId']+'-parallel'}
        with ThreadPoolExecutor(max_workers=2) as pool:
            values = list(pool.map(lambda _: expect('POST', '/api/tree/posts', payload, 201), range(2)))
        require(values[0]['id'] == values[1]['id']); return {'requests': 2, 'distinctRecords': 1}
    case('concurrent-idempotency', concurrent)

    def dropped_receipt():
        payload = {**base, 'requestId': base['requestId']+'-lost-body'}
        with closing(http_client.HTTPConnection('127.0.0.1', port, timeout=MAX_CASE_SECONDS)) as connection:
            connection.request('POST', '/api/tree/posts', json.dumps(payload).encode(),
                               {'Content-Type':'application/json','Origin':owner.origin,'Cookie':owner.cookie,'X-CSRF-Token':owner.csrf})
            response = connection.getresponse(); require(response.status == 201, response.status)
            response.close()  # Deliberately discard the generated ID/body, not the known commit status.
        first = expect('POST', '/api/tree/posts', payload, 201)
        repeated = expect('POST', '/api/tree/posts', payload, 201)
        require(first['id'] == repeated['id']); return {'distinctRecords': 1}
    case('lost-response-body-idempotent-recovery', dropped_receipt)

    def churn(count):
        for _ in range(count):
            with closing(socket.create_connection(('127.0.0.1', port), timeout=MAX_CASE_SECONDS)) as partial:
                partial.sendall(b'POST /api/tree/posts HTTP/1.1\r\nHost: localhost\r\nContent-Length: 4096\r\n\r\n{')
            ws, _ = owner.open_websocket(); ws.close()
            sse, _ = owner.open_sse(); sse.close()
            time.sleep(.04)
    report['phase'] = 'resource-baseline'; save()
    churn(2)
    baseline = resources()
    def resource_cycles():
        churn(10)
        deadline = time.monotonic() + 4
        after = resources()
        while after['fds'] > baseline['fds'] + 2 and time.monotonic() < deadline:
            time.sleep(.1); after = resources()
        require(after['fds'] <= baseline['fds'] + 2)
        return {'cycles':10,'partialBodyDisconnects':10,'webSocketDisconnects':10,'sseDisconnects':10,
                'fdBefore':baseline['fds'],'fdAfter':after['fds'],'threadsBefore':baseline['threads'],'threadsAfter':after['threads']}
    report['phase'] = 'resource-checks'; save()
    case('websocket-sse-abrupt-disconnect-resources', resource_cycles)
    def ready():
        status, value = http(port, 'GET', '/health/ready')
        require(status == 200 and value == {'status':'ready'}, status)
        return {'status': status}
    case('ready-after-faults', ready)
    report['passed'] = all(item['passed'] for item in report['checks'])
    if not report['passed']: raise BoundaryFailure()
    report['phase'] = 'complete'
    return report


def owned_listener(container, port, revision):
    require(re.fullmatch(r'nebula-release-[a-f0-9]{12}', container) and
            re.fullmatch(r'[a-f0-9]{40}', revision) and type(port) is int and 1024 <= port <= 65535)
    def docker(*arguments):
        value = subprocess.run(['docker', *arguments], capture_output=True, timeout=5)
        require(value.returncode == 0 and len(value.stdout) <= 8192)
        return value.stdout.decode('ascii').strip()
    identity = docker('inspect', '--format', '{{.State.Pid}} {{ index .Config.Labels "org.nebula.validation-owner" }}', container).split()
    require(len(identity) == 2 and identity[0].isdecimal() and int(identity[0]) > 1 and identity[1] == container)
    require(docker('port', container, '8080/tcp') == '127.0.0.1:' + str(port))
    proc = Path('/proc') / identity[0]
    require(proc.stat().st_uid == os.geteuid())
    status, stamp = http(port, 'GET', '/health/version')
    require(status == 200 and stamp.get('revision') == revision[:12], status)
    def resources():
        require(proc.stat().st_uid == os.geteuid())
        return {'fds': len(list((proc / 'fd').iterdir())), 'threads': len(list((proc / 'task').iterdir()))}
    return resources


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--container', required=True)
    parser.add_argument('--port', required=True, type=int)
    parser.add_argument('--revision', required=True)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args(argv)
    if (sys.platform != 'linux' or os.environ.get('GITHUB_ACTIONS') != 'true'
            or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted' or os.geteuid() == 0):
        parser.error('Only the explicitly owned ephemeral Linux runner is allowed')
    target = args.output
    require(target.name == 'web-boundaries.json' and target.parent.name.startswith('nebula-offline-')
            and not target.exists() and not target.is_symlink() and not target.parent.is_symlink()
            and target.parent.stat().st_uid == os.geteuid())
    report = {'passed': False, 'syntheticOnly': True, 'externalNetwork': False, 'checks': []}
    def save(): target.write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
    try:
        report['phase'] = 'owned-listener'; save()
        resources = owned_listener(args.container, args.port, args.revision)
        report['phase'] = 'web-cases'; save()
        from repro_runtime import browser_fixture
        run(args.port, browser_fixture(ROOT), report, resources, save)
    except Exception as error:
        report['failure'] = type(error).__name__
    finally:
        save(); print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__': sys.exit(main())
