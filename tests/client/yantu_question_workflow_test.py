"""Local question workflows using disposable SQLite workspaces and synthetic data."""
import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from importlib.util import find_spec
from io import BytesIO
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'client/yantu/runtime'))
from assistant_service import AssistantService
from question_skills import SKILLS, run_skill
from question_workflow import QuestionWorkflow, split_text
from server import Storage
from workspace_service import upsert


class QuestionWorkflowTest(unittest.TestCase):
    def setUp(self):
        folder = ROOT / 'build-model-output-check'
        folder.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=folder)
        self.addCleanup(self.temp.cleanup)
        self.store = Storage(Path(self.temp.name))
        self.addCleanup(self.store.db.close)
        self.assistant = AssistantService(self.store, Path(self.temp.name))
        self.addCleanup(self.assistant.close)
        self.now = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)
        self.workflow = QuestionWorkflow(self.store, clock=lambda: self.now,
                                         extract=lambda *_: {'text': '1. 第一题\n2. 第二题'})
        self.store.apply([
            upsert('subjects', {'id': 'cs', 'name': '408', 'maximum': 150}),
            upsert('subjects', {'id': 'math', 'name': '数学', 'maximum': 150}),
            upsert('knowledgeTopics', {'id': 'thread', 'name': '线程', 'aliases': []}),
            upsert('papers', {'id':'original-cs','title':'合成原试卷','questionCount':23}),
        ])

    def state(self):
        return self.store.snapshot()['state']

    def import_request(self, items, request='capture-one', photo=None, sha=None):
        draft = {'items': items, **({'photoHash': sha} if sha else {})}
        preview = self.workflow.import_preview(draft)
        return preview, {'draft': draft, 'digest': preview['digest'], 'requestId': request,
                         'confirmation': 'CONFIRM_QUESTION_IMPORT', **({'photo': photo} if photo else {})}

    def bank(self, names, request='capture-one'):
        _, body = self.import_request([self.item(name) for name in names], request)
        self.workflow.import_confirm(body)
        return {row['content']: row for row in self.state()['questionBank']}

    def item(self, name, subject='cs', kind='单选', targets=None):
        return {'subjectId': subject, 'content': name, 'title': name, 'questionType': kind,
                'sourcePaperId':'original-cs','knowledgeIds': ['thread'], 'targets': targets or ['questionBank']}

    def paper_request(self, request='paper-one', **values):
        draft = {'subjectId': 'cs', 'title': '模拟卷', 'count': 2, **values}
        planned = self.workflow.paper_preview(draft)
        return planned, {'draft': draft, 'digest': planned['digest'], 'requestId': request,
                         'confirmation': 'CONFIRM_QUESTION_PAPER'}

    @staticmethod
    def png():
        from PIL import Image
        image = Image.new('RGB', (32, 30), 'white')
        result = BytesIO()
        image.save(result, 'PNG')
        return {'data': base64.b64encode(result.getvalue()).decode()}

    @unittest.skipUnless(find_spec('PIL'), 'optional local OCR image library is not provisioned')
    def test_photo_is_read_only_until_confirm_and_all_routes_share_original(self):
        photo = self.png()
        revision = self.store.revision()
        recognized = run_skill(self.workflow, {'skill': 'study.question_capture', 'action': 'ocr', 'args': {'photo': photo}})
        self.assertEqual(len(recognized['parts']), 2)
        self.assertEqual(self.store.revision(), revision)
        self.assertFalse(list((self.store.data / 'files').iterdir()))
        preview, body = self.import_request(
            [self.item(recognized['parts'][0], targets=['questionBank', 'mistakes', 'notes'])],
            photo=photo, sha=recognized['photoHash'])
        self.assertEqual(preview['changes'], 3)
        self.assertEqual(self.store.revision(), revision)
        self.assertFalse(list((self.store.data / 'files').iterdir()))
        self.workflow.import_confirm(body)
        saved = self.state()
        bank = saved['questionBank'][0]
        self.assertEqual(saved['mistakes'][0]['sourceId'], bank['id'])
        self.assertEqual(saved['notes'][0]['knowledgeIds'], ['thread'])
        files = [saved[collection][0]['files'][0]['id'] for collection in ('questionBank', 'mistakes', 'notes')]
        self.assertEqual(len(set(files)), 1)
        self.assertEqual(bank['solution'], '')
        self.assertEqual(self.assistant.read_room({'room': 'mistakes'})[0]['total'], 0)
        self.assertEqual(self.assistant.read_room({'room': 'notes'})[0]['total'], 0)
        self.assertEqual(self.assistant.read_room({'room': 'attachments'})[0]['total'], 0)
        with self.assertRaisesRegex(ValueError, '本机题库'):
            self.assistant.read_file({'file_id': files[0]})
        revision = self.store.revision()
        self.workflow.import_confirm(body)
        self.assertEqual(self.store.revision(), revision)
        self.assertEqual(len(self.state()['questionBank']), 1)

    @unittest.skipUnless(find_spec('PIL'), 'optional local OCR image library is not provisioned')
    def test_blank_ocr_preserves_valid_photo_and_invalid_file_rejects(self):
        self.workflow.extract = lambda *_: {'text': ''}
        result = self.workflow.ocr({'photo': self.png()})
        self.assertEqual(result['parts'], [])
        self.assertRegex(result['photoHash'], r'^[0-9a-f]{64}$')
        with self.assertRaises(ValueError):
            self.workflow.ocr({'photo': {'data': '@bad'}})
        self.assertEqual(split_text('答案为 1.25\n2.50 是另一种结果'), ['答案为 1.25\n2.50 是另一种结果'])
        self.assertEqual(split_text('1 ． What?\n2 · Explain.'), ['1 ． What?', '2 · Explain.'])

    def test_import_existing_mistake_and_group_item_deduplicates_and_stale_rejects(self):
        self.store.apply([upsert('mistakes', {'id': 'm1', 'title': '锁', 'content': '同一道题', 'subjectId': 'cs'}),
                          upsert('questionSets', {'id': 'legacy-set', 'title': '旧题组',
                                                 'items': [{'id': 'legacy-q', 'sourceId': 'm1', 'title': '锁',
                                                            'content': '同一道题', 'subjectId': 'cs'}]})])
        ref1 = {'collection': 'mistakes', 'id': 'm1'}
        ref2 = {'collection': 'questionSets', 'id': 'legacy-set', 'itemId': 'legacy-q'}
        _, body = self.import_request([{'source': ref1, 'targets': ['questionBank']},
                                       {'source': ref2, 'targets': ['questionBank']}])
        self.store.apply([upsert('mistakes', {'id': 'm1', 'content': '改了题干'})])
        with self.assertRaisesRegex(ValueError, '重新预览'):
            self.workflow.import_confirm(body)
        self.assertFalse(self.state().get('questionBank'))
        self.store.apply([upsert('mistakes', {'id': 'm1', 'content': '同一道题'})])
        preview, body = self.import_request([{'source': ref1, 'targets': ['questionBank']},
                                             {'source': ref2, 'targets': ['questionBank']}])
        self.assertTrue(preview['rows'][1]['reused'])
        self.workflow.import_confirm(body)
        self.assertEqual(self.state()['questionBank'][0]['sourceRefs'], [ref1, ref2])
        self.assertEqual(len(self.state()['questionBank']), 1)

    def test_saved_snapshot_is_immutable_when_bank_item_is_edited(self):
        bank = self.bank(['原题'])
        plan, body = self.paper_request(count=1)
        self.workflow.paper_confirm(body)
        edited = {**self.item('校对后的题目'), 'bankId': bank['原题']['id']}
        _, change = self.import_request([edited], 'edit-once')
        self.workflow.import_confirm(change)
        self.assertEqual(self.state()['questionBank'][0]['id'], bank['原题']['id'])
        self.assertEqual(self.state()['questionBank'][0]['content'], '校对后的题目')
        self.assertEqual(self.state()['questionSets'][0]['items'], plan['items'])
        reopened = self.bank(['原题'], 'import-original-again')
        self.assertNotEqual(reopened['原题']['id'], reopened['校对后的题目']['id'])
        self.assertEqual(reopened['校对后的题目']['id'], bank['原题']['id'])

    def test_near_match_is_suggested_and_requires_a_decision(self):
        self.bank(['Ａ  ＋  B'])
        preview, body = self.import_request([self.item('A + B')], 'near-match')
        self.assertEqual(preview['rows'][0]['similarTitles'], ['Ａ  ＋  B'])
        self.assertFalse(preview['rows'][0]['reused'])
        self.workflow.import_confirm(body)
        self.assertEqual(len(self.state()['questionBank']), 2)

    def test_legacy_source_keeps_history_after_correction(self):
        self.store.apply([upsert('questionSets', {'id': 'legacy', 'title': '旧题组',
                                                 'items': [{'id': 'legacy-q', 'sourceId': 'legacy-source',
                                                            'content': '旧题干', 'subjectId': 'cs'}]})])
        _, body = self.import_request([{**self.item('校对后的题干'),
                                        'source': {'collection': 'questionSets', 'id': 'legacy', 'itemId': 'legacy-q'}}])
        self.workflow.import_confirm(body)
        plan, _ = self.paper_request(count=1)
        self.assertEqual(plan['recentFill'], [{'bankId': plan['items'][0]['bankId'], 'lastUsed': None}])

    def test_history_defaults_recent_window_and_marked_shortfall(self):
        self.assertEqual(self.workflow.paper_defaults({'subjectId': 'cs'})['count'], 10)
        bank = self.bank(['旧甲', '旧乙', '新丙', '新丁'])
        self.store.apply([upsert('questionSets', {
            'id': 'previous', 'title': '上一卷', 'createdAt': (self.now - timedelta(days=60)).isoformat(),
            'rules': {'subjectId': 'cs', 'count': 2, 'questionType': '单选', 'topic': 'thread'},
            'items': [{'id': 'old-a', 'sourceId': bank['旧甲']['id'], 'bankId': bank['旧甲']['id'], 'subjectId': 'cs'}],
        }), upsert('questionSets', {
            'id': 'older', 'title': '近期卷', 'createdAt': (self.now - timedelta(days=1)).isoformat(),
            'rules': {'subjectId': 'cs', 'count': 2, 'questionType': '单选', 'topic': 'thread'},
            'items': [{'id': 'old-b', 'sourceId': bank['旧乙']['id'], 'bankId': bank['旧乙']['id'], 'subjectId': 'cs'}],
        })])
        self.assertEqual(self.workflow.paper_defaults({'subjectId': 'cs'})['basedOn'], '近期卷')
        self.assertEqual(self.workflow.paper_defaults({'subjectId': 'cs'})['questionType'], '单选')
        plan, _ = self.paper_request(count=2, questionType='单选', topic='thread')
        self.assertEqual({row['content'] for row in plan['items']}, {'新丙', '新丁'})
        self.assertEqual(plan['recentFill'], [])
        self.assertEqual(len(self.state()['questionSets']), 2)
        plan, _ = self.paper_request(count=5, questionType='单选', topic='thread')
        self.assertEqual(plan['missing'], 1)
        self.assertEqual([row['bankId'] for row in plan['recentFill']], [bank['旧甲']['id'], bank['旧乙']['id']])
        empty, _ = self.paper_request(count=2, questionType='填空')
        self.assertEqual(empty['items'], [])
        self.assertEqual(empty['missing'], 2)

    def test_concurrent_paper_confirmation_counts_one_save(self):
        self.bank(['甲', '乙', '丙'])
        _, body = self.paper_request()
        with ThreadPoolExecutor(max_workers=2) as workers:
            snapshots = list(workers.map(self.workflow.paper_confirm, [body, body]))
        self.assertEqual(snapshots[0]['revision'], snapshots[1]['revision'])
        self.assertEqual(len(self.state()['questionSets']), 1)
        with self.assertRaisesRegex(ValueError, '确认'):
            self.workflow.paper_confirm({**body, 'confirmation': ''})

    def test_only_original_paper_choice_and_fill_enter_new_practice(self):
        entries=[self.item('原卷选择'),self.item('原卷填空',kind='填空'),self.item('保留简答',kind='简答'),
                 {**self.item('未关联选择'),'sourcePaperId':''}]
        _, body=self.import_request(entries)
        self.workflow.import_confirm(body)
        plan, _=self.paper_request(count=10)
        self.assertEqual({row['content'] for row in plan['items']},{'原卷选择','原卷填空'})
        self.assertTrue(all(row['sourcePaperId']=='original-cs' for row in plan['items']))
        self.assertEqual(len(self.state()['questionBank']),4,'unsupported historical material must remain archived')
        self.assertEqual(plan['missing'],8)
        with self.assertRaisesRegex(ValueError,'原试卷'):
            self.import_request([{**self.item('不真实题源'),'sourcePaperId':'missing'}])

    def test_skill_allowlist(self):
        self.assertEqual(set(SKILLS), {'study.question_capture', 'study.history_paper'})
        with self.assertRaisesRegex(ValueError, '未登记'):
            run_skill(self.workflow, {'skill': 'study.history_paper', 'action': 'upload', 'args': {}})


if __name__ == '__main__':
    unittest.main()
