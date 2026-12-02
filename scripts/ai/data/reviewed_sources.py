"""Prepare a local preview from manually reviewed public source summaries."""

import argparse
from datetime import datetime
import hashlib
import ipaddress
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import unquote, urlsplit, urlunsplit


MAX_BYTES = 2 * 1024 * 1024
MAX_ENTRIES = 100
SHA256 = re.compile(r'[a-f0-9]{64}')
CONTACT = re.compile(r'[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[0-9Xx](?!\w)')


def field(entry, name, limit):
    value = entry.get(name)
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError(f'无效的来源字段 {name}')
    return value.strip()


def reviewed_source(entry):
    url = urlsplit(field(entry, 'source_url', 2048))
    if (url.scheme != 'https' or not url.hostname or '.' not in url.hostname or url.username or url.password
            or url.port not in (None, 443) or url.query or url.fragment):
        raise ValueError('来源需要不含参数、凭据和片段的公开 HTTPS 链接')
    host = url.hostname.encode('idna').decode('ascii').lower().rstrip('.')
    if not all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in host.split('.')):
        raise ValueError('来源需要公开域名')
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if host.rsplit('.', 1)[-1] in {'localhost', 'local', 'internal'}:
            raise ValueError('来源需要公开域名') from None
    else:
        raise ValueError('来源需要公开域名')
    if CONTACT.search(unicodedata.normalize('NFKC', unquote(url.path))):
        raise ValueError('来源链接含个人信息，请先核对可公开的来源地址')
    digest = field(entry, 'source_sha256', 64)
    if not SHA256.fullmatch(digest):
        raise ValueError('来源缺少 SHA-256 摘要')
    reviewed = field(entry, 'reviewed_at', 40)
    try:
        timestamp = datetime.fromisoformat(reviewed.replace('Z', '+00:00'))
    except ValueError as error:
        raise ValueError('许可核对时间格式无效') from error
    if timestamp.tzinfo is None:
        raise ValueError('许可核对时间需要包含时区')
    license_name = field(entry, 'license', 120)
    permit = field(entry, 'permission_ref', 120)
    if CONTACT.search(unicodedata.normalize('NFKC', license_name + ' ' + permit)):
        raise ValueError('许可记录需要去除个人联系方式和证件号码')
    return {'url':urlunsplit(('https', host, url.path or '/', '', '')), 'sha256':digest,
            'license':license_name, 'permission_ref':permit, 'reviewed_at':reviewed}


def preview(entries):
    if not isinstance(entries, list) or not 1 <= len(entries) <= MAX_ENTRIES:
        raise ValueError('每批应含 1 至 100 个已人工核对的来源')
    documents = {}
    for index, entry in enumerate(entries, 1):
        if not isinstance(entry, dict) or entry.get('rag_allowed') is not True:
            raise ValueError(f'第 {index} 条缺少明确的 RAG 使用许可')
        source = reviewed_source(entry)
        summary = unicodedata.normalize('NFKC', field(entry, 'summary', 4000))
        title = unicodedata.normalize('NFKC', field(entry, 'title', 120))
        if CONTACT.search(summary + ' ' + title):
            raise ValueError(f'第 {index} 条包含联系方式或证件号码，请先脱敏')
        key = hashlib.sha256(' '.join(summary.split()).casefold().encode('utf-8')).hexdigest()
        item = documents.setdefault(key, {'summary_sha256':key, 'title':title, 'summary':summary, 'sources':[]})
        if source not in item['sources']:
            item['sources'].append(source)
    return {'version':1, 'state':'preview', 'training_approved':False, 'input_count':len(entries),
            'documents':list(documents.values())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('reviewed', type=Path, help='人工整理的来源与许可 JSON 文件')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    try:
        with args.reviewed.open('rb') as stream:
            payload = stream.read(MAX_BYTES + 1)
        if len(payload) > MAX_BYTES:
            raise ValueError('来源清单超过 2 MiB')
        result = preview(json.loads(payload.decode('utf-8-sig')))
        with args.output.open('x', encoding='utf-8') as stream:
            json.dump(result, stream, ensure_ascii=False, indent=2)
            stream.write('\n')
    except (OSError, ValueError) as error:
        parser.exit(1, f'{error}\n')
    print(f'已生成 {len(result["documents"])} 条待入库预览')


if __name__ == '__main__':
    main()
