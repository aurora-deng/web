"""Owned, synthetic MCP fault peer and native HTTP lifecycle assertions.

No external server, existing profile or document is used. Only the native client's
bounded child-process runner starts this peer; the test never kills an arbitrary PID.
"""
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
PREFIX = '/api/local/assistant/mcp'
CASES = frozenset(('cancel-read', 'queue-holder', 'queued-read', 'cancel-write',
                   'revoke-read', 'timeout-read', 'switch-read', 'stop-write', 'probe'))
TOOLS = ('slow_read', 'slow_write')


def definitions():
    return [{'name': name, 'inputSchema': {'type': 'object', 'properties': {
        'case': {'type': 'string', 'enum': sorted(CASES)}}, 'required': ['case'],
        'additionalProperties': False}} for name in TOOLS]


def fixture_call(directory, name, arguments):
    if (name not in TOOLS or not isinstance(arguments, dict) or set(arguments) != {'case'}
            or not isinstance(arguments['case'], str) or arguments['case'] not in CASES):
        return {'isError': True, 'content': [{'type': 'text', 'text': 'Synthetic input rejected'}]}
    case = arguments['case']
    with (directory / (case + '.calls')).open('a', encoding='ascii') as marker:
        marker.write('1\n')
    if case != 'probe':
        time.sleep(120)  # Native read deadline is 30 s; cancellation must kill the job tree.
    return {'content': [{'type': 'text', 'text': 'Synthetic result'}]}


def serve(directory):
    directory = Path(directory)
    if (directory.is_symlink() or getattr(directory, 'is_junction', lambda: False)()
            or not directory.resolve().is_relative_to((ROOT / 'build-client/mcp-desktop').resolve())
            or not directory.is_dir()):
        raise ValueError('Only the owned synthetic fixture directory is allowed')
    directory = directory.resolve()
    (directory / ('process-' + str(os.getpid()) + '.pid')).write_text(str(os.getpid()), encoding='ascii')
    for line in sys.stdin:
        if len(line) > 65536:
            raise ValueError('Synthetic protocol input exceeds its bound')
        message = json.loads(line)
        if 'id' not in message:
            continue
        method = message.get('method')
        if method == 'initialize':
            value = {'protocolVersion': message['params']['protocolVersion'], 'capabilities': {'tools': {}}}
        elif method == 'tools/list':
            value = {'tools': definitions()}
        elif method == 'tools/call':
            value = fixture_call(directory, message.get('params', {}).get('name'),
                                 message.get('params', {}).get('arguments'))
        else:
            value = {'isError': True, 'content': [{'type': 'text', 'text': 'Synthetic method rejected'}]}
        print(json.dumps({'jsonrpc': '2.0', 'id': message['id'], 'result': value}), flush=True)


def registry(directory):
    markers = directory / 'lifecycle-markers'
    markers.mkdir()
    path = directory / 'lifecycle-registry.json'
    path.write_text(json.dumps({'servers': [{'id': 'owned-lifecycle', 'label': 'Synthetic lifecycle peer',
        'transport': 'stdio', 'program': sys.executable,
        'args': ['-I', '-B', str(Path(__file__).resolve()), '--serve', str(markers)],
        'tools': [{'name': 'slow_read', 'effect': 'read'}, {'name': 'slow_write', 'effect': 'write'}]}]}),
        encoding='utf-8')
    return path, markers


def wait_for(predicate, seconds, failure):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = predicate()
        if result:
            return result
        time.sleep(.05)
    raise RuntimeError(failure)


def process_alive(pid):
    """Query only an owned fixture PID; do not enumerate or terminate processes."""
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    handle = kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE only.
    if not handle:
        if ctypes.get_last_error() == 87:  # ERROR_INVALID_PARAMETER: PID no longer exists.
            return False
        raise RuntimeError('Owned fixture process status is unavailable')
    try:
        status = kernel.WaitForSingleObject(handle, 0)
        if status not in (0, 258):
            raise RuntimeError('Owned fixture process status is invalid')
        return status == 258
    finally:
        kernel.CloseHandle(handle)


def all_stopped(markers):
    pids = [int(path.read_text(encoding='ascii')) for path in markers.glob('process-*.pid')]
    return bool(pids) and not any(process_alive(pid) for pid in pids)


def run_checks(session, checked, markers, login):
    def discover():
        session.call('POST', PREFIX + '/discover', {'server': 'owned-lifecycle', 'confirmed': True})

    def grant(tool, mode='once'):
        session.call('POST', PREFIX + '/authorize',
                     {'server': 'owned-lifecycle', 'tool': tool, 'confirmed': True, 'mode': mode})

    def preview(tool, case):
        return {'server': 'owned-lifecycle', 'tool': tool, 'arguments': {'case': case}}

    def launch(tool, case, authorize=True):
        if authorize:
            grant(tool)
        draft = session.call('POST', PREFIX + '/preview', preview(tool, case))
        confirmation = {'id': draft['id'], 'digest': draft['digest']}
        session.call('POST', PREFIX + '/confirm', confirmation, expected=202)
        return draft['id'], confirmation

    def started(case):
        wait_for(lambda: (markers / (case + '.calls')).exists(), 10, 'synthetic_tool_never_started')

    def terminal(task, state, seconds=10):
        def result():
            value = session.call('GET', PREFIX + '/tasks/' + task)
            return value if value['state'] not in ('running', 'queued') else None
        value = wait_for(result, seconds, 'native_lifecycle_receipt_did_not_settle')
        checked(value['state'] == state, 'lifecycle_' + state + '_receipt')
        checked('result' not in value, 'interrupted_tool_has_no_success_result')
        return value

    def cancel(task):
        session.call('DELETE', PREFIX + '/tasks/' + task, expected=202)

    def once(case, confirmation, state):
        reply = session.call('POST', PREFIX + '/confirm', confirmation)
        checked(reply['state'] == state, case + '_duplicate_confirm_preserves_terminal_state')
        checked((markers / (case + '.calls')).read_text(encoding='ascii') == '1\n',
                case + '_was_dispatched_once')

    discover()
    for tool, mode in (('slow_read', 'always'), ('slow_write', 'session')):
        session.call('POST', PREFIX + '/authorize',
                     {'server': 'owned-lifecycle', 'tool': tool, 'confirmed': True, 'mode': mode}, expected=400)
        checked(True, 'lifecycle_' + tool + '_excess_grant_rejected')

    task, confirmation = launch('slow_read', 'cancel-read')
    started('cancel-read')
    cancel(task)
    terminal(task, 'cancelled')
    once('cancel-read', confirmation, 'cancelled')

    grant('slow_read', 'session')
    holder, _ = launch('slow_read', 'queue-holder', authorize=False)
    started('queue-holder')
    queued, _ = launch('slow_read', 'queued-read', authorize=False)
    cancel(queued)
    terminal(queued, 'cancelled')
    checked(not (markers / 'queued-read.calls').exists(), 'queued_cancellation_never_dispatches_tool')
    cancel(holder)
    terminal(holder, 'cancelled')

    task, confirmation = launch('slow_write', 'cancel-write')
    started('cancel-write')
    cancel(task)
    terminal(task, 'uncertain')
    once('cancel-write', confirmation, 'uncertain')
    session.call('POST', PREFIX + '/preview', preview('slow_write', 'cancel-write'), expected=400)
    checked(True, 'interrupted_write_does_not_restore_once_grant')

    task, _ = launch('slow_read', 'revoke-read')
    started('revoke-read')
    session.call('POST', PREFIX + '/revoke', {'server': 'owned-lifecycle', 'tool': 'slow_read'})
    terminal(task, 'cancelled')
    session.call('POST', PREFIX + '/preview', preview('slow_read', 'revoke-read'), expected=400)
    checked(True, 'revocation_stops_running_read_and_new_previews')

    begin = time.monotonic()
    task, confirmation = launch('slow_read', 'timeout-read')
    started('timeout-read')
    terminal(task, 'failed', seconds=40)
    elapsed = time.monotonic() - begin
    checked(25 <= elapsed <= 40, 'real_read_deadline_is_bounded_to_30_seconds')
    once('timeout-read', confirmation, 'failed')

    task, _ = launch('slow_read', 'switch-read')
    started('switch-read')
    login(session, False)
    session.call('GET', PREFIX + '/tasks/' + task, expected=404)
    login(session)
    terminal(task, 'cancelled')
    checked(True, 'account_switch_stops_old_epoch_read')

    discover()
    task, confirmation = launch('slow_write', 'stop-write')
    started('stop-write')
    session.call('POST', PREFIX + '/stop-all', {'confirmed': True})
    terminal(task, 'uncertain')
    once('stop-write', confirmation, 'uncertain')
    catalog = next(item for item in session.call('GET', PREFIX)['servers'] if item['id'] == 'owned-lifecycle')
    checked(not catalog['connected'], 'stop_all_clears_discovery_and_grants')
    wait_for(lambda: all_stopped(markers), 5, 'owned_fixture_process_remained_alive')
    checked(True, 'cancel_timeout_and_revoke_release_all_owned_stdio_children')
    return {'readTimeoutMs': round(elapsed * 1000), 'allFixtureProcessesStopped': True,
            'uncertainTask': task, 'uncertainConfirmation': confirmation}


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] != '--serve':
        raise SystemExit('Only the owned synthetic native test may start this fixture')
    serve(sys.argv[2])
