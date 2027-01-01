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
import re
import shutil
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
sys.path.insert(0, str(ROOT / 'scripts/client'))
from desktop_identity import runtime_files, validate_receipt


def existing_openssl(explicit=None):
    """Use PATH or the existing Git installation; never install or scan the machine."""
    if explicit is not None:
        candidate = Path(explicit)
        if not candidate.is_absolute() or not candidate.is_file():
            raise ValueError('The selected existing OpenSSL executable is unavailable')
        return candidate.resolve()
    found = shutil.which('openssl')
    if found and Path(found).is_absolute() and Path(found).is_file():
        return Path(found).resolve()
    git = shutil.which('git')
    if git and Path(git).is_absolute():
        executable = Path(git).resolve()
        for candidate in (executable.parent.parent / 'usr/bin/openssl.exe',
                          executable.parent / 'openssl.exe',
                          executable.parent.parent / 'mingw64/bin/openssl.exe'):
            if candidate.is_file():
                return candidate.resolve()
    raise ValueError('Existing OpenSSL is required; no installation was attempted')


def candidate_identity(binary, frontend, build_receipt, revision):
    if not re.fullmatch(r'[a-f0-9]{40}', revision):
        raise ValueError('A full candidate source revision is required')
    selected = [Path(path) for path in (binary, frontend, build_receipt)]
    if any(path.is_symlink() or getattr(path, 'is_junction', lambda: False)()
           or not path.resolve().is_relative_to(ROOT.resolve()) for path in selected):
        raise ValueError('Candidate resources must remain inside this checkout')
    binary, frontend, build_receipt = [path.resolve() for path in selected]
    if frontend != binary.parent / 'frontend/phase11':
        raise ValueError('Use the exact frozen candidate frontend')
    raw = build_receipt.read_bytes()
    receipt = json.loads(raw)
    if not isinstance(receipt, dict):
        raise ValueError('A candidate build receipt object is required')
    validate_receipt(receipt, runtime_files(binary.parent, binary), revision)
    return {'revision': revision, 'binarySha256': receipt['files']['nebula_companion.exe'],
            'buildReceiptSha256': hashlib.sha256(raw).hexdigest(),
            'frontendVersion': receipt['frontendVersion'], 'extensionVersion': receipt['extensionVersion'],
            'candidateEvidence': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', required=True, type=Path)
    parser.add_argument('--frontend', type=Path, help='Exact frozen frontend; defaults beside the binary')
    parser.add_argument('--openssl', type=Path, help='Existing executable; otherwise use PATH or existing Git')
    parser.add_argument('--build-receipt', required=True, type=Path)
    parser.add_argument('--revision', required=True, help='Full source revision from the reviewed build receipt')
    parser.add_argument('--lifecycle', action='store_true', help='Owned cancellation, deadline and uncertain-write fixture')
    parser.add_argument('--documents', action='store_true', help='Read only four newly generated synthetic documents')
    parser.add_argument('--inspection-module', type=Path, help='Explicitly acquired task-owned Playwright module')
    parser.add_argument('--document-fixture-root', type=Path,
                        help='Visible fixture subdirectory inside the current workspace for hidden checkouts')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.document_fixture_root and not args.documents:
        parser.error('An explicit document fixture directory requires --documents')
    args.frontend = args.frontend or args.binary.resolve().parent / 'frontend/phase11'
    identity = candidate_identity(args.binary, args.frontend, args.build_receipt, args.revision)
    openssl = existing_openssl(args.openssl)
    if args.output and (args.output.exists() or args.output.is_symlink()
                        or not args.output.resolve().is_relative_to(ROOT.resolve())):
        parser.error('Choose an unused result file inside this checkout')
    base = ROOT / 'build-client/mcp-desktop'
    base.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix='synthetic-', dir=base))
    certificate, key = run / 'localhost.pem', run / 'synthetic.key'
    subprocess.run([str(openssl), 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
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
            if self.path.split('?', 1)[0] in ('/robots.txt', '/synthetic-mcp-public-page'):
                page_requested.set()
                return self.respond(404, {})
            cookie = self.headers.get('Cookie', '')
            if self.path != '/api/me' or cookie not in ('phase11_session=synthetic-101', 'phase11_session=synthetic-102'):
                return self.respond(401, {})
            self.respond(200, {'user': {'id': cookie[-3:]}, 'csrfToken': 'synthetic-only'})

    page_requested = threading.Event()
    peer = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Peer)
    peer.daemon_threads = True
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(certificate, key)
    peer.socket = context.wrap_socket(peer.socket, server_side=True)
    thread = threading.Thread(target=peer.serve_forever, daemon=True)
    thread.start()
    report = {'schema': 1, **identity, 'passed': False, 'syntheticOnly': True,
              'externalNetwork': False, 'thirdPartyMcpTested': False, 'checks': [],
              'testSourceSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}
    children = []
    verified_tools = []
    office_resources = {}

    def checked(condition, name):
        if not condition:
            report['failedCheck'] = name
            raise RuntimeError(name)
        report['checks'].append(name)

    def start(configured, registry=None):
        stop = run / ('stop-' + str(len(children)) + '.request')
        command = [str(args.binary.resolve()), '--server', 'localhost', '--tls-port', str(peer.server_port),
                   '--connect-host', '127.0.0.1', '--certificate-sha256', fingerprint,
                   '--frontend', str(args.frontend.resolve()), '--data-dir', str(run / 'private'),
                   '--stop-file', str(stop)]
        if configured:
            command.extend(('--python', sys.executable))
        if registry:
            command.extend(('--mcp-config', str(registry)))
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

    def check_remaining_builtins(session):
        # Both tests use the exact packaged built-in stdio server reached via native HTTP.
        def discover(server, name):
            session.call('POST', PREFIX + '/discover', {'server': server, 'confirmed': True})
            state = next(row for row in session.call('GET', PREFIX)['servers'] if row['id'] == server)
            checked(state['connected'] and state['trustedBuiltin']
                    and [tool['name'] for tool in state['tools']] == [name], server + '_native_discovery')
            return state['tools'][0]

        matlab = discover('matlab', 'polynomial')
        # Native discovery omits the field for ready tools and sets it to false for missing prerequisites.
        matlab_available = matlab.get('available', True) is True
        if not matlab_available:
            checked(matlab.get('available') is False and 'MATLAB Engine' in matlab.get('unavailableReason', '')
                    and str(run) not in matlab['unavailableReason'], 'matlab_native_dependency_message')
            identity = {'server': 'matlab', 'tool': 'polynomial'}
            session.call('POST', PREFIX + '/authorize', {**identity, 'confirmed': True, 'mode': 'once'}, expected=400)
            denied = session.call('POST', PREFIX + '/preview', {**identity, 'arguments': {}}, expected=400)
            checked('前置依赖未就绪' in denied['message'], 'matlab_missing_dependency_blocks_authorize_and_preview')
            state = next(row for row in session.call('GET', PREFIX)['servers'] if row['id'] == 'matlab')
            checked(not state['tools'][0]['authorized'] and not any(
                row['server'] == 'matlab' for row in session.call('GET', PREFIX + '/tasks')['items']),
                'matlab_missing_dependency_has_no_grant_or_task')

        public = discover('public-page', 'collect_public_page')
        checked(public.get('available', True) is True, 'public_page_builtin_available')
        identity = {'server': 'public-page', 'tool': 'collect_public_page'}
        # The only candidate address belongs to the synthetic peer in this test.
        preview = {**identity, 'arguments': {
            'url': f'https://127.0.0.1:{peer.server_port}/synthetic-mcp-public-page',
            'approvedHost': '127.0.0.1', 'acknowledged': True, 'engine': 'builtin',
        }}
        session.call('POST', PREFIX + '/preview', preview, expected=400)
        checked(True, 'public_page_requires_an_explicit_grant')
        session.call('POST', PREFIX + '/authorize', {**identity, 'confirmed': True, 'mode': 'once'})
        draft = session.call('POST', PREFIX + '/preview', preview)
        confirmation = {'id': draft['id'], 'digest': draft['digest']}
        session.call('POST', PREFIX + '/confirm', confirmation, expected=202)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            receipt = session.call('GET', PREFIX + '/tasks/' + draft['id'])
            if receipt['state'] not in ('queued', 'running'):
                break
            time.sleep(.05)
        else:
            raise RuntimeError('public_page_policy_receipt_timed_out')
        result = receipt.get('result', {})
        checked(receipt['state'] == 'failed' and result.get('isError') is True
                and '仅允许显式批准的 HTTPS 公网域名' in result['content'][0]['text']
                and 'structuredContent' not in result, 'public_page_disallowed_target_returns_native_policy_failure')
        checked(not page_requested.is_set(), 'public_page_disallowed_target_never_reaches_owned_peer')
        repeated = session.call('POST', PREFIX + '/confirm', confirmation)
        checked(repeated['state'] == 'failed', 'public_page_repeat_confirmation_keeps_failure')
        session.call('POST', PREFIX + '/preview', preview, expected=400)
        checked(True, 'public_page_failure_consumes_once_grant')
        return {'matlab': {'dependencyReady': matlab_available, 'unavailableGuardVerified': not matlab_available,
                           'calculationRun': False},
                'publicPage': {'disallowedTargetRejected': True, 'requestsReceivedByPeer': 0, 'publicPageRead': False}}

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
            document = base64.b64decode(resource['blob'])
            office_resources['.docx' if tool == 'create_docx' else '.xlsx'] = document
            with ZipFile(io.BytesIO(document)) as archive:
                checked(b'Synthetic' in archive.read(part), tool + '_valid_ooxml_roundtrip')
            session.call('POST', PREFIX + '/confirm', confirmation)
            retained.append(draft['id'])
            checked(len(session.call('GET', PREFIX + '/tasks')['items']) == len(retained), tool + '_duplicate_confirm_is_idempotent')
            session.call('POST', PREFIX + '/preview', preview, expected=400)
            checked(True, tool + '_once_grant_is_consumed')
        verified_tools.extend(('office:create_docx', 'office:create_xlsx'))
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
        report['additionalBuiltinGuards'] = check_remaining_builtins(session)
        stop_current()

        if args.lifecycle:
            import mcp_lifecycle_fixture as lifecycle
            report['lifecycleFixtureSha256'] = hashlib.sha256(Path(lifecycle.__file__).read_bytes()).hexdigest()
            registry, markers = lifecycle.registry(run)
            session = start(True, registry)
            login(session)
            result = lifecycle.run_checks(session, checked, markers, login)
            report['lifecycle'] = {name: result[name] for name in ('readTimeoutMs', 'allFixtureProcessesStopped')}
            stop_current()
            session = start(True, registry)
            login(session)
            task = session.call('GET', PREFIX + '/tasks/' + result['uncertainTask'])
            checked(task['state'] == 'uncertain' and 'result' not in task,
                    'uncertain_write_survives_native_restart_without_success')
            reply = session.call('POST', PREFIX + '/confirm', result['uncertainConfirmation'])
            checked(reply['state'] == 'uncertain', 'restart_does_not_replay_uncertain_write')
            checked((markers / 'stop-write.calls').read_text(encoding='ascii') == '1\n',
                    'restarted_write_fixture_still_has_one_dispatch')
            stop_current()
            checked(lifecycle.all_stopped(markers), 'native_restart_keeps_all_owned_fixture_children_stopped')
        if args.documents:
            import mcp_document_fixture as documents
            report['documentFixtureSha256'] = hashlib.sha256(Path(documents.__file__).read_bytes()).hexdigest()
            registry, expected = documents.registry(run, office_resources, args.document_fixture_root)
            # Missing optional browser files must not create an executable grant.
            configuration = json.loads(registry.read_text(encoding='utf-8'))
            configuration['browserInspection'] = {
                'node': str(run / 'missing-node.exe'),
                'playwright': str(run / 'missing-playwright.cjs'),
                'browser': str(run / 'missing-edge.exe'),
            }
            registry.write_text(json.dumps(configuration), encoding='utf-8')
            session = start(True, registry)
            login(session)
            browser = next(item for item in session.call('GET', PREFIX)['servers'] if item['id'] == 'browser-inspection')
            checked(not browser['connected'] and not browser['tools'], 'unavailable_browser_is_not_discovered_implicitly')
            session.call('POST', PREFIX + '/discover', {'server': 'browser-inspection', 'confirmed': True})
            browser = next(item for item in session.call('GET', PREFIX)['servers'] if item['id'] == 'browser-inspection')
            tool = browser['tools'][0]
            checked(browser['connected'] and tool.get('available') is False and bool(tool.get('unavailableReason')),
                    'native_missing_browser_dependencies_are_unavailable')
            checked(str(run) not in tool['unavailableReason'], 'missing_browser_guidance_has_no_private_path')
            session.call('POST', PREFIX + '/authorize',
                         {'server': 'browser-inspection', 'tool': 'inspect_page', 'confirmed': True, 'mode': 'once'}, expected=400)
            checked(True, 'native_unavailable_browser_cannot_be_authorized')
            denied = session.call('POST', PREFIX + '/preview',
                                  {'server': 'browser-inspection', 'tool': 'inspect_page', 'arguments': {'path': '/tools'}}, expected=400)
            checked('前置依赖未就绪' in denied['message'], 'native_unavailable_browser_cannot_be_previewed')
            browser = next(item for item in session.call('GET', PREFIX)['servers'] if item['id'] == 'browser-inspection')
            checked(not browser['tools'][0]['authorized'] and not any(
                item['server'] == 'browser-inspection' for item in session.call('GET', PREFIX + '/tasks')['items']),
                'unavailable_browser_has_no_grant_or_task')
            report['unavailableGuardVerified'] = ['browser-inspection:inspect_page']
            retained_documents = documents.run_checks(session, checked, expected)
            login(session, False)
            session.call('GET', PREFIX + '/tasks/' + retained_documents[0], expected=404)
            checked(True, 'other_account_cannot_read_synthetic_document_receipt')
            stop_current()
            session = start(True, registry)
            login(session)
            documents.restart_checks(session, checked, retained_documents)
            stop_current()
            verified_tools.extend(('documents:list_documents', 'documents:read_document'))
            report['documents'] = {'syntheticOnly': True, 'fileTypes': ['txt', 'md', 'docx', 'xlsx'],
                                   'documentsRead': 4, 'outsideDirectoryDenied': True,
                                   'lineEndingsVerified': ['LF', 'CRLF']}
        if args.inspection_module:
            import mcp_inspection_fixture as inspection
            report['inspectionFixtureSha256'] = hashlib.sha256(Path(inspection.__file__).read_bytes()).hexdigest()
            report['inspectionBoundarySha256'] = hashlib.sha256((ROOT / 'tests/client/browser_inspection_runtime.cjs').read_bytes()).hexdigest()
            programs = inspection.configuration(args.inspection_module)
            registry = run / 'owned-inspection-registry.json'
            registry.write_text(json.dumps({'servers': [], 'browserInspection': programs}), encoding='utf-8')
            session = start(True, registry)
            login(session)
            report['inspection'] = inspection.run_checks(session, checked, programs)
            stop_current()
            verified_tools.append('browser-inspection:inspect_page')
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
        try:
            report['resourceIdentityUnchanged'] = identity == candidate_identity(
                args.binary, args.frontend, args.build_receipt, args.revision)
        except (ValueError, OSError):
            report['resourceIdentityUnchanged'] = False
        report['passed'] = report['passed'] and report['resourceIdentityUnchanged']
        report['toolsVerified'] = verified_tools if report['passed'] else []
        output = args.output or run / 'report.json'
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
        print(json.dumps(report))
    if not report['passed']:
        raise RuntimeError('Native MCP candidate acceptance failed')


if __name__ == '__main__':
    main()
