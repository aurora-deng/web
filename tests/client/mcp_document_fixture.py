"""Synthetic library acceptance through the real native HTTP -> stdio path."""
import json
from pathlib import Path
import tempfile
import time

PREFIX = '/api/local/assistant/mcp'
BODY = 'Synthetic local notes\n合成资料，不含真实记录。\n'
TEXT_SAMPLES = {'notes.txt': BODY,
                'source.md': '# Synthetic source\r\n' + BODY.replace('\n', '\r\n')}


def registry(run, office_resources, fixture_root=None):
    if (set(office_resources) != {'.docx', '.xlsx'} or
            any(not isinstance(value, bytes) or not 1 <= len(value) <= 2 * 1024 * 1024
                for value in office_resources.values())):
        raise ValueError('Use only the two bounded synthetic Office roundtrip artifacts')
    sandbox = run
    if fixture_root is not None:
        selected = Path(fixture_root)
        if (not selected.is_absolute() or selected.is_symlink()
                or getattr(selected, 'is_junction', lambda: False)()
                or not selected.resolve().is_relative_to(Path.cwd().resolve())
                or selected.resolve() == Path.cwd().resolve()):
            raise ValueError('Choose an explicit fixture subdirectory inside the current project workspace')
        selected.mkdir(parents=True, exist_ok=True)
        sandbox = Path(tempfile.mkdtemp(prefix='library-sandbox-', dir=selected))
    library = sandbox / 'synthetic-library'
    library.mkdir()
    # Keep the byte fixture identical on Windows and Linux. The reader must
    # preserve the actual file contents, including the chosen line endings.
    for name, text in TEXT_SAMPLES.items():
        (library / name).write_bytes(text.encode('utf-8'))
    for extension, value in office_resources.items():
        (library / ('generated' + extension)).write_bytes(value)
    (library / 'ignored.bin').write_bytes(b'Synthetic unsupported file')
    nested = library / 'nested'
    nested.mkdir()
    (nested / 'unlisted.txt').write_text('Synthetic nested file', encoding='utf-8')
    (sandbox / 'outside.txt').write_text('OUTSIDE_SYNTHETIC_SENTINEL', encoding='utf-8')
    path = run / 'owned-documents-registry.json'
    path.write_text(json.dumps({'servers': [], 'documentDirectory': str(library.resolve())}), encoding='utf-8')
    expected = {name: (library / name).stat().st_size
                for name in ('notes.txt', 'source.md', 'generated.docx', 'generated.xlsx')}
    return path, expected


def run_checks(session, checked, expected):
    def discover():
        session.call('POST', PREFIX + '/discover', {'server': 'documents', 'confirmed': True})

    def authorize(tool, mode='once'):
        session.call('POST', PREFIX + '/authorize',
                     {'server': 'documents', 'tool': tool, 'confirmed': True, 'mode': mode})

    def preview(tool, arguments):
        return {'server': 'documents', 'tool': tool, 'arguments': arguments}

    def call(tool, arguments, state='completed'):
        draft = session.call('POST', PREFIX + '/preview', preview(tool, arguments))
        confirmation = {'id': draft['id'], 'digest': draft['digest']}
        session.call('POST', PREFIX + '/confirm', confirmation, expected=202)
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            value = session.call('GET', PREFIX + '/tasks/' + draft['id'])
            if value['state'] not in ('running', 'queued'):
                checked(value['state'] == state, 'documents_' + tool + '_' + state)
                return draft['id'], confirmation, value
            time.sleep(.05)
        raise RuntimeError('Synthetic document native receipt timed out')

    discover()
    catalog = next(item for item in session.call('GET', PREFIX)['servers'] if item['id'] == 'documents')
    checked(catalog['connected'] and catalog['trustedBuiltin'] and
            {item['name'] for item in catalog['tools']} == {'list_documents', 'read_document'},
            'actual_owned_document_stdio_discovery')
    session.call('POST', PREFIX + '/preview', preview('list_documents', {}), expected=400)
    checked(True, 'document_listing_requires_explicit_grant')
    authorize('list_documents', 'always')
    session.call('POST', PREFIX + '/preview', preview('read_document', {'name': 'notes.txt'}), expected=400)
    checked(True, 'document_list_grant_does_not_authorize_reading')
    retained = []
    task, _, result = call('list_documents', {})
    retained.append(task)
    files = result['result']['structuredContent']['files']
    checked({item['name']: item['size'] for item in files} == expected,
            'native_library_lists_only_four_approved_root_documents')
    for name in sorted(expected):
        authorize('read_document')
        task, confirmation, result = call('read_document', {'name': name})
        retained.append(task)
        body = result['result']
        text = '\n'.join(item['text'] for item in body['content'] if item['type'] == 'text')
        checked(body['structuredContent'] == {'name': name, 'truncated': False} and 'Synthetic' in text,
                'native_read_' + Path(name).suffix[1:] + '_content_matches')
        if name.endswith(('.txt', '.md')):
            checked(text == TEXT_SAMPLES[name], 'native_read_' + Path(name).suffix[1:] + '_preserves_utf8')
        reply = session.call('POST', PREFIX + '/confirm', confirmation)
        checked(reply['state'] == 'completed', 'document_repeat_confirmation_keeps_completed_receipt')
        session.call('POST', PREFIX + '/preview', preview('read_document', {'name': name}), expected=400)
        checked(True, 'document_once_grant_is_consumed')
    authorize('read_document')
    task, _, result = call('read_document', {'name': '../outside.txt'}, state='failed')
    retained.append(task)
    text = json.dumps(result, ensure_ascii=False)
    checked('OUTSIDE_SYNTHETIC_SENTINEL' not in text and result['result'].get('isError') is True,
            'native_document_traversal_is_rejected_without_outside_contents')
    return retained


def restart_checks(session, checked, retained):
    items = session.call('GET', PREFIX + '/tasks')['items']
    checked(set(retained).issubset({item['id'] for item in items}), 'document_receipts_survive_native_restart')
    session.call('POST', PREFIX + '/discover', {'server': 'documents', 'confirmed': True})
    catalog = next(item for item in session.call('GET', PREFIX)['servers'] if item['id'] == 'documents')
    grants = {item['name']: item['authorized'] for item in catalog['tools']}
    checked(grants == {'list_documents': True, 'read_document': False},
            'only_persistent_trusted_list_grant_returns_after_restart')
    session.call('POST', PREFIX + '/revoke', {'server': 'documents', 'tool': 'list_documents'})
    session.call('POST', PREFIX + '/preview',
                 {'server': 'documents', 'tool': 'list_documents', 'arguments': {}}, expected=400)
    checked(True, 'persistent_document_list_grant_can_be_revoked')
