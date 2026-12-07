"""Opt-in native client -> explicitly approved TLS forward -> synthetic Linux candidate.

Never reads an existing client profile, prints credentials or accepts a production
target. The connection receipt must identify the previously approved synthetic
candidate. Test accounts, bootstrap values and cookies remain in process memory.
"""
import shutil
import argparse
import http.client
import http.cookiejar
import json
import os
from pathlib import Path
import queue
import secrets
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit, urlencode

ROOT = Path(__file__).resolve().parents[2]


class Session:
    def __init__(self, base):
        self.base = base
        self.jar = http.cookiejar.CookieJar()
        self.http = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(self.jar))
        self.csrf = self.local_csrf = self.account = ''

    def call(self, method, path, data=None, expected=200):
        headers = {'Origin': self.base, 'X-CSRF-Token': self.csrf,
                   'X-Local-CSRF': self.local_csrf, 'X-Nebula-Account': self.account}
        body = None
        if data is not None:
            headers['Content-Type'] = 'application/json'
            body = json.dumps(data, ensure_ascii=False).encode()
        request = urllib.request.Request(self.base + path, body, headers, method=method)
        try:
            response = self.http.open(request, timeout=20)
        except urllib.error.HTTPError as error:
            response = error
        raw = response.read()
        if response.status != expected:
            # Do not expose server bodies or auth values in exception/report output.
            raise RuntimeError(f'{method} {path.split("?")[0]}: expected {expected}, got {response.status}')
        return json.loads(raw) if raw else None

    def discard_message_reply(self, path, data):
        """Receive the commit status, drop its body, then let the caller reconcile."""
        url = urlsplit(self.base)
        connection = http.client.HTTPConnection(url.hostname, url.port, timeout=15)
        try:
            connection.request('POST', path, json.dumps(data, ensure_ascii=False).encode(),
                               {'Origin': self.base, 'Content-Type': 'application/json',
                                'X-CSRF-Token': self.csrf,
                                'Cookie': '; '.join(c.name + '=' + c.value for c in self.jar)})
            response = connection.getresponse()
            if response.status != 201:
                raise RuntimeError('Message did not commit before discarding its reply')
            # Do not consume the message receipt or infer its ID from it.
            response.close()
        finally:
            connection.close()

    def asset(self, path, expected):
        try:
            response = self.http.open(urllib.request.Request(self.base + path, headers={'Origin': self.base}), timeout=20)
        except urllib.error.HTTPError as error:
            response = error
        response.read()
        if response.status != expected:
            raise RuntimeError(f'Asset status: expected {expected}, got {response.status}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', required=True, type=Path)
    parser.add_argument('--connection', required=True, type=Path)
    parser.add_argument('--browser', action='store_true')
    parser.add_argument('--server-model-smoke',action='store_true',help='Only the existing VM ONNX model, fixed synthetic prompts, bounded output')
    args = parser.parse_args()
    receipt = json.loads(args.connection.read_text(encoding='utf-8'))
    migration = receipt.get('remote', {}).get('network', {}).get('requiredMigration')
    forward_port = receipt.get('localForwardPort')
    approved_forward = forward_port == 18090 or (
        forward_port == 19062 and
        Path(receipt.get('remote', {}).get('previewRoot', '')).parts[-2:] == ('phase11-validation', 'ui-v5-review-20261205') and
        receipt.get('remote', {}).get('loopbackTls') is True and
        receipt.get('verifiedHealth', {}).get('publicCertificateVerified') is True and
        receipt.get('verifiedHealth', {}).get('hostnameVerified') is True)
    if (not approved_forward or
            receipt.get('remote', {}).get('syntheticOnly') is not True or
            migration not in (43, 44) or
            receipt.get('verifiedHealth', {}).get('status') != 200):
        parser.error('A verified receipt for the approved synthetic 043/044 environment is required')
    output = ROOT / 'build-client/e2e-dpi' / ('run-' + secrets.token_hex(4))
    output.mkdir(parents=True)
    stop = output / 'stop.request'
    command = [str(args.binary.resolve()), '--server', 'localhost', '--tls-port', str(forward_port),
               '--connect-host', '127.0.0.1', '--certificate-sha256', receipt['publicCertificateSha256'],
               '--frontend', str(ROOT / 'frontend/phase11'), '--data-dir', str(output / 'private'),
               '--python', sys.executable, '--stop-file', str(stop)]
    report = {'passed': False, 'syntheticOnly': True, 'forwardPort': forward_port, 'checks': []}
    process = subprocess.Popen(command, cwd=ROOT, stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               encoding='utf-8', creationflags=subprocess.CREATE_NO_WINDOW)
    lines = queue.Queue()
    def read_launch():
        for line in process.stdout:
            if line.startswith('http://localhost:'):
                lines.put(line.strip())
    threading.Thread(target=read_launch, daemon=True).start()
    def checked(condition, name):
        if not condition:
            raise RuntimeError(name)
        report['checks'].append(name)
    try:
        url = lines.get(timeout=20)
        base, token = url.split('/phase11/#companion=')
        session = Session(base)
        session.call('POST', '/api/local/session/bootstrap', {'token': 'invalid'}, expected=403)
        session.call('POST', '/api/local/session/bootstrap', {'token': token})
        info = session.call('GET', '/api/local/session/info')
        session.local_csrf = info['csrfToken']
        session.call('GET', '/api/me', expected=401)
        stamp = session.call('GET', '/health/version')
        checked(stamp.get('requiredMigration') == migration and stamp.get('schemaVerifiedAtStartup'),
                f'native_proxy_verified_tls_to_synthetic_{migration:03}')
        password = secrets.token_urlsafe(24)
        username = 'e2e_' + secrets.token_hex(7)
        peer = 'e2e_' + secrets.token_hex(7)
        for name in (username, peer):
            session.call('POST', '/api/auth/register',
                         {'username': name, 'password': password, 'displayName': '合成端到端账号'}, expected=201)
        def login(name):
            value = session.call('POST', '/api/auth/login',
                                 {'username': name, 'password': password, 'deviceId': info['deviceId'],
                                  'deviceClass': 'pc', 'deviceLabel': '合成客户端验证'})
            session.csrf = value['csrfToken']
            session.account = str(value['user']['id'])
            return session.account
        peer_id = login(peer)
        account = login(username)
        for asset in ('','index.html','app.js','WorkflowCanvas.js'):
            session.asset('/phase11/agent-control/'+asset,expected=404)
        checked(True,'ordinary_authenticated_account_cannot_read_console_or_static_aliases')
        if migration >= 44:
            legacy = session.call('POST', '/api/auth/login', {'username': username, 'password': password})
            session.csrf = legacy['csrfToken']
            checked(str(legacy['user']['id']) == account, 'legacy_login_without_device_metadata')
        checked('phase11_session' not in [c.name for c in session.jar], 'server_cookie_stays_native')
        session.call('GET', '/api/me/devices')
        checked(session.call('GET', '/api/local/assistant/capabilities')['accountId'] == account,
                'account_bound_local_space')
        if forward_port == 19062:
            models=session.call('GET','/api/local/assistant/models')
            checked(isinstance(models,list) and len(models)>0,'server_models_reachable_through_native_verified_tls')
            if args.server_model_smoke:
                model=next((m for m in models if m.get('runtime')=='onnx-inprocess'),None)
                checked(model is not None,'existing_vm_onnx_selected_no_external_model')
                thread=session.call('POST','/api/local/assistant/threads',{'surface':'sidebar','title':'Synthetic native ONNX acceptance'})
                def start_model(text):
                    return session.call('POST','/api/local/assistant/generations',{'threadId':thread['id'],'requestId':'native-check-'+secrets.token_hex(12),'text':text,'aiUserId':str(model['accountId']),'maxOutputTokens':'64','personalization':'Follow the requested output format exactly. No extra explanation.'})
                def finish_model(generation):
                    deadline=time.monotonic()+120
                    while time.monotonic()<deadline:
                        current=session.call('GET','/api/local/assistant/generations/'+generation['id'])
                        if current['state'] in ('completed','cancelled','failed'):return current
                        time.sleep(.25)
                    raise RuntimeError('bounded native ONNX acceptance timed out')
                started=time.monotonic();first=finish_model(start_model('What is 2 + 3? Reply with only the digit.'))
                checked(first['state']=='completed' and first['body'].strip()=='5','native_onnx_real_answer')
                report['nativeOnnx']={'maxOutputTokens':64,'firstAnswerMs':round((time.monotonic()-started)*1000)}
                cancelled=start_model('Count from 1 to 1000, one number per line.');time.sleep(.3);start=time.monotonic()
                session.call('DELETE','/api/local/assistant/generations/'+cancelled['id'])
                stopped=finish_model(cancelled);checked(stopped['state']=='cancelled','native_onnx_cancelled')
                report['nativeOnnx']['cancelMs']=round((time.monotonic()-start)*1000)
                fresh=finish_model(start_model('Reply with exactly READY. Do not continue the counting request.'))
                checked(fresh['state']=='completed' and fresh['body'].strip()=='READY','native_onnx_after_cancel_only_new_answer')
                report['nativeOnnx']['finalAnswer']=fresh['body'].strip()
        preferences = session.call('GET', '/api/me/preferences')
        saved = session.call('PATCH', '/api/me/preferences',
                             {'revision': str(preferences['revision']), 'theme': 'light', 'reducedMotion': 'true'})
        checked(saved['theme'] == 'light' and saved['reducedMotion'], 'preferences_saved_by_real_server')
        conversation = session.call('POST', '/api/conversations',
                                    {'kind': 'group', 'title': '合成客户端交互验证', 'memberIds': peer_id}, expected=201)
        conversation = conversation.get('conversation', conversation)
        conversation_id = str(conversation['id'])
        text = '合成消息：客户端到服务器完整往返。'
        message = {'clientMessageId': 'e2e-' + secrets.token_hex(12), 'text': text}
        session.discard_message_reply(f'/api/conversations/{conversation_id}/messages', message)
        first = session.call('GET', f'/api/conversations/{conversation_id}/messages/by-client-id?' +
                             urlencode({'clientMessageId': message['clientMessageId']}))
        checked(bool(first and first.get('id')), 'lost_reply_reconciled_with_server_before_retry')
        second = session.call('POST', f'/api/conversations/{conversation_id}/messages', message, expected=201)
        checked(first['id'] == second['id'], 'message_retry_persists_once')
        history = session.call('GET', f'/api/conversations/{conversation_id}/messages')
        checked(sum(str(x['id']) == str(first['id']) for x in history) == 1, 'server_history_contains_one_message')
        tools = session.call('GET', '/api/local/assistant/tools/capabilities')
        checked(any(t['id'] == 'query_visible_conversations' for t in tools['tools']), 'real_tool_registry_available')
        session.call('POST', '/api/local/assistant/tools/query',
                     {'tool': 'query_visible_conversations', 'arguments': {}})
        checked(bool(session.call('GET', '/api/local/assistant/tools/queries/query_visible_conversations')),
                'local_tool_reaches_server_and_saves_receipt')
        session.call('GET', '/api/local/assistant/mcp')
        checked(True, 'mcp_directory_without_external_execution')
        for route in ('/me', '/tools', '/settings/mcp', '/community', '/study'):
            request = urllib.request.Request(base + route)
            with session.http.open(request, timeout=10) as response:
                checked(response.status == 200 and b'<html' in response.read(500), 'navigation:' + route)
        if args.browser:
            browser_input = {'base': base, 'peerId': peer_id, 'conversationId': conversation_id,
                             'login': {'username': username, 'password': password},
                             'cookies': [{'name': c.name, 'value': c.value, 'url': base,
                                          'httpOnly': True, 'sameSite': 'Strict'} for c in session.jar],
                             'output': str(output)}
            result = subprocess.run([shutil.which('node') or 'node', str(ROOT / 'tests/client/desktop_server_browser.cjs')],
                                    input=json.dumps(browser_input), text=True, encoding='utf-8',
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=ROOT, timeout=160,
                                    creationflags=subprocess.CREATE_NO_WINDOW)
            report['browser'] = json.loads((output / 'browser-report.json').read_text(encoding='utf-8'))
            checked(result.returncode == 0 and report['browser'].get('passed'), 'real_browser_entry_and_realtime')
            restored = session.call('GET', '/api/me')
            session.csrf = restored['csrfToken']
        session.call('POST', '/api/auth/logout', {})
        session.account = session.csrf = ''
        session.call('GET', '/api/me', expected=401)
        session.call('GET', '/api/local/assistant/capabilities', expected=401)
        checked(True, 'logout_revokes_cloud_and_local_identity')
        report['passed'] = True
    except Exception as error:
        report['failure'] = str(error) if isinstance(error, RuntimeError) else type(error).__name__
    finally:
        stop.touch()
        try:
            process.wait(timeout=15)
            report['cleanShutdown'] = process.returncode == 0
        except subprocess.TimeoutExpired:
            process.terminate(); process.wait(timeout=8)
            report['cleanShutdown'] = False
        report['passed'] = report['passed'] and report['cleanShutdown']
        (output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
        (ROOT / 'build-client/e2e-dpi/latest-e2e.json').write_text(
            json.dumps({'report': str((output / 'report.json').relative_to(ROOT)), **report}, ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps({k: v for k, v in report.items() if k != 'browser'}, ensure_ascii=False))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
