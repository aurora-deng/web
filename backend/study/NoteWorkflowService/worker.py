"""Bounded stdio adapter to an explicitly configured, digest-checked native worker."""
import hashlib
import json
from pathlib import Path
from queue import Queue, Empty, Full
import re
import subprocess
import threading
import time
from uuid import uuid4

from backend.agent.tool_runtime.runtime import ToolError

PORT_FIELDS = {'type', 'seq', 'method', 'actor', 'run', 'revision', 'draft', 'approval', 'key', 'remainingMs'}
EVENT_FIELDS = {'type', 'workflow', 'run', 'trace', 'node', 'state', 'attempt'}
EVENT_STATES = {'pending', 'queued', 'started', 'success', 'failed', 'timeout', 'retry', 'skipped', 'cancelled'}


def validate_event(packet, actor, trace, mode, approval):
    if (type(packet) is not dict or set(packet) != EVENT_FIELDS or
            any(type(v) is not str or len(v) > 160 for v in packet.values())):
        raise ToolError('invalid')
    phase = {'prepare': 'draft', 'commit': 'save'}.get(mode)
    if (phase is None or packet['type'] != 'event' or packet['trace'] != trace or
            packet['workflow'] != 'study.note.'+phase+'.'+actor or not re.fullmatch('attempt-[a-f0-9]{32}', packet['run']) or
            packet['state'] not in EVENT_STATES or not re.fullmatch('[0-3]', packet['attempt'])):
        raise ToolError('invalid')
    node = packet['node']
    allowed = (not node and packet['attempt'] == '0') or (
        mode == 'prepare' and node == 'stage_draft') or (
        mode == 'commit' and (node == 'save.'+approval or re.fullmatch(r'draft\.[A-Za-z0-9_.:-]{1,64}', node)))
    if not allowed:
        raise ToolError('invalid')


def strict_json(data):
    def pairs(values):
        result = {}
        for key, value in values:
            if key in result:
                raise ValueError('duplicate key')
            result[key] = value
        return result
    return json.loads(data, object_pairs_hook=pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))


class NativeNoteWorker:
    def __init__(self, executable=None, digest=None):
        self.executable = None
        self.digest = digest
        self.instance = uuid4().hex
        self.slots = threading.BoundedSemaphore(4)
        if executable is None and not digest:
            return
        if executable is None or not re.fullmatch('[a-f0-9]{64}', digest or ''):
            raise ValueError('note worker requires an exact SHA-256')
        path = Path(executable)
        if path.is_symlink() or not path.is_file():
            raise ValueError('note worker must be an existing regular executable')
        self.executable = path.resolve(strict=True)
        self.verify()

    @property
    def configured(self):
        return self.executable is not None

    def verify(self):
        if not self.configured:
            raise ToolError('unavailable')
        if self.executable.is_symlink():
            raise ToolError('unavailable')
        try:
            with self.executable.open('rb') as source:
                if hashlib.file_digest(source, 'sha256').hexdigest() != self.digest:
                    raise ToolError('unavailable')
        except OSError:
            raise ToolError('unavailable') from None

    def run(self, journal, actor, run, revision, trace, mode, approval, handler, on_event, deadline=None):
        self.verify()
        if mode not in {'prepare', 'commit', 'reconcile'}:
            raise ToolError('invalid')
        if not self.slots.acquire(blocking=False):
            raise ToolError('unavailable')
        process, thread = None, None
        done = threading.Event()
        queue = Queue(maxsize=8)
        deadline = min(deadline or float('inf'), time.monotonic()+12)
        try:
            process = subprocess.Popen([str(self.executable), '--stdio'], stdin=subprocess.PIPE,
                                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                       cwd=journal.parent, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))

            def put(value):
                while not done.is_set():
                    try:
                        queue.put(value, timeout=.1)
                        return
                    except Full:
                        pass

            def pump():
                try:
                    while not done.is_set():
                        value = process.stdout.readline(8194)
                        if not value:
                            put(None)
                            return
                        if len(value) > 8192 or not value.endswith(b'\n'):
                            put(False)
                            return
                        put(value)
                except (OSError, ValueError):
                    put(False)

            thread = threading.Thread(target=pump, daemon=True)
            thread.start()
            budget = min(10000, int((deadline-time.monotonic()-1)*1000))
            if budget < 100:
                raise ToolError('timeout')
            initial = {'version': '1', 'mode': mode, 'journal': str(journal), 'actor': actor,
                       'run': run, 'revision': revision, 'approval': approval, 'budgetMs': str(budget), 'trace': trace}
            process.stdin.write((json.dumps(initial)+'\n').encode())
            process.stdin.flush()
            size, sequence, event_run = 0, 0, None
            for _ in range(128):
                remaining = deadline-time.monotonic()
                if remaining <= 0:
                    raise ToolError('timeout')
                try:
                    raw = queue.get(timeout=remaining)
                except Empty:
                    raise ToolError('timeout') from None
                if raw is None or raw is False:
                    raise ToolError('unavailable')
                size += len(raw)
                if size > 65536:
                    raise ToolError('invalid')
                packet = strict_json(raw)
                if type(packet) is not dict or any(type(v) is not str for v in packet.values()):
                    raise ToolError('invalid')
                kind = packet.get('type')
                if kind == 'event':
                    validate_event(packet, actor, trace, mode, approval)
                    if event_run is not None and packet['run'] != event_run:
                        raise ToolError('invalid')
                    event_run = packet['run']
                    on_event(packet)
                elif kind == 'port':
                    sequence += 1
                    if (set(packet) != PORT_FIELDS or packet['seq'] != str(sequence) or
                            (packet['actor'], packet['run'], packet['revision']) != (actor, run, revision) or
                            not re.fullmatch('[0-9]{1,5}', packet['remainingMs'])):
                        raise ToolError('invalid')
                    reply = {'seq': packet['seq'], 'status': 'ok', 'actor': actor, 'run': run,
                             'revision': revision, 'draft': '', 'receipt': '', 'approval': packet['approval'], 'decision': ''}
                    try:
                        reply.update(handler(packet, min(deadline, time.monotonic()+int(packet['remainingMs'])/1000)))
                    except Exception:
                        reply['status'] = 'rejected'
                    if time.monotonic() >= deadline:
                        raise ToolError('timeout')
                    process.stdin.write((json.dumps(reply)+'\n').encode())
                    process.stdin.flush()
                elif kind == 'result':
                    if set(packet) != {'type', 'state', 'draft', 'receipt', 'error'} or packet['state'] not in {
                            'awaiting_confirmation', 'succeeded', 'failed', 'cancelled', 'needs_reconciliation'}:
                        raise ToolError('invalid')
                    if any(len(packet[k]) > 80 for k in ('draft', 'receipt', 'error')):
                        raise ToolError('invalid')
                    if packet['error'] and not re.fullmatch('[a-z][a-z0-9_]{0,79}', packet['error']):
                        raise ToolError('invalid')
                    process.wait(timeout=max(.01, min(1, deadline-time.monotonic())))
                    if process.returncode and packet['state'] not in {'failed', 'needs_reconciliation'}:
                        raise ToolError('unavailable')
                    return packet
                else:
                    raise ToolError('invalid')
            raise ToolError('invalid')
        except ToolError:
            raise
        except Exception:
            raise ToolError('unavailable') from None
        finally:
            done.set()
            if process is not None:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=1)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=1)
                if thread is not None:
                    thread.join(timeout=1)
                process.stdin.close()
                process.stdout.close()
            self.slots.release()
