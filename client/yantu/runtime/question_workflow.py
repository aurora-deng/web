"""Local question import and paper planning on the existing revisioned workspace."""
import base64
import binascii
import copy
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tempfile
import threading
import unicodedata

from workspace_service import SAFE_ID, upsert

MAX_PHOTO_BYTES = 6 * 1024 * 1024
IMAGE_TYPES = {'PNG': ('.png', 'image/png'), 'JPEG': ('.jpg', 'image/jpeg'), 'WEBP': ('.webp', 'image/webp')}
SHA256 = re.compile(r'[0-9a-f]{64}')
QUESTION_START = re.compile(r'^\s*(?:第\s*(\d{1,3})\s*题[：:]?|[（(]\s*(\d{1,3})\s*[）)]|(\d{1,3})[ \t]*[、.．·](?![ \t]*\d))')
UNKNOWN_TIME = datetime.min.replace(tzinfo=timezone.utc)


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def identity(value):
    return isinstance(value, str) and SAFE_ID.fullmatch(value)


def text(value, limit, required=False):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError('题目字段为空、格式错误或过长')
    return value.strip()


def text_list(value, count, limit):
    if not isinstance(value, list) or len(value) > count:
        raise ValueError('题目列表字段无效或过多')
    return [text(item, limit, True) for item in value]


def find(state, collection, key):
    return next((row for row in state.get(collection, []) if row.get('id') == key), None)


def normalized(value):
    lines = unicodedata.normalize('NFC', value).replace('\r\n', '\n').replace('\r', '\n').strip().split('\n')
    return '\n'.join(line.rstrip() for line in lines)


def question_key(subject, item):
    return digest([subject, normalized(item.get('content', '')),
                   [normalized(option) for option in (item.get('options') or [])]])


def similar_key(subject, item):
    def compact(value):
        return ' '.join(unicodedata.normalize('NFKC', value).split()).casefold()
    return digest([subject, compact(item['content']), [compact(option) for option in item.get('options', [])]])


def valid_ref(source):
    if not isinstance(source, dict) or source.get('collection') not in {'mistakes', 'questionSets'} or not identity(source.get('id')):
        return False
    if source['collection'] == 'mistakes':
        return set(source) == {'collection', 'id'}
    return set(source) == {'collection', 'id', 'itemId'} and identity(source.get('itemId'))


def validate_bank_record(record):
    if not identity(record.get('id')) or not SHA256.fullmatch(str(record.get('fingerprint', ''))):
        raise ValueError('题库题目标识无效')
    text(record.get('content'), 40000, True)
    text(record.get('title'), 300, True)
    text(record.get('solution', ''), 20000)
    text(record.get('questionType', ''), 100)
    text_list(record.get('options', []), 20, 2000)
    if not identity(record.get('subjectId')):
        raise ValueError('题库题目必须有科目')
    refs = record.get('sourceRefs', [])
    if not isinstance(refs, list) or len(refs) > 100 or any(not valid_ref(ref) for ref in refs):
        raise ValueError('题库来源无效')


def validate_receipt(record):
    if (set(record) != {'id', 'action', 'digest'} or not identity(record['id'])
            or record['action'] not in {'import', 'paper'} or not SHA256.fullmatch(str(record['digest']))):
        raise ValueError('题目确认回执无效')


def split_text(value):
    """Suggest a split only for consecutive numbered headings, not decimal numbers."""
    value = text(value, 120000, True)
    lines = value.splitlines()
    starts = []
    for index, line in enumerate(lines):
        match = QUESTION_START.match(line)
        if match:
            starts.append((index, int(next(group for group in match.groups() if group))))
    if len(starts) < 2 or len(starts) > 50 or any(a[1] + 1 != b[1] for a, b in zip(starts, starts[1:])):
        return [value]
    bounds = [0] + [index for index, _ in starts[1:]] + [len(lines)]
    return ['\n'.join(lines[a:b]).strip() for a, b in zip(bounds, bounds[1:])]


def photo_data(photo):
    if not isinstance(photo, dict) or not isinstance(photo.get('data'), str) or len(photo['data']) > MAX_PHOTO_BYTES * 4 // 3 + 4:
        raise ValueError('照片上限为 6 MiB')
    try:
        from PIL import Image
    except ImportError as error:
        raise ValueError('本机图片解码组件不可用，可以先粘贴文字') from error
    try:
        raw = base64.b64decode(photo['data'], validate=True)
        if not raw or len(raw) > MAX_PHOTO_BYTES:
            raise ValueError()
        with Image.open(io.BytesIO(raw)) as picture:
            if picture.format not in IMAGE_TYPES or picture.width * picture.height > 20_000_000:
                raise ValueError()
            suffix, mime = IMAGE_TYPES[picture.format]
            picture.verify()
    except (ValueError, OSError, binascii.Error, Image.DecompressionBombError) as error:
        raise ValueError('请选择有效的 PNG、JPEG 或 WebP 照片，图片必须不超过 2000 万像素') from error
    sha = hashlib.sha256(raw).hexdigest()
    return raw, sha, suffix, mime


def subject_for(state, record):
    if not isinstance(record, dict):
        return ''
    current = record.get('subjectId')
    source = record.get('sourceSnapshot')
    if not current and isinstance(source, dict):
        current = source.get('subjectId')
    if isinstance(current, str) and find(state, 'subjects', current):
        return current
    inherited = (source.get('subject') or source.get('path')) if isinstance(source, dict) else ''
    name = str(record.get('subject') or record.get('path') or inherited or '')
    names = [row for row in state.get('subjects', []) if row.get('name') and row['name'] in name]
    return names[0]['id'] if len(names) == 1 else ''


def practice_kind(record):
    value = re.sub(r'[\s_-]', '', str(record.get('questionType', '')).strip().lower())
    supported = {
        'single': {'单选', '单选题', '单项选择', '单项选择题', '选择题', 'single', 'singlechoice', 'choice', 'mcq'},
        'multiple': {'多选', '多选题', '多项选择', '多项选择题', 'multiple', 'multiplechoice'},
        'fill': {'填空', '填空题', 'fill', 'fillin', 'cloze'},
    }
    return next((kind for kind, values in supported.items() if value in values), '')


def original_paper(state, record, visited=None):
    """Resolve an explicitly linked, existing original paper, without guessing."""
    visited = set() if visited is None else visited
    if not isinstance(record, dict) or id(record) in visited or len(visited) > 8:
        return ''
    visited.add(id(record))
    source = record.get('sourceSnapshot') if isinstance(record.get('sourceSnapshot'), dict) else {}
    for key in (record.get('sourcePaperId'), record.get('paperId'), source.get('sourcePaperId'), source.get('paperId')):
        if key and find(state, 'papers', key):
            return key
    for ref in record.get('sourceRefs', []):
        target = find(state, ref.get('collection', ''), ref.get('id'))
        if result := original_paper(state, target, visited):
            return result
    if record.get('sourceId'):
        for collection in ('mistakes', 'questionBank'):
            if result := original_paper(state, find(state, collection, record['sourceId']), visited):
                return result
    return original_paper(state, source, visited)


def practice_eligible(state, record):
    return bool(practice_kind(record) and original_paper(state, record))


def snapshot_item(entry):
    rest = {key: copy.deepcopy(entry[key]) for key in ('title', 'content', 'options', 'solution', 'subjectId', 'knowledgeIds', 'questionType', 'files')}
    if entry.get('localQuestionPhoto'):
        rest['localQuestionPhoto'] = True
    if entry.get('sourcePaperId'):
        rest['sourcePaperId'] = entry['sourcePaperId']
    source = next((ref['id'] for ref in entry['sourceRefs'] if ref['collection'] == 'mistakes'), entry['id'])
    return {'id': entry['id'], 'bankId': entry['id'], 'sourceId': source,
            'sourceSnapshot': {**rest, 'id': entry['id']}, 'anchors': [], 'hints': [], **rest}


def instant(value):
    if not isinstance(value, str):
        return UNKNOWN_TIME
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return parsed.astimezone(timezone.utc) if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except (ValueError, OverflowError):
        return UNKNOWN_TIME


class QuestionWorkflow:
    def __init__(self, store, extract=None, clock=None):
        self.store = store
        self.extract = extract
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self.ocr_slots = threading.BoundedSemaphore(2)

    def ocr(self, body):
        if not self.ocr_slots.acquire(blocking=False):
            raise ValueError('本地识字繁忙，请稍后重试')
        try:
            return self._ocr(body)
        finally:
            self.ocr_slots.release()

    def _ocr(self, body):
        raw, sha, suffix, _ = photo_data(body.get('photo'))
        from extract_attachment import extract
        try:
            with tempfile.TemporaryDirectory(prefix='question-ocr-', dir=self.store.data) as folder:
                image = Path(folder) / ('question' + suffix)
                image.write_bytes(raw)
                result = (self.extract or extract)(image, image.name)
        except (ValueError, OSError, subprocess.SubprocessError):
            return {'photoHash': sha, 'text': '', 'parts': [],
                    'warning': '本地图片识字不可用，可以保留原图并手动粘贴或输入题干'}
        recognized = text(result.get('text', '')[:120000], 120000)
        return {'photoHash': sha, 'text': recognized, 'parts': split_text(recognized) if recognized.strip() else []}

    def _source(self, state, ref):
        if not valid_ref(ref):
            raise ValueError('请选择已有错题或题组内的具体题目')
        from activity_classification import private_record_ids
        if ref['id'] in private_record_ids(state):
            raise ValueError('私密记录不能自动复制到题库，请另行整理可以归档的题目')
        record = find(state, ref['collection'], ref['id'])
        if record and ref['collection'] == 'questionSets':
            record = next((row for row in record.get('items', []) if row.get('id') == ref['itemId']), None)
        if not record:
            raise ValueError('来源题目已变化，请重新选择')
        return record

    def _files(self, record):
        values = record.get('files') or []
        candidates = [row.get('id') for row in values if isinstance(row, dict)]
        if record.get('fileId'):
            candidates.append(record['fileId'])
        return [metadata for file_id in dict.fromkeys(key for key in candidates if identity(key))
                if (metadata := self.store.file_info(file_id))]

    def _import(self, snapshot, draft):
        state = snapshot['state']
        items = draft.get('items')
        if not isinstance(items, list) or not 1 <= len(items) <= 50 or any(not isinstance(row, dict) for row in items):
            raise ValueError('每批可导入 1 至 50 道题')
        photo_hash = draft.get('photoHash', '')
        if photo_hash and (not isinstance(photo_hash, str) or not SHA256.fullmatch(photo_hash)):
            raise ValueError('原图校验值无效')
        bank = {row['id']: copy.deepcopy(row) for row in state.get('questionBank', [])}
        by_text = {row['fingerprint']: row['id'] for row in bank.values()}
        by_ref = {digest(ref): row['id'] for row in bank.values() for ref in row.get('sourceRefs', [])}
        similar = {}
        for row in bank.values():
            similar.setdefault(similar_key(row['subjectId'], row), []).append(row['id'])
        rows, operations = [], {}
        for index, item in enumerate(items):
            ref = item.get('source')
            source = self._source(state, ref) if ref is not None else {}
            use_photo = item.get('usePhoto', bool(photo_hash and ref is None))
            if not isinstance(use_photo, bool) or (use_photo and (not photo_hash or ref is not None)):
                raise ValueError('题目与原图的关联无效，请重新预览')
            edit = item.get('bankId')
            if edit is not None:
                if not identity(edit) or edit not in bank or ref is not None or photo_hash:
                    raise ValueError('题库编辑目标无效')
                source = bank[edit]
            targets = text_list(item.get('targets'), 3, 20)
            if not targets or set(targets) - {'mistakes', 'notes', 'questionBank'} or len(set(targets)) != len(targets):
                raise ValueError('请选择有效的归档位置')
            if edit is not None and targets != ['questionBank']:
                raise ValueError('编辑题目只更新题库')
            subject = item.get('subjectId', subject_for(state, source))
            if not isinstance(subject, str) or (subject and not find(state, 'subjects', subject)) or ('questionBank' in targets and not subject):
                raise ValueError('加入题库前请选择现有科目')
            knowledge = text_list(item.get('knowledgeIds', source.get('knowledgeIds', [])), 30, 100)
            if any(not (topic := find(state, 'knowledgeTopics', key)) or topic.get('mergedInto') for key in knowledge):
                raise ValueError('所选知识点已变化，请重新选择')
            if 'notes' in targets and not knowledge:
                raise ValueError('保存知识笔记前请选择知识点')
            content = text(item.get('content', source.get('content') or ''), 40000, True)
            title = text(item.get('title', source.get('title') or content.splitlines()[0][:80]), 300) or content.splitlines()[0][:80]
            options = text_list(item.get('options', source.get('options', [])), 20, 2000)
            files = self._files(source)
            values = {'title': title, 'content': content, 'options': options, 'subjectId': subject,
                      'questionType': text(item.get('questionType', source.get('questionType', '')), 100),
                      'solution': text(item.get('solution', source.get('solution', '')), 20000),
                      'knowledgeIds': list(dict.fromkeys(knowledge)), 'files': files}
            paper_id = item.get('sourcePaperId', original_paper(state, source))
            if paper_id and (not identity(paper_id) or not find(state, 'papers', paper_id)):
                raise ValueError('原试卷已不存在，请重新关联')
            if paper_id:
                values['sourcePaperId'] = paper_id
            if use_photo or source.get('localQuestionPhoto'):
                values['localQuestionPhoto'] = True
            fingerprint = question_key(subject, values)
            key = (by_ref.get(digest(ref)) if ref is not None else None) or by_text.get(fingerprint)
            if edit is not None and key is not None and key != edit:
                raise ValueError('修改后的题目与另一道题重复，请打开已有题目')
            duplicate = bool(key and edit is None)
            variants = similar.setdefault(similar_key(subject, values), [])
            suggestions = [bank[candidate]['title'] for candidate in variants if candidate not in {key, edit}][:3]
            actual_targets = []
            if 'questionBank' in targets:
                key = edit or key or 'bank-' + digest([fingerprint, snapshot['revision']])[:40]
                old = bank.get(key, {})
                refs = old.get('sourceRefs', [])[:]
                if ref is not None and ref not in refs:
                    refs.append(ref)
                if not duplicate:
                    updated = {**values, 'id': key, 'sourceRefs': refs, 'fingerprint': fingerprint}
                else:
                    updated = {**old, 'sourceRefs': refs}
                if edit is not None and old['fingerprint'] != fingerprint:
                    by_text.pop(old['fingerprint'], None)
                by_text[updated['fingerprint']] = key
                bank[key] = updated
                if not duplicate and key not in variants:
                    variants.append(key)
                if ref is not None:
                    by_ref[digest(ref)] = key
                if updated != old:
                    validate_bank_record(updated)
                    previous = operations.get(('questionBank', key))
                    operations[('questionBank', key)] = (updated, bool((use_photo and not duplicate) or (previous and previous[1])))
                actual_targets.append('questionBank')
            for collection in ('mistakes', 'notes'):
                if collection not in targets:
                    continue
                if ref is not None and ref['collection'] == collection:
                    actual_targets.append(collection)
                    continue
                identity_ = 'question-' + digest([collection, fingerprint])[:40]
                if not find(state, collection, identity_):
                    label = (find(state, 'subjects', subject) or {}).get('name', '待分类')
                    record = {**values, 'id': identity_, 'path': label, 'sourceId': key or (ref or {}).get('id', '')}
                    operations[(collection, identity_)] = (record, use_photo)
                actual_targets.append(collection)
            rows.append({'index': index, **values, 'targets': actual_targets, 'reused': duplicate and 'questionBank' in targets,
                         'bankId': key, 'similarTitles': suggestions if 'questionBank' in targets and not duplicate else []})
        return rows, operations

    def import_preview(self, draft):
        snapshot = self.store.snapshot()
        rows, operations = self._import(snapshot, draft)
        return {'rows': rows, 'digest': digest([snapshot['revision'], draft, rows]), 'changes': len(operations)}

    def _receipt(self, state, request, action, signature):
        if not identity(request):
            raise ValueError('确认编号无效')
        key = 'question-receipt-' + digest(request)[:40]
        current = find(state, 'questionWorkflowReceipts', key)
        if current and (current['action'] != action or current['digest'] != signature):
            raise ValueError('同一个确认编号不可用于不同内容')
        return key, bool(current)

    def import_confirm(self, body):
        if body.get('confirmation') != 'CONFIRM_QUESTION_IMPORT':
            raise ValueError('请在研途预览中确认归档')
        draft = body.get('draft')
        if not isinstance(draft, dict):
            raise ValueError('缺少导入草稿')
        signature = digest([draft, body.get('digest')])
        with self.store.changed:
            snapshot = self.store.snapshot()
            receipt, exists = self._receipt(snapshot['state'], body.get('requestId'), 'import', signature)
            if exists:
                return snapshot
            rows, planned = self._import(snapshot, draft)
            if body.get('digest') != digest([snapshot['revision'], draft, rows]):
                raise ValueError('题库或来源已更新，请重新预览')
            needs_photo = any(attach for _, attach in planned.values())
            created_file = None
            try:
                metadata = None
                if needs_photo:
                    raw, sha, suffix, mime = photo_data(body.get('photo'))
                    if sha != draft.get('photoHash'):
                        raise ValueError('原图与预览不符，请重新预览')
                    file_id = f'question-photo-{sha}'
                    final = self.store.data / 'files' / file_id
                    if final.is_symlink():
                        raise ValueError('原图路径无效')
                    created_file = final if not final.exists() else None
                    with tempfile.TemporaryDirectory(prefix='question-photo-', dir=self.store.data) as folder:
                        temp = Path(folder) / ('photo' + suffix)
                        temp.write_bytes(raw)
                        metadata = self.store.install_file(temp, file_id, '题目原图' + suffix, mime, len(raw), sha, commit=False)
                operations = []
                for (collection, _), (record, attach) in planned.items():
                    if attach and all(file['id'] != metadata['id'] for file in record['files']):
                        record['files'] = [*record['files'], metadata]
                    operations.append(upsert(collection, record))
                operations.append(upsert('questionWorkflowReceipts', {'id': receipt, 'action': 'import', 'digest': signature}))
                return self.store.apply(operations)
            except Exception:
                self.store.db.rollback()
                if created_file is not None and created_file.is_file():
                    created_file.unlink()
                raise

    def _history(self, state, subject):
        bank = {row['id']: row for row in state.get('questionBank', []) if row.get('subjectId') == subject}
        fingerprints = {row['fingerprint']: row['id'] for row in bank.values()}
        refs = {ref['id']: row['id'] for row in bank.values() for ref in row['sourceRefs'] if ref['collection'] == 'mistakes'}
        set_refs = {(ref['id'], ref['itemId']): row['id'] for row in bank.values()
                    for ref in row['sourceRefs'] if ref['collection'] == 'questionSets'}
        refs.update({row['id']: row['sourceId'] for row in state.get('mistakes', []) if row.get('sourceId') in bank})

        def match(item, fallback=''):
            bank_id = item.get('bankId') or item.get('sourceId') or item.get('mistakeId')
            if bank_id in bank or bank_id in refs:
                return refs.get(bank_id, bank_id)
            if (subject_for(state, item) or fallback) == subject and isinstance(item.get('content'), str):
                options = item.get('options') or []
                if isinstance(options, list) and all(isinstance(option, str) for option in options):
                    return fingerprints.get(question_key(subject, item))
            return None

        def set_subject(record):
            rules = record.get('rules') or {}
            row = find(state, 'subjects', subject)
            if (rules.get('subjectId') == subject or rules.get('subject') == row['name']):
                return subject
            found = {subject_for(state, item) for item in record.get('items', [])}
            return subject if found == {subject} else ''

        sets = sorted((row for row in state.get('questionSets', []) if set_subject(row) == subject),
                      key=lambda row: (instant(row.get('createdAt')), row['id']), reverse=True)
        latest, recent = {}, set()

        def record_usage(item, value, fallback='', group_id=''):
            key = set_refs.get((group_id, item.get('id'))) or match(item, fallback)
            moment = instant(value)
            if key and (key not in latest or moment > latest[key]):
                latest[key] = moment
            return key

        for index, row in enumerate(sets):
            for item in row.get('items', []):
                key = record_usage(item, row.get('createdAt'), subject, row['id'])
                if key and index < 3:
                    recent.add(key)
        for row in state.get('questionSets', []):
            if set_subject(row) != subject:
                for item in row.get('items', []):
                    record_usage(item, row.get('createdAt'), group_id=row['id'])
        for collection in ('practiceDrafts', 'examSessions'):
            for row in state.get(collection, []):
                for item in row.get('items', []):
                    if (item.get('confirmedAt') or item.get('elapsedSeconds') or item.get('answer')
                            or item.get('revealed') or item.get('awarded') is not None
                            or item.get('status') in {'answered', 'graded'}):
                        record_usage(item, item.get('confirmedAt') or row.get('submittedAt') or row.get('updatedAt') or row.get('createdAt'))
        for attempt in state.get('reviewAttempts', []):
            record_usage(attempt, attempt.get('time') or attempt.get('createdAt'))
        cut = self.clock().astimezone(timezone.utc) - timedelta(days=30)
        recent.update(key for key, moment in latest.items() if moment >= cut)
        return bank, sets, latest, recent

    def _paper_subject(self, state, value):
        if not identity(value) or not find(state, 'subjects', value):
            raise ValueError('请选择现有科目')
        return value

    def paper_defaults(self, body):
        state = self.store.snapshot()['state']
        subject = self._paper_subject(state, body.get('subjectId'))
        bank, sets, _, _ = self._history(state, subject)
        previous = sets[0] if sets else None
        rules = (previous or {}).get('rules') or {}
        count = rules.get('count') or (len(previous.get('items', [])) if previous else 10)
        topic = rules.get('topic', '')
        existing_topic = find(state, 'knowledgeTopics', topic)
        return {'count': count if type(count) is int and 1 <= count <= 100 else 10,
                'topic': topic if existing_topic and not existing_topic.get('mergedInto') else '',
                'questionType': rules.get('questionType') if practice_kind(rules) else '', 'basedOn': (previous or {}).get('title'),
                'questionTypes': sorted({row['questionType'] for row in bank.values() if practice_eligible(state, row)})}

    def _paper(self, snapshot, draft):
        state = snapshot['state']
        subject = self._paper_subject(state, draft.get('subjectId'))
        title = text(draft.get('title') or '自动组卷', 300, True)
        count = draft.get('count')
        if type(count) is not int or not 1 <= count <= 100:
            raise ValueError('组卷题量须为 1 至 100')
        question_type = text(draft.get('questionType', ''), 100)
        topic = draft.get('topic', '')
        if not isinstance(topic, str) or (topic and (not (target := find(state, 'knowledgeTopics', topic)) or target.get('mergedInto'))):
            raise ValueError('请重新选择知识点')
        bank, _, latest, recent = self._history(state, subject)
        eligible = [row for row in bank.values() if practice_eligible(state, row) and (not question_type or row['questionType'] == question_type)
                    and (not topic or topic in row['knowledgeIds'])]
        eligible.sort(key=lambda row: (row['id'] in recent, row['id'] in latest, latest.get(row['id'], UNKNOWN_TIME), row['id']))
        unique = {}
        for row in eligible:
            unique.setdefault(row['fingerprint'], row)
        chosen = list(unique.values())[:count]
        items = [snapshot_item(row) for row in chosen]
        return {'title': title, 'rules': {'subjectId': subject, 'questionType': question_type, 'topic': topic, 'count': count},
                'items': items, 'missing': count - len(items), 'recentFill': [
                    {'bankId': row['id'], 'lastUsed': latest[row['id']].isoformat() if latest.get(row['id'], UNKNOWN_TIME) > UNKNOWN_TIME else None}
                    for row in chosen if row['id'] in recent]}

    def paper_preview(self, draft):
        snapshot = self.store.snapshot()
        planned = self._paper(snapshot, draft)
        return {**planned, 'digest': digest([snapshot['revision'], draft, planned])}

    def paper_confirm(self, body):
        if body.get('confirmation') != 'CONFIRM_QUESTION_PAPER':
            raise ValueError('请在研途预览中确认保存题组')
        draft = body.get('draft')
        if not isinstance(draft, dict):
            raise ValueError('缺少组卷条件')
        signature = digest([draft, body.get('digest')])
        request = body.get('requestId')
        with self.store.changed:
            snapshot = self.store.snapshot()
            receipt, exists = self._receipt(snapshot['state'], request, 'paper', signature)
            if exists:
                return snapshot
            planned = self._paper(snapshot, draft)
            if body.get('digest') != digest([snapshot['revision'], draft, planned]):
                raise ValueError('题库或组卷历史已变化，请重新预览')
            if not planned['items']:
                raise ValueError('没有可保存的题目')
            files = {file['id']: file for row in planned['items'] for file in row['files']}
            record = {'id': 'auto-paper-' + digest(request)[:40], 'createdAt': self.clock().isoformat(),
                      'title': planned['title'], 'rules': planned['rules'], 'items': planned['items'],
                      'files': list(files.values()), 'recentFill': planned['recentFill']}
            return self.store.apply([upsert('questionSets', record), upsert('questionWorkflowReceipts',
                                    {'id': receipt, 'action': 'paper', 'digest': signature})])
