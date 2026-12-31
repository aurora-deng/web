"""Explicit one-shot public-page stdio check; never retain the public body."""
import argparse
import hashlib
import json
import re
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
URL = 'https://docs.python.org/3/library/json.html'


def summarize(message):
    value = message.get('result', {})
    if value.get('isError') is True:
        raise ValueError('Public page tool reported failure')
    data = value.get('structuredContent', {})
    policy = data.get('policy', {})
    if (data.get('source_url') != URL or not isinstance(data.get('text'), str) or not data['text']
            or len(data['text']) > 20000 or policy.get('robots_checked') is not True
            or policy.get('training_approved') is not False):
        raise ValueError('Public page receipt differs from approved scope')
    return {'passed': True, 'source': URL, 'textCharacters': len(data['text']),
            'textSha256': hashlib.sha256(data['text'].encode()).hexdigest(),
            'robotsChecked': True, 'trainingApproved': False, 'bodyRetained': False}


def failure_category(message):
    result = message.get('result', {})
    if result.get('isError') is not True: return {'kind': 'invalid-tool-receipt'}
    text = '\n'.join(item.get('text', '') for item in result.get('content', []) if item.get('type') == 'text')
    if 'robots.txt' in text: return {'kind': 'robots-not-approved'}
    status = re.search(r'页面状态 ([1-5][0-9]{2})', text)
    if status: return {'kind': 'page-http-failure', 'httpStatus': int(status[1])}
    return {'kind': 'tool-execution-failure'}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--builtin', required=True, type=Path)
    parser.add_argument('--ack-python-json-page', action='store_true')
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args(argv)
    if not args.ack_python_json_page:
        parser.error('Explicit approval of the fixed Python JSON page is required')
    runtime = args.builtin.resolve()
    expected = ROOT / 'build-client/fresh-extraction/mcp-runtime/builtin_server.py'
    if runtime != expected.resolve() or not runtime.is_file() or args.output.exists() or not args.output.resolve().is_relative_to(ROOT):
        parser.error('Use the exact isolated candidate runtime and a new project result file')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    marker = args.output.with_suffix('.attempted')
    with marker.open('x', encoding='ascii') as stream: stream.write('one-dispatch-only\n')
    report = {'passed': False, 'attempted': True, 'source': URL, 'bodyRetained': False,
              'revision': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
              'builtinSha256': hashlib.sha256(runtime.read_bytes()).hexdigest(), 'nativeHttpTested': False}
    report['safeFetchSha256'] = hashlib.sha256(runtime.with_name('safe_fetch.py').read_bytes()).hexdigest()
    requests = [
        {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-11-25', 'capabilities': {}, 'clientInfo': {'name': 'owned-one-shot', 'version': '1'}}},
        {'jsonrpc': '2.0', 'method': 'notifications/initialized'},
        {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': 'collect_public_page',
            'arguments': {'url': URL, 'approvedHost': 'docs.python.org', 'acknowledged': True, 'engine': 'builtin'}}}]
    start = time.monotonic()
    try:
        result = subprocess.run([sys.executable, '-I', '-B', str(runtime), 'public-page'],
                                input=b''.join((json.dumps(item)+'\n').encode() for item in requests),
                                capture_output=True, timeout=30, check=False)
        if result.returncode or len(result.stdout) > 1024**2:
            raise RuntimeError('One-shot public page process failed or exceeded its response budget')
        replies = [json.loads(line) for line in result.stdout.splitlines()]
        calls = [item for item in replies if item.get('id') == 2]
        if len(calls) != 1: raise ValueError('Expected exactly one tool receipt')
        if calls[0].get('result', {}).get('isError') is True:
            report['toolFailure'] = failure_category(calls[0])
        report.update(summarize(calls[0]))
    except Exception as error:
        report['failure'] = type(error).__name__
    finally:
        report['milliseconds'] = round((time.monotonic()-start)*1000)
        args.output.write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
        print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__': sys.exit(main())
