"""One native HTTP -> stdio -> Node -> isolated Edge inspection roundtrip."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import time

ROOT = Path(__file__).resolve().parents[2]
PREFIX = '/api/local/assistant/mcp'


def configuration(module):
    module = Path(module)
    expected = ROOT / 'build-client/hosted-inspection-sdk/package/index.js'
    if module.is_symlink() or module.resolve() != expected.resolve() or not module.is_file():
        raise ValueError('Use only the verified task-owned inspection module')
    node = shutil.which('node')
    if not node or not Path(node).is_file() or Path(node).suffix.lower() != '.exe':
        raise ValueError('An existing registered Node executable is required')
    candidates = [Path(os.environ[key]) / 'Microsoft/Edge/Application/msedge.exe'
                  for key in ('ProgramFiles(x86)', 'ProgramFiles') if os.environ.get(key)]
    browser = next((path for path in candidates if path.is_file()), None)
    if browser is None:
        raise ValueError('Existing Edge is unavailable; no browser will be installed')
    return {'node': str(Path(node).resolve()), 'playwright': str(module.resolve()), 'browser': str(browser)}


def run_checks(session, checked, programs):
    server, tool = 'browser-inspection', 'inspect_page'
    session.call('POST', PREFIX + '/discover', {'server': server, 'confirmed': True})
    item = next(row for row in session.call('GET', PREFIX)['servers'] if row['id'] == server)
    checked(item['connected'] and item['tools'][0].get('available', True), 'real_browser_dependencies_discovered')
    preview = {'server': server, 'tool': tool, 'arguments': {'path': '/tools'}}
    session.call('POST', PREFIX + '/preview', preview, expected=400)
    checked(True, 'real_browser_requires_explicit_grant')

    def execute(arguments, expected_state):
        session.call('POST', PREFIX + '/authorize', {'server': server, 'tool': tool, 'confirmed': True, 'mode': 'once'})
        # A preview is an inert review draft, not tool execution or a JSON-schema
        # validator. The confirmed tool must reject overrides before loading SDKs.
        draft = session.call('POST', PREFIX + '/preview', {**preview, 'arguments': arguments})
        confirm = {'id': draft['id'], 'digest': draft['digest']}
        session.call('POST', PREFIX + '/confirm', confirm, expected=202)
        deadline = time.monotonic() + 35
        receipt = {}
        while time.monotonic() < deadline:
            receipt = session.call('GET', PREFIX + '/tasks/' + draft['id'])
            if receipt['state'] not in ('running', 'queued'): break
            time.sleep(.05)
        checked(receipt.get('state') == expected_state, 'real_browser_native_task_' + expected_state)
        return confirm, receipt

    for target in ('http://localhost:18090', 'https://unapproved.invalid'):
        _, denied = execute({'path': '/tools', 'origin': target}, 'failed')
        checked(denied['result'].get('isError') is True, 'real_browser_override_is_rejected_by_tool_before_sdk_load')
    checked(True, 'real_browser_caller_cannot_override_native_origin')
    confirm, receipt = execute({'path': '/tools'}, 'completed')
    value = receipt['result']['structuredContent']
    checked(value.get('path') == '/tools' and value.get('status') == 200 and
            isinstance(value.get('title'), str) and 0 < len(value['title']) <= 160 and
            isinstance(value.get('items'), list) and 0 < len(value['items']) <= 40,
            'real_browser_returns_bounded_current_candidate_structure')
    reply = session.call('POST', PREFIX + '/confirm', confirm)
    checked(reply['state'] == 'completed', 'real_browser_repeat_confirmation_does_not_dispatch_again')
    session.call('POST', PREFIX + '/preview', preview, expected=400)
    checked(True, 'real_browser_once_grant_is_consumed')
    result = subprocess.run([programs['node'], str(ROOT / 'tests/client/browser_inspection_runtime.cjs'),
                             programs['playwright'], programs['browser']],
                            capture_output=True, timeout=75, check=False)
    checked(result.returncode == 0 and len(result.stdout) <= 8192, 'real_browser_owned_network_boundaries_passed')
    boundaries = json.loads(result.stdout)
    checked(boundaries.get('passed') is True and boundaries.get('unapprovedRequests') == 0,
            'real_browser_blocks_other_origins_api_writes_redirects_and_websockets')
    return {'passed': True, 'titleCharacters': len(value['title']), 'accessibleNodes': len(value['items']),
            'path': '/tools', 'status': 200, 'boundaries': boundaries,
            'publicPageUsed': False, 'userProfileUsed': False}
