"""Real native worker + real account Storage/ControlStore; synthetic authority and data."""
import copy
import hashlib
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT/'client/yantu/runtime'))
from backend.agent.tool_runtime.control import ControlStore
from backend.agent.tool_runtime.runtime import ToolError
from backend.study.NoteWorkflowService.service import NoteWorkflowService, for_account, validate_save
from backend.study.NoteWorkflowService.worker import NativeNoteWorker, validate_event

spec = importlib.util.spec_from_file_location('note_workflow_test_storage', ROOT/'client/yantu/runtime/server.py')
storage_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage_module)

WORKER = None
if '--worker' in sys.argv:
    position = sys.argv.index('--worker')
    WORKER = Path(sys.argv[position+1]).resolve(strict=True)
    del sys.argv[position:position+2]


class Native:
    actor = '7'
    allowed = True
    def call(self, operation, parameters, deadline):
        if not self.allowed or operation != 'access':
            raise ToolError('denied')
        return {'id': self.actor}


@unittest.skipUnless(WORKER, 'requires the explicitly supplied existing native worker')
class NoteProtocolContracts(unittest.TestCase):
    def setUp(self):
        self.worker = NativeNoteWorker(WORKER, hashlib.sha256(WORKER.read_bytes()).hexdigest())
        self.packet = {'type':'event','workflow':'study.note.draft.7','run':'attempt-'+'a'*32,
                       'trace':'b'*32,'node':'stage_draft','state':'started','attempt':'1'}

    def call(self, packets, on_event, handler):
        process=Mock(stdin=io.BytesIO(),stdout=io.BytesIO(b''.join((json.dumps(p)+'\n').encode() for p in packets)),returncode=0)
        process.poll.return_value=0
        with patch('backend.study.NoteWorkflowService.worker.subprocess.Popen',return_value=process):
            return self.worker.run(ROOT/'build-function3/unused-synthetic-journal','7','logical-run','c'*64,'b'*32,
                                   'prepare','',handler,on_event)

    def test_foreign_actor_trace_phase_node_state_or_attempt_never_reaches_observer(self):
        for field,value in [('workflow','study.note.draft.8'),('trace','0'*32),('run','wrong-logical-run'),
                            ('node','save.foreign'),('state','invented'),('attempt','-1'),('attempt','00'),('attempt','4')]:
            with self.subTest(field=field,value=value):
                observer,handler=Mock(),Mock()
                with self.assertRaises(ToolError) as error:self.call([{**self.packet,field:value}],observer,handler)
                self.assertEqual(error.exception.code,'invalid');observer.assert_not_called();handler.assert_not_called()

    def test_native_attempt_cannot_change_mid_process(self):
        observer,handler=Mock(),Mock()
        with self.assertRaises(ToolError):self.call([self.packet,{**self.packet,'run':'attempt-'+'d'*32}],observer,handler)
        self.assertEqual(observer.call_count,1);handler.assert_not_called()

    def test_aggregate_and_dependency_events_allow_canonical_zero_attempt(self):
        validate_event({**self.packet,'node':'','attempt':'0'},'7','b'*32,'prepare','')
        validate_event({'type':'event','workflow':'study.note.save.7','run':'attempt-'+'a'*32,'trace':'b'*32,
                        'node':'save.approval','attempt':'0','state':'pending'},'7','b'*32,'commit','approval')
        with self.assertRaises(ToolError):validate_event({**self.packet,'node':'','attempt':'1'},'7','b'*32,'prepare','')

    def test_reconciliation_cannot_invent_a_new_native_dag_execution(self):
        with self.assertRaises(ToolError):validate_event(self.packet,'7','b'*32,'reconcile','approval')

    def test_result_error_is_a_code_and_cannot_carry_document_or_log_text(self):
        with self.assertRaises(ToolError) as error:self.call([
            {'type':'result','state':'failed','draft':'','receipt':'','error':'synthetic private text'}],Mock(),Mock())
        self.assertEqual(error.exception.code,'invalid')


@unittest.skipUnless(WORKER, 'requires the explicitly supplied existing native worker')
class NoteWorkflowContracts(unittest.TestCase):
    def setUp(self):
        self.root = ROOT/'build-function3/note-adapter-contracts'/uuid4().hex
        self.root.mkdir(parents=True)
        self.storage = storage_module.Storage(self.root/'账号资料')
        self.addCleanup(self.storage.db.close)
        state = {'notes': [{'id': 'source-1', 'title': '原始资料', 'content': 'fixture source\n下一行', 'subjectId': 'math'}]}
        self.storage.db.execute('UPDATE document SET body=? WHERE id=1', (json.dumps(state),))
        self.storage.db.commit()
        self.ledger = ControlStore(self.root/'control.sqlite')
        self.worker = NativeNoteWorker(WORKER, hashlib.sha256(WORKER.read_bytes()).hexdigest())
        self.service = NoteWorkflowService(self.storage, self.ledger, self.worker, '7')
        self.native = Native()
        self.parameters = {'title': '资料摘录', 'sources': [{'materialId': 'source-1', 'page': 1}], 'idempotencyKey': 'same-prepare'}

    def prepare(self):
        value = self.service.prepare(self.native, self.parameters)
        self.assertEqual(value['state'], 'awaiting_confirmation', value.get('error'))
        return value

    def approve(self):
        row = self.prepare()
        status = self.service.request(self.native, row['runId'])
        request = status['approvalId']
        self.ledger.decide('9', request, 'approve', approver=True)
        return row['runId'], request

    def execute(self, request):
        return self.ledger.execute('7', request, lambda op, p: self.service.execute(self.native, p, request))

    def counts(self):
        state = self.storage.snapshot()['state']
        notes = [x for x in state['notes'] if x.get('source') == 'agent-workflow-excerpt']
        receipts = self.storage.db.execute('SELECT COUNT(*) FROM agent_note_receipts').fetchone()[0]
        return len(notes), receipts

    def assert_code(self, code, call):
        with self.assertRaises(ToolError) as caught:
            call()
        self.assertEqual(caught.exception.code, code)

    def resource(self, value):
        path = self.storage.data/'files'/'cached-file'
        path.write_bytes(b'isolated fixture file')
        stamp = path.stat()
        db = self.storage.db
        db.execute('INSERT INTO files VALUES(?,?,?,?)', ('cached-file','fixture.pdf','application/pdf',stamp.st_size))
        db.execute('CREATE TABLE IF NOT EXISTS attachment_text(id TEXT,page INTEGER,fingerprint TEXT,body TEXT,PRIMARY KEY(id,page))')
        db.execute('INSERT INTO attachment_text VALUES(?,?,?,?)', ('cached-file',1,'pages-v2:'+str(stamp.st_mtime_ns)+':'+str(stamp.st_size),json.dumps(value)))
        db.commit()
        self.storage.apply([{'opId':uuid4().hex,'kind':'upsert','collection':'resources','id':'resource-1','fields':{'title':'Cached PDF','fileId':'cached-file'}}])
        self.parameters['sources'] = [{'materialId':'resource-1','page':1}]
        return path

    def test_cached_pdf_reads_only_the_selected_page_without_extraction_or_restore(self):
        path = self.resource({'method':'pdf','text':'chosen page plus unselected page','pageTexts':[
            {'page':1,'method':'pdf-text','text':'chosen page'}, {'page':2,'method':'pdf-text','text':'unselected private marker'}]})
        from library_sources import resolve_file
        with patch('library_sources.resolve_file', wraps=resolve_file) as resolve:
            row = self.prepare()
            self.assertIn('chosen page', row['draft']['content'])
            self.assertNotIn('unselected private marker', row['draft']['content'])
            self.assertTrue(all(call.kwargs == {'allow_restore':False} for call in resolve.call_args_list))
        stamp = path.stat()
        os.utime(path, ns=(stamp.st_atime_ns,stamp.st_mtime_ns+1000000000))
        self.assert_code('conflict', lambda:self.service.request(self.native,row['runId']))
        self.assertIsNone(self.service.status(row['runId'])['draft'])

    def test_cached_ocr_is_labelled_and_missing_page_never_guesses(self):
        self.resource({'method':'pdf','pageTexts':[{'page':1,'method':'windows-ocr','text':'待核对文字'}]})
        row = self.prepare()
        self.assertIn('OCR 文字，待人工校对',row['draft']['content'])
        self.parameters.update(idempotencyKey='missing-page',sources=[{'materialId':'resource-1','page':2}])
        self.assert_code('unavailable',lambda:self.service.prepare(self.native,self.parameters))

    def test_private_source_and_derived_attachment_are_excluded(self):
        self.resource({'method':'text','text':'must not be read'})
        self.storage.apply([
            {'opId':uuid4().hex,'kind':'upsert','collection':'notes','id':'source-1','fields':{'source':'obsidian','files':[{'id':'cached-file'}]}},
            {'opId':uuid4().hex,'kind':'upsert','collection':'notes','id':'derived','fields':{'title':'Derived','content':'private derived','sourceId':'source-1'}}])
        self.assertNotIn('source-1',{x['materialId'] for x in self.service.materials()['items']})
        self.assertNotIn('derived',{x['materialId'] for x in self.service.materials()['items']})
        self.assert_code('denied',lambda:self.service.prepare(self.native,self.parameters))
        self.parameters.update(sources=[{'materialId':'derived','page':1}])
        self.assert_code('denied',lambda:self.service.prepare(self.native,self.parameters))

    def test_prepare_approval_atomic_save_replay_and_reopen(self):
        run, request = self.approve()
        first = self.execute(request)
        self.assertEqual(first['state'], 'succeeded')
        self.assertEqual(self.counts(), (1, 1))
        self.assertEqual(self.execute(request)['result'], first['result'])
        reopened = NoteWorkflowService(self.storage, self.ledger, self.worker, '7')
        self.assertEqual(reopened.status(run)['state'], 'succeeded')
        self.assertEqual(reopened.prepare(self.native, self.parameters)['state'], 'succeeded')
        self.assertEqual(self.counts(), (1, 1))
        note = next(x for x in self.storage.snapshot()['state']['notes'] if x.get('source') == 'agent-workflow-excerpt')
        self.assertEqual(note['sourceReferences'][0]['materialId'], 'source-1')
        self.assertEqual(note['workflowRunId'], run)

    def test_trace_preserves_both_process_phases_after_save_replay_and_reopen(self):
        run,request=self.approve();prepared=self.service.status(run)
        self.execute(request);saved=self.service.status(run)
        self.assertEqual(saved['traceId'],prepared['traceId']);self.assertEqual(saved['workflowId'],'study.note.source_excerpt')
        self.assertEqual(saved['events'][:len(prepared['events'])],prepared['events'])
        self.assertEqual({e['phase'] for e in saved['events']},{'prepare','commit'})
        self.assertEqual(len({e['executionId'] for e in saved['events']}),2)
        self.assertTrue(all(e['logicalRunId']==run and e['trace']==saved['traceId'] for e in saved['events']))
        self.assertEqual([e['sequence'] for e in saved['events']],list(range(1,len(saved['events'])+1)))
        self.assertNotIn('fixture source',json.dumps(saved['events']))
        self.execute(request)
        reopened=NoteWorkflowService(self.storage,self.ledger,self.worker,'7').status(run)
        self.assertEqual(reopened['events'],saved['events']);self.assertEqual(self.counts(),(1,1))

    def test_failed_process_and_recovery_keep_distinct_attempts_and_original_error(self):
        with patch.object(self.worker,'run',side_effect=ToolError('timeout')):
            first=self.service.prepare(self.native,self.parameters)
        self.assertEqual(first['error'],'timeout');self.assertEqual(first['events'][-1]['state'],'failed')
        resumed=self.service.run(self.native,first['runId'],'prepare')
        self.assertEqual(resumed['state'],'awaiting_confirmation');self.assertEqual(first['traceId'],resumed['traceId'])
        self.assertEqual(resumed['events'][:len(first['events'])],first['events'])
        self.assertEqual(resumed['events'][1]['errorCode'],'timeout')
        self.assertEqual(len({e['executionId'] for e in resumed['events']}),2)
        self.assertTrue(all(type(e['elapsedMs']) is int and e['elapsedMs']>=0 for e in resumed['events']))

    def test_trace_retention_is_bounded_and_reports_truncation(self):
        def noisy(journal,actor,run,revision,trace,mode,approval,handler,on_event,deadline):
            draft=handler({'method':'stage','revision':revision,'run':run},deadline)['draft']
            for _ in range(70):on_event({'type':'event','workflow':'study.note.draft.7','run':'attempt-'+'a'*32,
                'trace':trace,'node':'stage_draft','state':'started','attempt':'1'})
            return {'state':'awaiting_confirmation','draft':draft,'receipt':'','error':''}
        with patch.object(self.worker,'run',side_effect=noisy):row=self.prepare()
        self.assertEqual(len(row['events']),64);self.assertTrue(row['eventsTruncated'])
        self.assertEqual(row['events'][-1]['sequence'],72)
        self.assertEqual(row['events'][0]['sequence'],9)

    def test_self_approval_and_unapproved_direct_execution_are_denied(self):
        row = self.prepare()
        request = self.service.request(self.native, row['runId'])['approvalId']
        self.assert_code('denied', lambda: self.ledger.decide('7', request, 'approve', approver=True))
        self.assert_code('denied', lambda: self.execute(request))
        self.assertEqual(self.counts(), (0, 0))

    def test_source_change_after_approval_never_saves_a_stale_draft(self):
        run, request = self.approve()
        self.storage.apply([{'opId': uuid4().hex, 'kind': 'upsert', 'collection': 'notes', 'id': 'source-1', 'fields': {'content': 'changed content'}}])
        result = self.execute(request)
        self.assertNotEqual(result['state'], 'succeeded')
        self.assertEqual(self.counts(), (0, 0))
        self.assertIsNone(self.service.status(run)['draft'])

    def test_content_outside_the_excerpt_also_changes_the_source_version(self):
        self.storage.apply([{'opId': uuid4().hex, 'kind': 'upsert', 'collection': 'notes', 'id': 'source-1', 'fields': {'content': 'a'*4000+'tail'}}])
        row = self.prepare()
        self.storage.apply([{'opId': uuid4().hex, 'kind': 'upsert', 'collection': 'notes', 'id': 'source-1', 'fields': {'content': 'a'*4000+'other'}}])
        self.assert_code('conflict', lambda: self.service.request(self.native, row['runId']))

    def test_revoked_permission_never_saves(self):
        row = self.prepare()
        request = self.service.request(self.native, row['runId'])['approvalId']
        self.ledger.decide('7', request, 'revoke')
        self.assert_code('denied', lambda: self.execute(request))
        self.assertEqual(self.counts(), (0, 0))

    def test_rejected_permission_never_saves(self):
        row = self.prepare()
        request = self.service.request(self.native, row['runId'])['approvalId']
        self.ledger.decide('9', request, 'reject', approver=True)
        self.assert_code('denied', lambda: self.execute(request))
        self.assertEqual(self.counts(), (0, 0))

    def test_expired_approval_never_saves(self):
        run, request = self.approve()
        with patch('backend.agent.tool_runtime.control.time.time', return_value=time.time()+601):
            self.assertEqual(self.service.status(run)['approval'], 'expired')
            self.assert_code('denied', lambda: self.execute(request))
        self.assertEqual(self.counts(), (0, 0))

    def test_revoked_account_access_never_saves(self):
        run, request = self.approve()
        self.native.allowed = False
        self.assertEqual(self.execute(request)['state'], 'uncertain')
        self.assertEqual(self.counts(), (0, 0))

    def test_preparation_interruption_resumes_the_same_run(self):
        with patch.object(self.worker, 'run', side_effect=ToolError('timeout')):
            stopped = self.service.prepare(self.native, self.parameters)
        self.assertEqual(stopped['state'], 'failed')
        resumed = self.service.run(self.native, stopped['runId'], 'prepare')
        self.assertEqual(resumed['state'], 'awaiting_confirmation')
        self.assertEqual(resumed['runId'], stopped['runId'])
        self.assertEqual(len(self.service.list()['runs']), 1)
        self.assertEqual(self.counts(), (0, 0))

    def test_worker_digest_mismatch_and_admission_capacity_fail_closed(self):
        with patch.object(self.worker, 'digest', '0'*64):
            self.assert_code('unavailable', lambda: self.service.prepare(self.native, self.parameters))
        self.assertFalse(self.service.exists(self.storage.db))
        for _ in range(4):self.assertTrue(self.worker.slots.acquire(blocking=False))
        try:
            stopped = self.service.prepare(self.native, self.parameters)
            self.assertEqual(stopped['state'], 'failed')
            self.assertEqual(self.counts(), (0, 0))
        finally:
            for _ in range(4):self.worker.slots.release()

    def test_lost_reply_keeps_one_note_and_explicit_reconciliation_updates_both_ledgers(self):
        run, request = self.approve()
        real_run = self.worker.run
        def lose_after_commit(journal, actor, identity, revision, trace, mode, approval, handler, on_event, deadline):
            def lost(packet, until):
                result = handler(packet, until)
                if packet['method'] == 'save':
                    raise ToolError('unavailable')
                return result
            return real_run(journal, actor, identity, revision, trace, mode, approval, lost, on_event, deadline)
        with patch.object(self.worker, 'run', side_effect=lose_after_commit):
            self.assertEqual(self.execute(request)['state'], 'uncertain')
        self.assertEqual(self.counts(), (1, 1))
        self.assertEqual(self.execute(request)['state'], 'uncertain')
        self.assertEqual(self.service.prepare(self.native, self.parameters)['state'], 'needs_reconciliation')
        reopened_worker=NativeNoteWorker(WORKER,hashlib.sha256(WORKER.read_bytes()).hexdigest())
        self.service=NoteWorkflowService(self.storage,self.ledger,reopened_worker,'7')
        self.assertEqual(self.service.reconcile(self.native, run)['state'], 'succeeded')
        self.assertEqual(self.ledger.get('7', request)['state'], 'succeeded')
        self.assertEqual(self.counts(), (1, 1))

    def test_failure_after_document_update_rolls_back_note_and_receipt(self):
        run, request = self.approve()
        apply = self.storage.apply
        def fail(*args, **kwargs):
            apply(*args, **kwargs)
            raise RuntimeError('synthetic failure before commit')
        with patch.object(self.storage, 'apply', side_effect=fail):
            self.assertEqual(self.execute(request)['state'], 'uncertain')
        self.assertEqual(self.counts(), (0, 0))
        self.assertEqual(self.service.reconcile(self.native, run)['state'], 'needs_reconciliation')
        self.assertEqual(self.counts(), (0, 0))

    def test_cancel_does_not_remove_existing_notes_and_prevents_new_write(self):
        run, request = self.approve()
        self.assertEqual(self.service.cancel(self.native, run)['state'], 'cancelled')
        self.assertNotEqual(self.execute(request)['state'], 'succeeded')
        self.assertEqual(self.counts(), (0, 0))

    def test_owner_scoping_and_no_model_supplied_identity_or_approval(self):
        row = self.prepare()
        owner_services = SimpleNamespace(storage=self.storage)
        for_account(owner_services, self.ledger, self.worker, '7')
        self.assert_code('denied', lambda: for_account(owner_services, self.ledger, self.worker, '8'))
        foreign = NoteWorkflowService(self.storage, self.ledger, self.worker, '8')
        self.assert_code('not_found', lambda: foreign.status(row['runId']))
        with self.assertRaises(Exception):
            self.service.prepare(self.native, {**self.parameters, 'approved': True})

    def test_request_parameter_tampering_is_not_a_business_write(self):
        row = self.prepare()
        self.service.request(self.native, row['runId'])
        original = self.ledger.get('7', self.service.status(row['runId'])['approvalId'])
        changed = copy.deepcopy(original['parameters'])
        changed['content'] = 'tampered'
        other = self.ledger.request('7', original['operation'], changed, 'fixture', 'other-request', 600)
        self.ledger.decide('9', other['id'], 'approve', approver=True)
        self.assertNotEqual(self.execute(other['id'])['state'], 'succeeded')
        self.assertEqual(self.counts(), (0, 0))

    def test_unconfigured_worker_is_readable_but_cannot_prepare(self):
        service = NoteWorkflowService(self.storage, self.ledger, NativeNoteWorker(), '7')
        self.assertEqual(service.list(), {'runs': []})
        self.assertTrue(service.materials()['items'])
        self.assert_code('unavailable', lambda: service.prepare(self.native, self.parameters))
        self.assertFalse(service.exists(self.storage.db))

    def test_note_newlines_do_not_relax_metadata_or_control_character_rules(self):
        run, request = self.approve()
        parameters = self.ledger.get('7', request)['parameters']
        validate_save(parameters)
        changed = copy.deepcopy(parameters)
        changed['content'] += '\x00'
        self.assert_code('invalid', lambda: validate_save(changed))
        changed = copy.deepcopy(parameters)
        changed['title'] += '\n'
        with self.assertRaises(Exception): validate_save(changed)


@unittest.skipUnless(WORKER, 'requires the explicitly supplied existing native worker')
class NoteHTTPContracts(unittest.TestCase):
    def setUp(self):
        from note_workflow_http_fixture import make_server, CSRF
        self.csrf=CSRF
        self.server=make_server(WORKER,ROOT/'build-function3/note-http-contracts'/uuid4().hex)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
        self.port=self.server.server_port

    def tearDown(self):
        self.server.shutdown();self.server.server_close();self.thread.join(3)
        self.server.fixture_accounts.close();self.server.fixture_native_patch.stop()

    def call(self,path,body=None,actor='7',origin=True,expected=None):
        method='GET' if body is None else 'POST'
        headers={'Content-Type':'application/json','Origin':f'http://127.0.0.1:{self.port}' if origin else 'http://untrusted.invalid','X-CSRF-Token':self.csrf}
        if actor:headers['Cookie']='phase11_session='+('fixture-owner-00000000' if actor=='7' else 'fixture-reviewer-00000')
        if expected is not None:headers['X-Nebula-Expected-Actor']=expected
        client=http.client.HTTPConnection('127.0.0.1',self.port,timeout=15)
        try:
            client.request(method,'/api/private/agent-control/'+path,body=json.dumps(body) if body is not None else None,headers=headers)
            reply=client.getresponse();return reply.status,json.loads(reply.read())
        finally:client.close()

    def test_native_gate_csrf_unknown_fields_and_cross_account_status(self):
        self.assertEqual(self.call('note/config',actor=None)[0],403)
        parameters={'title':'HTTP fixture','sources':[{'materialId':'source-1','page':1}],'idempotencyKey':'http-fixture'}
        self.assertEqual(self.call('note/prepare',parameters,origin=False)[0],403)
        self.assertEqual(self.call('note/prepare',{**parameters,'approved':True})[0],400)
        status,prepared=self.call('note/prepare',parameters)
        self.assertEqual(status,200);self.assertEqual(prepared['state'],'awaiting_confirmation')
        self.assertEqual(self.call('note/status',{'runId':prepared['runId']},actor='9')[0],404)
        self.assertEqual(self.call('note/status?anything=1',{'runId':prepared['runId']})[0],400)

    def test_http_two_humans_execute_replay_and_restored_status(self):
        status,prepared=self.call('note/prepare',{'title':'HTTP note','sources':[{'materialId':'source-1','page':1}],'idempotencyKey':'http-note'})
        self.assertEqual(status,200)
        status,requested=self.call('note/request',{'runId':prepared['runId']});self.assertEqual(status,200)
        request=requested['approvalId']
        self.assertEqual(self.call('decide',{'requestId':request,'action':'approve'})[0],403)
        self.assertEqual(self.call('decide',{'requestId':request,'action':'approve'},actor='9')[0],200)
        first=self.call('execute',{'requestId':request});self.assertEqual(first[0],200);self.assertEqual(first[1]['state'],'succeeded')
        self.assertEqual(self.call('execute',{'requestId':request})[1]['result'],first[1]['result'])
        status,saved=self.call('note/status',{'runId':prepared['runId']})
        self.assertEqual(status,200);self.assertEqual(saved['state'],'succeeded');self.assertTrue(saved['receipt']['noteId'])
        self.assertEqual(self.call('note/list')[1]['runs'][0]['runId'],prepared['runId'])

    def test_generic_approval_route_cannot_invent_a_note_draft(self):
        _,prepared=self.call('note/prepare',{'title':'HTTP note','sources':[{'materialId':'source-1','page':1}],'idempotencyKey':'invent-note'})
        _,requested=self.call('note/request',{'runId':prepared['runId']})
        record=self.server.fixture_ledger.get('7',requested['approvalId'])
        self.assertEqual(self.call('requests',{'operation':record['operation'],'parameters':record['parameters'],'reason':'fixture','idempotencyKey':'forged-request','expiresSeconds':600})[0],403)
        self.assertEqual(len(self.server.fixture_ledger.requests('7')),1)

    def test_inflight_client_identity_is_a_restriction_not_an_authority(self):
        self.assertEqual(self.call('note/materials',actor='9',expected='7')[0],403)
        self.assertEqual(self.call('note/materials',actor=None,expected='7')[0],403)
        self.assertEqual(self.call('note/materials',actor='7',expected='7')[0],200)


if __name__ == '__main__':
    unittest.main(verbosity=2)
