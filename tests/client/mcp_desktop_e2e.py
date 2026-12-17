"""Native desktop HTTP -> MCP -> owned Office stdio, with a synthetic TLS peer.

No real account, existing profile, document, external service or network tunnel is
used. Bootstrap values and synthetic session credentials stay in process memory.
"""
import argparse
import base64
import hashlib
import http.server
import io
import json
from pathlib import Path
import queue
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from zipfile import ZipFile

from desktop_server_e2e import Session

ROOT = Path(__file__).resolve().parents[2]
PREFIX = '/api/local/assistant/mcp'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', required=True, type=Path)
    parser.add_argument('--frontend', type=Path, default=ROOT / 'frontend/phase11')
    parser.add_argument('--openssl', required=True, type=Path, help='Existing executable; no installation')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    base = ROOT / 'build-client/mcp-desktop'
    base.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix='synthetic-', dir=base))
    certificate, key = run / 'localhost.pem', run / 'synthetic.key'
    subprocess.run([str(args.openssl.resolve()), 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
                    '-days', '1', '-subj', '/CN=localhost', '-addext',
                    'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', str(key), '-out', str(certificate)],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20)
    fingerprint = hashlib.sha256(ssl.PEM_cert_to_DER_cert(certificate.read_text('ascii'))).hexdigest()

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
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 <= size <= 4096:
                return self.respond(413, {})
            body = json.loads(self.rfile.read(size) or b'{}')
            if self.path != '/api/auth/login' or body.get('password') != 'synthetic-only':
                return self.respond(401, {})
            account = '101' if body.get('username') == 'synthetic-owner' else '102'
            self.respond(200, {'user': {'id': account}, 'csrfToken': 'synthetic-only'},
                         'phase11_session=synthetic-' + account + '; Path=/; HttpOnly')

        def do_GET(self):
            cookie = self.headers.get('Cookie', '')
            if self.path != '/api/me' or cookie not in ('phase11_session=synthetic-101', 'phase11_session=synthetic-102'):
                return self.respond(401, {})
            self.respond(200, {'user': {'id': cookie[-3:]}, 'csrfToken': 'synthetic-only'})

    peer = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Peer)
    peer.daemon_threads = True
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(certificate, key)
    peer.socket = context.wrap_socket(peer.socket, server_side=True)
    thread = threading.Thread(target=peer.serve_forever, daemon=True)
    thread.start()
    report = {'passed': False, 'syntheticOnly': True, 'externalNetwork': False, 'checks': []}
    children = []

    def checked(condition, name):
        if not condition:
            raise RuntimeError(name)
        report['checks'].append(name)

    def start(configured):
        stop = run / ('stop-' + str(len(children)) + '.request')
        command = [str(args.binary.resolve()), '--server', 'localhost', '--tls-port', str(peer.server_port),
                   '--connect-host', '127.0.0.1', '--certificate-sha256', fingerprint,
                   '--frontend', str(args.frontend.resolve()), '--data-dir', str(run / 'private'),
                   '--stop-file', str(stop)]
        if configured:
            command.extend(('--python', sys.executable))
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                   text=True, encoding='utf-8', creationflags=subprocess.CREATE_NO_WINDOW)
        children.append((process, stop))
        lines = queue.Queue()

        def read():
            for line in process.stdout:
                if line.startswith('http://localhost:'):
                    lines.put(line.strip())
        threading.Thread(target=read, daemon=True).start()
        origin, token = lines.get(timeout=20).split('/phase11/#companion=')
        session = Session(origin)
        session.call('GET', PREFIX, expected=401)
        session.call('POST', '/api/local/session/bootstrap', {'token': token})
        session.local_csrf = session.call('GET', '/api/local/session/info')['csrfToken']
        return session

    def stop_current():
        process, stop = children[-1]
        stop.touch()
        checked(process.wait(timeout=15) == 0, 'native_clean_shutdown_' + str(len(children)))

    def login(session, owner=True):
        result = session.call('POST', '/api/auth/login',
                              {'username': 'synthetic-owner' if owner else 'synthetic-other', 'password': 'synthetic-only'})
        session.csrf = result['csrfToken']
        session.account = str(result['user']['id'])

    def completed(session, task):
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            result = session.call('GET', PREFIX + '/tasks/' + task)
            if result['state'] not in ('queued', 'running'):
                checked(result['state'] == 'completed', 'owned_office_task_completed')
                return result
            time.sleep(.05)
        raise RuntimeError('owned_office_task_timed_out')

    try:
        session = start(False)
        login(session)
        initial = session.call('GET', PREFIX)
        checked(not initial['available'] and initial['configurationStatus'] == 'python-not-configured',
                'missing_launch_argument_is_reported_by_real_http')
        checked(bool(initial['configurationWarning']) and str(run) not in initial['configurationWarning'],
                'startup_guidance_has_no_private_path')
        checked(not session.call('GET', '/api/local/assistant/capabilities')['mcp'], 'capability_is_not_falsely_ready')
        stop_current()

        session = start(True)
        login(session)
        catalog = session.call('GET', PREFIX)
        checked(catalog['available'] and catalog['configurationStatus'] == 'configured', 'explicit_python_enables_native_mcp')
        checked(not catalog['configurationWarning'], 'configured_launch_has_no_startup_warning')
        checked({item['id'] for item in catalog['servers']} == {'office', 'matlab', 'public-page'}, 'default_services_are_registered')
        checked(not any(item['connected'] for item in catalog['servers']), 'directory_read_never_discovers_services')
        checked(session.call('GET', '/api/local/assistant/capabilities')['mcp'], 'capability_matches_runtime')
        session.call('POST', PREFIX + '/discover', {'server': 'office', 'confirmed': True})
        office = next(item for item in session.call('GET', PREFIX)['servers'] if item['id'] == 'office')
        checked(office['connected'] and {item['name'] for item in office['tools']} == {'create_docx', 'create_xlsx'},
                'actual_owned_stdio_office_discovery')
        retained = []
        for tool, arguments, part in (
            ('create_docx', {'title': 'Synthetic', 'paragraphs': ['Synthetic body']}, 'word/document.xml'),
            ('create_xlsx', {'title': 'Synthetic', 'rows': [['Synthetic', 3]]}, 'xl/worksheets/sheet1.xml'),
        ):
            preview = {'server': 'office', 'tool': tool, 'arguments': arguments}
            session.call('POST', PREFIX + '/preview', preview, expected=400)
            checked(True, tool + '_requires_grant')
            session.call('POST', PREFIX + '/authorize', {'server': 'office', 'tool': tool, 'confirmed': True, 'mode': 'once'})
            draft = session.call('POST', PREFIX + '/preview', preview)
            confirmation = {'id': draft['id'], 'digest': draft['digest']}
            session.call('POST', PREFIX + '/confirm', confirmation, expected=202)
            receipt = completed(session, draft['id'])
            resource = next(item['resource'] for item in receipt['result']['content'] if item['type'] == 'resource')
            with ZipFile(io.BytesIO(base64.b64decode(resource['blob']))) as archive:
                checked(b'Synthetic' in archive.read(part), tool + '_valid_ooxml_roundtrip')
            session.call('POST', PREFIX + '/confirm', confirmation)
            retained.append(draft['id'])
            checked(len(session.call('GET', PREFIX + '/tasks')['items']) == len(retained), tool + '_duplicate_confirm_is_idempotent')
            session.call('POST', PREFIX + '/preview', preview, expected=400)
            checked(True, tool + '_once_grant_is_consumed')
        login(session, False)
        checked(not session.call('GET', PREFIX + '/tasks')['items'], 'other_account_cannot_list_owner_receipts')
        session.call('GET', PREFIX + '/tasks/' + retained[0], expected=404)
        checked(True, 'other_account_cannot_read_owner_receipt')
        login(session)
        checked({item['id'] for item in session.call('GET', PREFIX + '/tasks')['items']} == set(retained),
                'owner_receipts_survive_account_switch')
        audit = session.call('GET', PREFIX + '/audit')['items']
        checked(bool(audit) and all('arguments' not in row and 'argsHash' not in row for row in audit),
                'audit_contains_metadata_only')
        stop_current()

        session = start(True)
        login(session)
        checked({item['id'] for item in session.call('GET', PREFIX + '/tasks')['items']} == set(retained),
                'owner_receipts_survive_native_restart')
        stop_current()
        report['passed'] = True
    except Exception as error:
        report['error'] = type(error).__name__
        raise
    finally:
        for process, stop in children:
            if process.poll() is None:
                stop.touch()
                process.wait(timeout=15)
        peer.shutdown()
        peer.server_close()
        thread.join(timeout=3)
        key.unlink(missing_ok=True)
        report['cleanShutdown'] = all(process.poll() == 0 for process, _ in children)
        report['passed'] = report['passed'] and report['cleanShutdown']
        output = args.output or run / 'report.json'
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
        print(json.dumps(report))


if __name__ == '__main__':
    main()
