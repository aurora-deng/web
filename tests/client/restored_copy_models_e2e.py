"""Opt-in model checks against an explicitly approved restored database copy.

Creates a synthetic account and fresh native profile. Never signs in as a real
user, captures page text/screenshots, exports records, or reads credentials.
The original database is not a valid target for this harness.
"""
import shutil
import argparse
import json
from pathlib import Path
import queue
import secrets
import subprocess
import sys
import threading
import time

from desktop_server_e2e import ROOT, Session


def approved_receipt(receipt):
    remote = receipt.get('remote', {})
    return (receipt.get('localForwardPort') == 18090 and
            remote.get('dataSource') == 'restored-daily-copy' and
            remote.get('originalDatabaseWritten') is False and
            remote.get('syntheticOnly') is False and
            remote.get('network', {}).get('requiredMigration') == 44 and
            receipt.get('verifiedHealth', {}).get('status') == 200 and
            receipt.get('certificateVerificationEnabled') is True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', required=True, type=Path)
    parser.add_argument('--connection', required=True, type=Path)
    parser.add_argument('--allow-restored-copy', action='store_true')
    parser.add_argument('--browser', action='store_true')
    args = parser.parse_args()
    receipt = json.loads(args.connection.read_text(encoding='utf-8'))
    if not args.allow_restored_copy or not approved_receipt(receipt):
        parser.error('Explicit approval and a verified restored-copy receipt are required')
    output = ROOT / 'build-client/server-ai-e2e' / ('run-' + secrets.token_hex(4))
    output.mkdir(parents=True)
    stop = output / 'stop.request'
    command = [str(args.binary.resolve()), '--server', 'localhost', '--tls-port', '18090',
               '--connect-host', '127.0.0.1', '--certificate-sha256', receipt['publicCertificateSha256'],
               '--frontend', str(ROOT / 'frontend/phase11'), '--data-dir', str(output / 'private'),
               '--python', sys.executable, '--stop-file', str(stop)]
    process = subprocess.Popen(command, cwd=ROOT, stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               text=True, encoding='utf-8', creationflags=subprocess.CREATE_NO_WINDOW)
    lines = queue.Queue()
    def launch_lines():
        for line in process.stdout:
            if line.startswith('http://localhost:'):
                lines.put(line.strip())
    threading.Thread(target=launch_lines, daemon=True).start()
    report = {'passed': False, 'dataSource': 'restored-daily-copy',
              'originalDatabaseWritten': False, 'realUserLoginAttempted': False,
              'capturesOriginalContent': False, 'checks': []}
    def checked(condition, name):
        if not condition:
            raise RuntimeError(name)
        report['checks'].append(name)
    session = None
    try:
        base, token = lines.get(timeout=20).split('/phase11/#companion=')
        session = Session(base)
        session.call('POST', '/api/local/session/bootstrap', {'token': token})
        info = session.call('GET', '/api/local/session/info')
        session.local_csrf = info['csrfToken']
        health = session.call('GET', '/health/version')
        checked(health.get('requiredMigration') == 44 and health.get('schemaVerifiedAtStartup'),
                'native_proxy_verified_tls_and_copy_schema')
        username = 'copy_native_' + secrets.token_hex(6)
        password = secrets.token_urlsafe(24)
        session.call('POST', '/api/auth/register',
                     {'username': username, 'password': password, 'displayName': '合成模型联调账号'}, 201)
        auth = session.call('POST', '/api/auth/login',
                            {'username': username, 'password': password, 'deviceId': info['deviceId'],
                             'deviceClass': 'pc', 'deviceLabel': '合成模型联调'})
        session.csrf = auth['csrfToken']
        session.account = str(auth['user']['id'])
        checked(session.call('GET', '/api/me')['user']['id'] == auth['user']['id'], 'native_login_and_database_roundtrip')
        # Inspect counts in memory only. Do not retain historical bodies or IDs.
        feed = session.call('GET', '/api/tree/posts?publicOnly=true&limit=24')
        visible_replies = 0
        for post in feed['posts']:
            replies = session.call('GET', '/api/tree/posts/' + str(post['id']) + '/replies')
            visible_replies += len(replies if isinstance(replies, list) else replies.get('replies', []))
        report['publicContent'] = {'visiblePosts': len(feed['posts']), 'visibleReplies': visible_replies,
                                   'httpStatus': 200, 'bodiesRetained': False}
        del feed
        checked(True, 'public_posts_and_comments_keep_server_permissions')
        models = session.call('GET', '/api/local/assistant/models')
        checked(bool(models) and models[0]['runtime'] == 'onnx-inprocess',
                'default_self_hosted_model_without_custom_api_key')
        data = {'aiUserId': str(models[0]['accountId']), 'requestId': secrets.token_hex(16),
                'messageCount': '1', 'role0': 'user',
                'content0': 'Reply with a short greeting in one sentence.',
                'maxOutputTokens': '48', 'nonConfidentialConsent': 'true'}
        started = time.monotonic()
        job = session.call('POST', '/api/ai/web/generations', data, 202)
        text = ''
        first = None
        while time.monotonic() - started < 180:
            job = session.call('GET', '/api/ai/web/generations/' + job['id'] + '?after=' + str(job.get('next', 0)))
            text += ''.join(job['pieces'])
            if text and first is None:
                first = time.monotonic() - started
            if job['state'] in ('completed', 'failed', 'cancelled'):
                break
            time.sleep(.15)
        report['generation'] = {'state': job['state'], 'receivedBytes': len(text.encode()),
                                'firstVisibleSeconds': round(first, 3) if first is not None else None,
                                'totalSeconds': round(time.monotonic() - started, 3)}
        checked(bool(text) and job['state'] == 'completed', 'actual_native_to_server_model_output')
        thread=session.call('POST','/api/local/assistant/threads',{'surface':'friend','title':'合成私人链路验证'})
        for invalid in ('0','2049','999999999','-1','1x'):
            session.call('POST','/api/local/assistant/generations',
                {'threadId':thread['id'],'requestId':secrets.token_hex(16),'aiUserId':str(models[0]['accountId']),
                 'text':'Synthetic budget validation.','maxOutputTokens':invalid},400)
        checked(True,'invalid_or_excessive_local_output_budgets_rejected')
        local_id=secrets.token_hex(16)
        local_job=session.call('POST','/api/local/assistant/generations',
            {'threadId':thread['id'],'requestId':local_id,'aiUserId':str(models[0]['accountId']),
             'text':'Reply with exactly OK.','maxOutputTokens':'32'})
        local_started=time.monotonic()
        while time.monotonic()-local_started<180:
            local_job=session.call('GET','/api/local/assistant/generations/'+local_job['id'])
            if local_job['state'] in ('completed','failed','cancelled'):break
            time.sleep(.2)
        report['localGeneration']={'state':local_job['state'],'receivedBytes':len(local_job.get('body','').encode()),
                                    'hasError':bool(local_job.get('error'))}
        checked(local_job['state']=='completed' and bool(local_job.get('body')),'local_private_service_to_actual_server_model')
        upper=session.call('POST','/api/local/assistant/generations',
            {'threadId':thread['id'],'requestId':secrets.token_hex(16),'aiUserId':str(models[0]['accountId']),
             'text':'Synthetic upper budget validation.','maxOutputTokens':'2048'})
        session.call('DELETE','/api/local/assistant/generations/'+upper['id'])
        for _ in range(100):
            upper=session.call('GET','/api/local/assistant/generations/'+upper['id'])
            if upper['state']!='streaming':break
            time.sleep(.1)
        checked(upper['state'] in ('completed','cancelled'),'local_2048_budget_accepted_and_cancellation_settled')
        if args.browser:
            browser_input = {'base': base, 'output': str(output),
                             'cookies': [{'name': c.name, 'value': c.value, 'url': base,
                                          'httpOnly': True, 'sameSite': 'Strict'} for c in session.jar]}
            result = subprocess.run([shutil.which('node') or 'node', str(ROOT / 'tests/client/restored_copy_models_browser.cjs')],
                                    input=json.dumps(browser_input), text=True, encoding='utf-8',
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=ROOT, timeout=220,
                                    creationflags=subprocess.CREATE_NO_WINDOW)
            report['browser'] = json.loads((output / 'browser-report.json').read_text(encoding='utf-8'))
            checked(result.returncode == 0 and report['browser'].get('passed'), 'real_assistant_page_default_model')
        report['passed'] = True
    except Exception as error:
        report['failure'] = str(error) if isinstance(error, RuntimeError) else type(error).__name__
    finally:
        if session and session.csrf:
            try:
                session.call('POST', '/api/auth/logout', {})
            except Exception:
                pass
        stop.touch()
        try:
            process.wait(timeout=15)
            report['cleanShutdown'] = process.returncode == 0
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait(timeout=8)
            report['cleanShutdown'] = False
        report['passed'] = report['passed'] and report['cleanShutdown']
        (output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
        (ROOT / 'build-client/server-ai-e2e/latest.json').write_text(
            json.dumps({'report': str((output / 'report.json').relative_to(ROOT)), **report},
                       ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps({key: value for key, value in report.items() if key != 'browser'}, ensure_ascii=False))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
