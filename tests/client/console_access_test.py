"""Real native proxy against an owned synthetic TLS peer, without real accounts."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import http.server
import json
from pathlib import Path
import queue
import secrets
import ssl
import subprocess
import tempfile
import threading
import urllib.error
import urllib.request
from desktop_server_e2e import Session

ROOT = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', required=True, type=Path)
    parser.add_argument('--openssl', required=True, type=Path, help='Existing approved OpenSSL; never installs one')
    args = parser.parse_args()
    base = ROOT / 'build-client/console-access'
    base.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix='synthetic-', dir=base))
    certificate, key = run / 'localhost.pem', run / 'synthetic.key'
    subprocess.run([str(args.openssl.resolve()), 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
                    '-days', '1', '-subj', '/CN=localhost', '-addext',
                    'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', str(key), '-out', str(certificate)],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20)
    fingerprint = hashlib.sha256(ssl.PEM_cert_to_DER_cert(certificate.read_text('ascii'))).hexdigest()
    started, release = threading.Event(), threading.Event()
    switches = {'unavailable': False, 'delay': False}

    class Peer(http.server.BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, *_):
            pass

        def respond(self, status, value, cookie=None):
            body = json.dumps(value).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            if cookie:
                self.send_header('Set-Cookie', cookie)
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            length = int(self.headers.get('Content-Length', '0'))
            if length > 4096:
                return self.respond(413, {})
            payload = json.loads(self.rfile.read(length) or b'{}')
            if self.path != '/api/auth/login':
                return self.respond(404, {})
            account = '101' if payload.get('username') == 'synthetic-special' else '102'
            self.respond(200, {'user': {'id': account, 'role': 'administrator'},
                              'csrfToken': 'synthetic-only'}, 'phase11_session=synthetic-' + account + '; Path=/; HttpOnly')

        def do_GET(self):
            if self.path != '/api/private/agent-control/access':
                return self.respond(404, {})
            allowed = self.headers.get('Cookie', '') == 'phase11_session=synthetic-101'
            if switches['delay']:
                started.set()
                release.wait(8)
            if switches['unavailable']:
                return self.respond(503, {})
            self.respond(200 if allowed else 404, {'id': '101'} if allowed else {})

    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Peer)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(certificate, key)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    stop = run / 'stop.request'
    command = [str(args.binary.resolve()), '--server', 'localhost', '--tls-port', str(server.server_port),
               '--connect-host', '127.0.0.1', '--certificate-sha256', fingerprint,
               '--frontend', str(ROOT / 'frontend/phase11'), '--data-dir', str(run / 'private'),
               '--stop-file', str(stop)]
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                               encoding='utf-8', creationflags=subprocess.CREATE_NO_WINDOW)
    lines = queue.Queue()

    def launch_line():
        for line in process.stdout:
            if line.startswith('http://localhost:'):
                lines.put(line.strip())
    threading.Thread(target=launch_line, daemon=True).start()
    report = {'passed': False, 'syntheticOnly': True, 'externalNetwork': False, 'checks': []}

    def checked(condition, name):
        if not condition:
            raise RuntimeError(name)
        report['checks'].append(name)

    try:
        origin, token = lines.get(timeout=20).split('/phase11/#companion=')
        session = Session(origin)
        session.call('POST', '/api/local/session/bootstrap', {'token': token})

        def login(special):
            session.call('POST', '/api/auth/login', {'username': 'synthetic-special' if special else 'synthetic-ordinary',
                                                    'password': 'synthetic-only'})

        def asset(path):
            try:
                response = session.http.open(urllib.request.Request(origin + path, headers={'Origin': origin}), timeout=12)
            except urllib.error.HTTPError as error:
                response = error
            return response.status, response.read(), response.headers

        login(True)
        status, body, headers = asset('/phase11/agent-control/index.html')
        checked(status == 200 and b'control-navigation' in body, 'explicit_special_account_can_open_local_console')
        checked(headers.get('Cache-Control') == 'no-store', 'private_console_is_not_cached')
        checked(all(('href="' + path + '"').encode() in body for path in ('/study', '/career', '/chat', '/tools', '/me')),
                'console_keeps_return_navigation')
        checked(asset('/phase11/agent-control/app.js')[0] == 200, 'authorized_local_script_is_available')
        login(False)
        checked(all(asset('/phase11/agent-control/' + name)[0] == 404 for name in ('', 'index.html', 'app.js', 'WorkflowCanvas.js')),
                'administrator_without_special_allowlist_cannot_open_console_aliases')
        denied = asset('/phase11/agent-control/index.html')[1]
        checked(b'href="/career"' in denied and b'workflow-canvas-root' not in denied,
                'denial_page_has_return_navigation_without_console_content')
        checked(asset('/phase11/shared/SchemaForm/SchemaForm.js')[0] == 200, 'ordinary_parameter_forms_remain_available')
        login(True)
        switches['unavailable'] = True
        checked(asset('/phase11/agent-control/')[0] == 404, 'permission_service_failure_denies_console')
        switches['unavailable'] = False
        switches['delay'] = True
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(asset, '/phase11/agent-control/index.html')
            checked(started.wait(5), 'delayed_permission_check_started')
            login(False)
            release.set()
            checked(pending.result(timeout=12)[0] == 404, 'account_switch_discards_previous_authorization')
        report['passed'] = True
    except Exception as error:
        report['error'] = type(error).__name__
        raise
    finally:
        release.set()
        stop.touch()
        try:
            process.wait(timeout=12)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)
            key.unlink(missing_ok=True)
            report['cleanShutdown'] = process.poll() == 0
            report['passed'] = report['passed'] and report['cleanShutdown']
            (run / 'report.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
            print(json.dumps({'artifact': str(run), **report}))
    if not report['passed']:
        raise RuntimeError('Synthetic native peer did not stop cleanly')


if __name__ == '__main__':
    main()
