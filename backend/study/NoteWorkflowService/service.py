"""Selected account material -> excerpt draft -> existing approval -> atomic note receipt.

Scheduling and recovery belong to the C++ StudyNoteWorkflow, not this adapter.
No model/network provider is chosen here. Authentication stays in NativeSession.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import re
import sqlite3
import threading
import time
from uuid import uuid4

from backend.agent.tool_runtime.registry import obj, text, integer, array, ID, KEY
from backend.agent.tool_runtime.runtime import ToolError, encode
from backend.agent.tool_runtime.schema import validate

OPERATION = 'study.note.save'
WORKFLOW_ID = 'study.note.source_excerpt'
MAX_EVENTS = 64
HASH = text(64, pattern='[a-f0-9]{64}')
SOURCE = obj({'materialId': ID, 'page': integer(1, 100000)})
PREPARE = obj({'title': text(120), 'sources': array(SOURCE, 4, 1), 'idempotencyKey': KEY})
REFERENCE = obj({'materialId': ID, 'page': integer(1, 100000), 'title': text(120), 'version': HASH})
SAVE = obj({'runId': ID, 'revision': HASH, 'draftId': ID, 'draftDigest': HASH,
            'title': text(120), 'content': text(8192), 'sources': array(REFERENCE, 4, 1), 'idempotencyKey': KEY})
SAVE_METADATA = obj({k: v for k, v in SAVE['properties'].items() if k != 'content'})


def validate_save(parameters):
    # Notes permit ordinary line breaks, while metadata and all other tools
    # retain the common control-character rejection policy.
    if type(parameters) is not dict or 'content' not in parameters:
        raise ToolError('invalid')
    validate(SAVE_METADATA, {k: v for k, v in parameters.items() if k != 'content'})
    content = parameters['content']
    if (type(content) is not str or not 1 <= len(content.encode('utf-8')) <= 8192 or
            any(ord(c) < 32 and c not in '\n\r\t' for c in content)):
        raise ToolError('invalid')


def digest(value):
    return hashlib.sha256(encode(value)).hexdigest()


class NoteWorkflowService:
    def __init__(self, storage, ledger, worker, actor):
        self.storage, self.ledger, self.worker, self.actor = storage, ledger, worker, actor
        self.running = threading.Lock()
        self.root = storage.data / 'note-workflows'

    @contextmanager
    def locked(self, deadline, write=False):
        if not self.storage.lock.acquire(timeout=max(0, min(1, deadline-time.monotonic()))):
            raise ToolError('timeout')
        db = self.storage.db
        try:
            if time.monotonic() >= deadline:
                raise ToolError('timeout')
            db.set_progress_handler(lambda: int(time.monotonic() >= deadline), 1000)
            if write:
                db.execute('BEGIN IMMEDIATE')
            yield db
            if write:
                if time.monotonic() >= deadline:
                    raise ToolError('timeout')
                db.commit()
                self.storage.changed.notify_all()
        except sqlite3.Error:
            if write:
                db.rollback()
            raise ToolError('timeout' if time.monotonic() >= deadline else 'unavailable') from None
        except Exception:
            if write:
                db.rollback()
            raise
        finally:
            db.set_progress_handler(None, 0)
            self.storage.lock.release()

    @staticmethod
    def exists(db):
        return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_note_runs'").fetchone() is not None

    @staticmethod
    def schema(db):
        db.execute('''CREATE TABLE IF NOT EXISTS agent_note_runs(
            actor TEXT,run TEXT,revision TEXT,request_key TEXT,request_digest TEXT,definition TEXT,
            trace TEXT,state TEXT,draft_id TEXT,draft TEXT,approval_id TEXT,cancelled INTEGER,
            events TEXT,lease TEXT,error TEXT,created REAL,updated REAL,PRIMARY KEY(actor,run),UNIQUE(actor,request_key))''')
        db.execute('''CREATE TABLE IF NOT EXISTS agent_note_receipts(
            actor TEXT,run TEXT,revision TEXT,draft_id TEXT,approval_id TEXT,operation_key TEXT,
            receipt_id TEXT,note_id TEXT,PRIMARY KEY(actor,run),UNIQUE(actor,operation_key))''')

    def row(self, db, run):
        if not self.exists(db):
            raise ToolError('not_found')
        cursor = db.execute('SELECT * FROM agent_note_runs WHERE actor=? AND run=?', (self.actor, run))
        values = cursor.fetchone()
        if values is None:
            raise ToolError('not_found')
        row = dict(zip([x[0] for x in cursor.description], values))
        for field in ('definition', 'draft', 'events'):
            row[field] = json.loads(row[field]) if row[field] else None
        return row

    def live(self, native, deadline):
        if native.actor != self.actor:
            raise ToolError('denied')
        access = native.call('access', {}, deadline)
        if str(access.get('id')) != self.actor:
            raise ToolError('denied')

    @staticmethod
    def source_row(db, identity):
        retired = db.execute("SELECT 1 FROM document d,json_each(d.body,'$.resourceRetirement.recordIds') j WHERE j.value=? LIMIT 1", (identity,)).fetchone()
        if retired:
            raise ToolError('not_found')
        for collection in ('notes', 'resources'):
            value = db.execute("SELECT j.value FROM document d,json_each(d.body,?) j WHERE json_extract(j.value,'$.id')=? LIMIT 1",
                               ('$.'+collection, identity)).fetchone()
            if value:
                if len(value[0]) > 65536:
                    raise ToolError('unavailable')
                record = json.loads(value[0])
                if record.get('deleted') or record.get('locked'):
                    raise ToolError('denied')
                return collection, record
        raise ToolError('not_found')

    def selected(self, db, selectors):
        allowed, private_files = self.source_policy(db)
        result = []
        for selector in selectors:
            collection, record = self.source_row(db, selector['materialId'])
            if selector['materialId'] not in allowed[collection]:
                raise ToolError('denied')
            fingerprint = None
            if collection == 'notes' and selector['page'] == 1:
                body = record.get('content', record.get('text', ''))
            elif collection == 'resources' and record.get('fileId'):
                body, fingerprint = self.cached_page(db, record['fileId'], selector['page'], private_files)
            else:
                raise ToolError('unavailable')
            if type(body) is not str or not body.strip() or len(body.encode('utf-8')) > 65536:
                raise ToolError('unavailable')
            title = ' '.join(str(record.get('title') or '未命名资料').split())[:120]
            reference = {**selector, 'title': title,
                         'version': digest([collection, record, body, fingerprint])}
            excerpt = ''.join(c for c in body.encode('utf-8')[:1024].decode('utf-8', errors='ignore') if ord(c) >= 32 or c in '\n\r\t')
            result.append((reference, excerpt))
        return result

    @staticmethod
    def source_policy(db):
        # Reuse the study companion's existing privacy closure, including
        # indirect Obsidian references and local-only question photographs.
        from activity_classification import ai_safe_state, private_attachment_ids
        state = json.loads(db.execute('SELECT body FROM document WHERE id=1').fetchone()[0])
        safe = ai_safe_state(state)
        allowed = {kind: {r.get('id') for r in safe.get(kind, []) if isinstance(r, dict)}
                   for kind in ('notes', 'resources')}
        return allowed, private_attachment_ids(state)

    def cached_page(self, db, identity, page, private_files):
        from activity_classification import is_obsidian_record, question_photo_id
        from library_sources import resolve_file
        if identity in private_files or question_photo_id(identity):
            raise ToolError('denied')
        try:
            info = self.storage.file_info(identity)
            if not info or is_obsidian_record(info):
                raise ToolError('denied')
            # Do not invoke extraction, OCR, backup restoration or any model.
            path = resolve_file(self.storage.data, identity, allow_restore=False)
            stamp = path.stat()
            if stamp.st_size != info['size']:
                raise ToolError('conflict')
            cache_key = 'pages-v2:'+str(stamp.st_mtime_ns)+':'+str(info['size'])
            found = db.execute('SELECT body FROM attachment_text WHERE id=? AND page=? AND fingerprint=? LIMIT 1', (identity, page, cache_key)).fetchone()
            if not found or len(found[0]) > 65536:
                raise ToolError('unavailable')
            value = json.loads(found[0])
            method, body = value.get('method'), value.get('text', '')
            if method == 'pdf':
                pages = value.get('pageTexts', [])
                chosen = [item for item in pages if isinstance(item, dict) and item.get('page') == page]
                if len(chosen) != 1:
                    raise ToolError('unavailable')
                method, body = chosen[0].get('method'), chosen[0].get('text', '')
            elif page != 1:
                raise ToolError('unavailable')
            if method not in {'text', 'docx', 'pdf-text', 'windows-ocr'} or not isinstance(body, str):
                raise ToolError('unavailable')
            if method == 'windows-ocr':
                body = '[OCR 文字，待人工校对]\n'+body
            fingerprint = db.execute('SELECT sha256 FROM file_fingerprints WHERE id=?', (identity,)).fetchone()
            return body, [cache_key, fingerprint, method]
        except (OSError, ValueError, TypeError, KeyError):
            raise ToolError('unavailable') from None

    def current(self, db, row):
        if row['cancelled']:
            return False
        try:
            current = [r for r, _ in self.selected(db, row['definition']['selectors'])]
            return current == row['definition']['sources']
        except ToolError:
            return False

    def materials(self):
        with self.locked(time.monotonic()+2) as db:
            items = []
            allowed, _ = self.source_policy(db)
            for collection in ('notes', 'resources'):
                records = db.execute("SELECT json_extract(j.value,'$.id'),json_extract(j.value,'$.title') FROM document d,json_each(d.body,?) j LIMIT 40", ('$.'+collection,)).fetchall()
                for identity, title in records:
                    if not isinstance(identity, str) or re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]{0,63}', identity) is None:
                        continue
                    if identity not in allowed[collection]:
                        continue
                    try:
                        self.source_row(db, identity)
                    except ToolError:
                        continue
                    items.append({'materialId': identity, 'title': str(title or '未命名资料')[:120], 'kind': collection})
            return {'items': items[:40]}

    def list(self):
        with self.locked(time.monotonic()+2) as db:
            if not self.exists(db):
                return {'runs': []}
            ids = [r[0] for r in db.execute('SELECT run FROM agent_note_runs WHERE actor=? ORDER BY created DESC LIMIT 20', (self.actor,))]
            return {'runs': [self.summary(self.row(db, run)) for run in ids]}

    def summary(self, row):
        state = row['state']
        if state == 'running' and row['lease'] != self.worker.instance:
            state = 'needs_reconciliation'
        return {'workflowId': WORKFLOW_ID, 'traceId': row['trace'],
                'runId': row['run'], 'revision': row['revision'], 'title': row['definition']['title'],
                'state': state, 'draftId': row['draft_id'], 'approvalId': row['approval_id'],
                'error': row['error'], 'mode': 'source_excerpt', 'cancelled': bool(row['cancelled'])}

    def status(self, run):
        with self.locked(time.monotonic()+2) as db:
            row = self.row(db, run)
            result = self.summary(row)
            result['events'] = row['events'] or []
            result['eventsTruncated'] = bool(result['events'] and result['events'][0].get('sequence', 1) > 1)
            result['draft'] = row['draft'] if self.current(db, row) else None
            receipt = db.execute('SELECT receipt_id,note_id FROM agent_note_receipts WHERE actor=? AND run=?', (self.actor, run)).fetchone()
            result['receipt'] = {'receiptId': receipt[0], 'noteId': receipt[1]} if receipt else None
        if row['approval_id']:
            result['approval'] = self.ledger.get(self.actor, row['approval_id'])['state']
        return result

    def append_event(self, db, row, packet):
        previous = row['events'] or []
        sequence = previous[-1].get('sequence', len(previous))+1 if previous else 1
        packet = {**packet, 'sequence': sequence, 'observedAt': datetime.now(timezone.utc).isoformat(timespec='milliseconds')}
        db.execute('UPDATE agent_note_runs SET events=? WHERE actor=? AND run=?',
                   (encode((previous+[packet])[-MAX_EVENTS:]).decode(), self.actor, row['run']))

    def prepare(self, native, parameters, deadline=None):
        validate(PREPARE, parameters)
        self.worker.verify()
        deadline = min(deadline or float('inf'), time.monotonic()+12)
        self.live(native, deadline)
        with self.locked(deadline, True) as db:
            self.schema(db)
            previous = db.execute('SELECT run,request_digest FROM agent_note_runs WHERE actor=? AND request_key=?', (self.actor, parameters['idempotencyKey'])).fetchone()
            if previous:
                if previous[1] != digest(parameters):
                    raise ToolError('conflict')
                run = previous[0]
            else:
                if db.execute('SELECT COUNT(*) FROM agent_note_runs WHERE actor=?', (self.actor,)).fetchone()[0] >= 256:
                    raise ToolError('unavailable')
                selected = self.selected(db, parameters['sources'])
                definition = {'title': parameters['title'], 'selectors': parameters['sources'],
                              'sources': [r for r, _ in selected], 'mode': 'source_excerpt'}
                run = uuid4().hex
                revision = digest([1, self.actor, definition])
                now = time.time()
                db.execute("INSERT INTO agent_note_runs VALUES(?,?,?,?,?,?,?,'ready','','','',0,'[]','','',?,?)",
                           (self.actor, run, revision, parameters['idempotencyKey'], digest(parameters),
                            encode(definition).decode(), uuid4().hex, now, now))
        return self.run(native, run, 'prepare', deadline=deadline)

    def canonical(self, row):
        if not row['draft']:
            raise ToolError('conflict')
        return {'runId': row['run'], 'revision': row['revision'], 'draftId': row['draft_id'],
                'draftDigest': digest(row['draft']), 'title': row['draft']['title'],
                'content': row['draft']['content'], 'sources': row['draft']['sources'],
                'idempotencyKey': 'note_'+row['run']}

    def request(self, native, run):
        self.worker.verify()
        deadline = time.monotonic()+3
        self.live(native, deadline)
        with self.locked(deadline, True) as db:
            row = self.row(db, run)
            if not self.current(db, row) or row['state'] not in {'awaiting_confirmation', 'needs_reconciliation'}:
                raise ToolError('conflict')
            parameters = self.canonical(row)
            validate_save(parameters)
            request = self.ledger.request(self.actor, OPERATION, parameters, '保存已核对的资料摘录草稿；审批者可查看该草稿及所选引用', 'note_'+run, 600)
            db.execute('UPDATE agent_note_runs SET approval_id=?,updated=? WHERE actor=? AND run=?', (request['id'], time.time(), self.actor, run))
        return self.status(run)

    def approved(self, row, approval):
        if not approval or row['approval_id'] != approval:
            raise ToolError('denied')
        request = self.ledger.get(self.actor, approval)
        if request['operation'] != OPERATION or request['parameters'] != self.canonical(row):
            raise ToolError('conflict')
        return request

    def cancel(self, native, run):
        self.live(native, time.monotonic()+3)
        with self.locked(time.monotonic()+2, True) as db:
            row = self.row(db, run)
            if row['state'] != 'succeeded':
                state = 'needs_reconciliation' if row['state'] in {'running', 'needs_reconciliation'} else 'cancelled'
                db.execute('UPDATE agent_note_runs SET cancelled=1,state=?,updated=? WHERE actor=? AND run=?', (state, time.time(), self.actor, run))
        return self.status(run)

    def execute(self, native, parameters, approval, deadline=None):
        validate_save(parameters)
        with self.locked(time.monotonic()+2) as db:
            row = self.row(db, parameters['runId'])
            if self.canonical(row) != parameters or self.approved(row, approval)['state'] != 'executing':
                raise ToolError('denied')
        result = self.run(native, parameters['runId'], 'commit', approval, deadline=deadline)
        return {'ok': result['state'] == 'succeeded', 'value': result,
                **({} if result['state'] == 'succeeded' else {'error': {'code': 'unavailable' if result['state'] == 'needs_reconciliation' else 'conflict'}})}

    def reconcile(self, native, run, deadline=None):
        with self.locked(time.monotonic()+2) as db:
            row = self.row(db, run)
            approval = row['approval_id']
            request = self.approved(row, approval)
        if request['state'] not in {'uncertain', 'succeeded'}:
            raise ToolError('conflict')
        result = self.run(native, run, 'reconcile', approval, deadline=deadline)
        if result['state'] == 'succeeded':
            self.ledger.reconcile_note(self.actor, approval, lambda p: {'ok': True, 'value': result} if p == request['parameters'] else {'ok': False})
        return self.status(run)

    def run(self, native, run, mode, approval='', deadline=None):
        if not self.running.acquire(blocking=False):
            raise ToolError('unavailable')
        try:
            deadline = min(deadline or float('inf'), time.monotonic()+12)
            self.worker.verify()
            self.live(native, deadline)
            execution = uuid4().hex
            began = time.monotonic()
            def observed(packet):
                return {**packet, 'executionId': execution, 'phase': mode, 'logicalRunId': run,
                        'phaseRunId': run+('.draft' if mode == 'prepare' else '.save'),
                        'elapsedMs': max(0, int((time.monotonic()-began)*1000))}
            with self.locked(min(deadline,time.monotonic()+2), True) as db:
                row = self.row(db, run)
                if mode == 'prepare' and row['draft_id'] and (row['approval_id'] or row['state'] in {'awaiting_confirmation','succeeded'}):
                    return self.status(run)
                if row['cancelled'] and mode != 'reconcile':
                    raise ToolError('denied')
                if self.root.is_symlink():
                    raise ToolError('denied')
                self.root.mkdir(exist_ok=True)
                journal = self.root / 'journal.sqlite'
                if journal.is_symlink():
                    raise ToolError('denied')
                db.execute("UPDATE agent_note_runs SET state='running',lease=?,error='',updated=? WHERE actor=? AND run=?",
                           (self.worker.instance, time.time(), self.actor, run))
                self.append_event(db, row, observed({'type': 'execution', 'workflow': WORKFLOW_ID, 'run': run,
                    'trace': row['trace'], 'node': '', 'state': 'running', 'attempt': '0'}))

            def event(packet):
                with self.locked(time.monotonic()+1, True) as db:
                    current = self.row(db, run)
                    self.append_event(db, current, observed(packet))

            def port(packet, deadline):
                self.live(native, deadline)
                with self.locked(deadline, True) as db:
                    current = self.row(db, run)
                    method = packet['method']
                    if current['revision'] != packet['revision'] or current['run'] != packet['run']:
                        raise ToolError('conflict')
                    if method == 'selection':
                        return {'decision': 'current' if self.current(db, current) else 'changed'}
                    if method == 'stage':
                        if not self.current(db, current):
                            raise ToolError('conflict')
                        if not current['draft']:
                            selected = self.selected(db, current['definition']['selectors'])
                            body = '\n\n'.join('资料：'+r['title']+'（第'+str(r['page'])+'页）\n'+excerpt for r, excerpt in selected)
                            draft = {'title': current['definition']['title'], 'content': body,
                                     'sources': [r for r, _ in selected], 'mode': 'source_excerpt'}
                            if len(encode(draft)) > 12288 or len(body.encode('utf-8')) > 8192:
                                raise ToolError('invalid')
                            current['draft_id'] = uuid4().hex
                            db.execute('UPDATE agent_note_runs SET draft_id=?,draft=? WHERE actor=? AND run=?',
                                       (current['draft_id'], encode(draft).decode(), self.actor, run))
                        return {'draft': current['draft_id']}
                    if method == 'draft':
                        return {'draft': current['draft_id']} if current['draft_id'] else {'status': 'missing'}
                    if packet['draft'] != current['draft_id']:
                        raise ToolError('conflict')
                    request = self.approved(current, packet['approval'])
                    if method == 'approval':
                        decision = 'approved' if request['state'] in {'approved', 'executing', 'succeeded'} else request['state']
                        return {'decision': decision}
                    if method not in {'save', 'receipt'}:
                        raise ToolError('invalid')
                    saved = db.execute('SELECT receipt_id,note_id,revision,draft_id,approval_id FROM agent_note_receipts WHERE actor=? AND run=?', (self.actor, run)).fetchone()
                    if saved:
                        if (saved[2], saved[3], saved[4]) != (current['revision'], current['draft_id'], packet['approval']):
                            raise ToolError('conflict')
                        try: self.source_row(db,saved[1])
                        except ToolError: return {'status': 'missing'}
                        return {'receipt': saved[0], 'draft': saved[3]}
                    if method == 'receipt':
                        return {'status': 'missing'}
                    if request['state'] != 'executing' or not self.current(db, current) or packet['key'] != run+'.save:save.'+packet['approval']:
                        raise ToolError('denied')
                    note, receipt = 'note-'+uuid4().hex, uuid4().hex
                    record = {'title': current['draft']['title'], 'content': current['draft']['content'],
                              'source': 'agent-workflow-excerpt', 'sourceReferences': current['draft']['sources'],
                              'workflowRunId': run, 'createdAt': datetime.now(timezone.utc).isoformat()}
                    self.storage.apply([{'opId': uuid4().hex, 'kind': 'upsert', 'collection': 'notes', 'id': note, 'fields': record}], commit=False)
                    stored=self.source_row(db,note)[1]
                    if any(stored.get(k)!=v for k,v in record.items()):
                        raise ToolError('conflict')
                    db.execute('INSERT INTO agent_note_receipts VALUES(?,?,?,?,?,?,?,?)',
                               (self.actor, run, current['revision'], current['draft_id'], packet['approval'], packet['key'], receipt, note))
                    return {'receipt': receipt, 'draft': current['draft_id']}

            try:
                result = self.worker.run(journal, self.actor, run, row['revision'], row['trace'], mode, approval, port, event, deadline)
            except ToolError as error:
                result = {'state': 'needs_reconciliation' if mode != 'prepare' else 'failed',
                          'error': error.code if error.code in {'invalid','timeout','unavailable','denied'} else 'unavailable'}
            with self.locked(time.monotonic()+2, True) as db:
                current = self.row(db, run)
                state = result['state']
                if current['cancelled'] and mode == 'prepare':
                    state = 'cancelled'
                db.execute('UPDATE agent_note_runs SET state=?,error=?,updated=? WHERE actor=? AND run=?',
                           (state, result.get('error', ''), time.time(), self.actor, run))
                self.append_event(db, current, observed({'type': 'execution', 'workflow': WORKFLOW_ID, 'run': run,
                    'trace': row['trace'], 'node': '', 'state': state, 'attempt': '0', 'errorCode': result.get('error', '')}))
            return self.status(run)
        finally:
            self.running.release()


def for_account(services, ledger, worker, actor):
    if worker is None:
        raise ToolError('unavailable')
    with services.storage.lock:
        service = getattr(services, '_note_workflow', None)
        if service is None:
            service = NoteWorkflowService(services.storage, ledger, worker, actor)
            services._note_workflow = service
        if service.actor != actor:
            raise ToolError('denied')
        return service
