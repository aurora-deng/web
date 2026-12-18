"""Acquire only the approved SDK archives on an ephemeral Windows hosted runner.

No installers, archive scripts, models, machine-wide settings or runtimes run.
Only package metadata is reported; local absolute paths are not printed.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import struct
import sys
import tarfile
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
HOSTS = {'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com',
         'api.nuget.org', 'globalcdn.nuget.org'}
PINS = {
    'boost': ('1.92.0', 'sha256', 'e2a814b3a158ab482c7a3d330f8bf5a7a8423d258a4e2fb396996e00fcee2111',
              73484649, 'https://github.com/boostorg/boost/releases/download/boost-1.92.0/boost-1.92.0-b2-nodocs.tar.gz'),
    'webview2': ('1.0.4370.26', 'sha512-base64',
                 '6y+vmgBDP/1YeSZiQt9JRSj3w5ffdiL/uu/SwIQ3hSgyvqcnRGunhOvwGGG5WOrDp150G6MP8JjRG8AtW5FZ5w==',
                 9829410, 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4370.26/microsoft.web.webview2.1.0.4370.26.nupkg')
}


def load_lock(path):
    lock = json.loads(Path(path).read_text(encoding='utf-8'))
    if (lock.get('schemaVersion') != 1 or lock.get('runner') != 'windows-2025'
            or lock.get('approvedAt') != '2026-12-18' or lock.get('minimumFreeBytes') != 8 * 1024**3
            or lock.get('maximumIncrementalBytes') != 3 * 1024**3 or set(lock.get('packages', {})) != set(PINS)):
        raise ValueError('Dependency lock differs from the approved Windows scope.')
    for name, row in lock['packages'].items():
        if tuple(row.get(key) for key in ('version', 'algorithm', 'digest', 'bytes', 'url')) != PINS[name]:
            raise ValueError('An approved dependency version, source, size or digest changed.')
        bound = 900 * 1024**2 if name == 'boost' else 256 * 1024**2
        if row.get('maximumExtractedBytes') != bound or not row.get('license'):
            raise ValueError('Dependency extraction budget or license record is missing.')
    return lock


def approved_url(url):
    parsed = urllib.parse.urlsplit(url)
    if (parsed.scheme != 'https' or parsed.hostname not in HOSTS or parsed.port not in (None, 443)
            or parsed.username or parsed.password):
        raise ValueError('SDK redirect left the approved HTTPS sources.')
    return url


class ApprovedRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        approved_url(new_url)
        return super().redirect_request(request, fp, code, message, headers, new_url)


def download(row, destination, opener=None):
    approved_url(row['url'])
    if Path(destination).exists():
        raise ValueError('SDK archive already exists; choose a fresh task directory.')
    opener = opener or urllib.request.build_opener(ApprovedRedirect()).open
    algorithm = 'sha512' if row['algorithm'] == 'sha512-base64' else 'sha256'
    digest, count, started = hashlib.new(algorithm), 0, time.monotonic()
    with opener(row['url'], timeout=30) as reply, Path(destination).open('xb') as output:
        approved_url(reply.geturl())
        length = reply.headers.get('Content-Length')
        if length is not None and int(length) != row['bytes']:
            raise ValueError('SDK response size differs from the approved archive.')
        while chunk := reply.read(min(1024**2, row['bytes'] - count + 1)):
            count += len(chunk)
            if count > row['bytes'] or time.monotonic() - started > 240:
                raise ValueError('SDK download exceeded its approved size or time budget.')
            digest.update(chunk)
            output.write(chunk)
    actual = base64.b64encode(digest.digest()).decode('ascii') if algorithm == 'sha512' else digest.hexdigest()
    if count != row['bytes'] or actual != row['digest']:
        raise ValueError('SDK archive digest or size mismatch; nothing extracted.')
    return {'version': row['version'], 'bytes': count, 'algorithm': row['algorithm'],
            'digest': actual, 'verified': True, 'license': row['license']}


def safe_relative(name):
    path = PurePosixPath(name)
    if (not name or path.is_absolute() or path.as_posix() != name
            or re.search(r'[\\:\x00-\x1f]', name)
            or any(part in ('', '.', '..') or part.endswith((' ', '.'))
                   or re.fullmatch(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', part, re.I)
                   for part in path.parts)):
        raise ValueError('Unsafe SDK archive path.')
    return path


def write_member(destination, name, size, source, tally, budget):
    relative = safe_relative(name)
    key = str(relative).casefold()
    if key in tally['names'] or size < 0 or tally['bytes'] + size > budget or len(tally['names']) >= 60000:
        raise ValueError('SDK archive exceeds extraction bounds or duplicates a Windows filename.')
    tally['names'].add(key)
    target = destination.joinpath(*relative.parts)
    target.parent.mkdir(parents=True, exist_ok=True)
    copied = 0
    with target.open('xb') as output:
        while chunk := source.read(min(1024**2, size - copied + 1)):
            copied += len(chunk)
            if copied > size:
                raise ValueError('SDK archive member exceeds its declared size.')
            output.write(chunk)
    if copied != size:
        raise ValueError('SDK archive member is truncated.')
    tally['bytes'] += size


def extract_boost(archive, destination, budget):
    tally = {'names': set(), 'bytes': 0}
    with tarfile.open(archive, 'r:gz') as source:
        for member in source:
            name = member.name.rstrip('/')
            path = safe_relative(name)
            if path.parts[0] not in ('boost_1_92_0', 'boost-1.92.0'):
                raise ValueError('Unexpected Boost archive root.')
            relative = '/'.join(path.parts[1:])
            if not (relative.startswith('boost/') or relative == 'LICENSE_1_0.txt'):
                continue
            if member.isdir():
                continue
            if not member.isfile():
                raise ValueError('Linked or special Boost header rejected.')
            with source.extractfile(member) as data:
                write_member(destination, relative, member.size, data, tally, budget)
    return {'files': len(tally['names']), 'bytes': tally['bytes']}


def extract_webview(archive, destination, budget):
    tally = {'names': set(), 'bytes': 0}
    exact = {'LICENSE.txt', 'Microsoft.Web.WebView2.nuspec', 'build/native/x64/WebView2Loader.dll'}
    with ZipFile(archive) as source:
        for member in source.infolist():
            name = member.filename.rstrip('/')
            safe_relative(name)
            if member.is_dir():
                continue
            if name not in exact and not (name.startswith('build/native/include/') and name.endswith('.h')):
                continue
            if member.flag_bits & 1 or ((member.external_attr >> 16) & 0o170000) == 0o120000:
                raise ValueError('Encrypted or linked SDK member rejected.')
            with source.open(member) as data:
                write_member(destination, name, member.file_size, data, tally, budget)
    return {'files': len(tally['names']), 'bytes': tally['bytes']}


def validate_sdk(roots):
    boost, sdk = roots['boost'], roots['webview2']
    if (not (boost / 'boost/beast.hpp').is_file() or not (boost / 'LICENSE_1_0.txt').is_file()
            or '#define BOOST_VERSION 109200' not in (boost / 'boost/version.hpp').read_text(encoding='utf-8')):
        raise ValueError('Extracted Boost headers are incomplete or not version 1.92.0.')
    metadata = ET.parse(sdk / 'Microsoft.Web.WebView2.nuspec')
    version = next((node.text for node in metadata.iter() if node.tag.rsplit('}', 1)[-1] == 'version'), None)
    if version != '1.0.4370.26' or not all((sdk / path).is_file() for path in
            ('LICENSE.txt', 'build/native/include/WebView2.h', 'build/native/include/WebView2EnvironmentOptions.h')):
        raise ValueError('Extracted WebView2 SDK is incomplete or has a different version.')
    body = (sdk / 'build/native/x64/WebView2Loader.dll').read_bytes()
    offset = struct.unpack_from('<I', body, 60)[0] if len(body) >= 64 else len(body)
    if (body[:2] != b'MZ' or offset > len(body) - 6 or body[offset:offset+4] != b'PE\x00\x00'
            or struct.unpack_from('<H', body, offset+4)[0] != 0x8664):
        raise ValueError('WebView2 loader is not a Windows x64 PE file.')


def provision(lock, progress=None):
    progress = {} if progress is None else progress
    progress['phase'] = 'host-guard'
    if os.name != 'nt' or os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
        raise RuntimeError('SDK acquisition requires an ephemeral GitHub-hosted Windows runner.')
    if not os.environ.get('GITHUB_ENV'):
        raise RuntimeError('Missing job environment output; no SDKs downloaded.')
    free = shutil.disk_usage(ROOT).free
    if free < lock['minimumFreeBytes']:
        raise RuntimeError('At least 8 GiB workspace free space is required.')
    destination = ROOT / 'build-client/hosted-deps'
    destination.mkdir(parents=True, exist_ok=False)
    report, roots = {}, {}
    for name, row in lock['packages'].items():
        progress['phase'] = 'download-' + name
        archive = destination / (name + '.archive')
        report[name] = download(row, archive)
        target = destination / name
        target.mkdir()
        progress['phase'] = 'extract-' + name
        extraction = extract_boost if name == 'boost' else extract_webview
        report[name]['extraction'] = extraction(archive, target, row['maximumExtractedBytes'])
        roots[name] = target
        if free - shutil.disk_usage(ROOT).free > lock['maximumIncrementalBytes']:
            raise RuntimeError('Windows job exceeded its approved incremental storage budget.')
    progress['phase'] = 'validate-sdk-files'
    validate_sdk(roots)
    with open(os.environ['GITHUB_ENV'], 'a', encoding='utf-8') as stream:
        stream.write('WEB_CI_BOOST_ROOT=' + str(roots['boost']) + '\n')
        stream.write('WEB_CI_WEBVIEW2_SDK_ROOT=' + str(roots['webview2']) + '\n')
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--acquire-approved', action='store_true')
    args = parser.parse_args()
    if not args.acquire_approved:
        parser.error('Explicit --acquire-approved is required.')
    output = ROOT / 'build-client/hosted-dependencies.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'schema': 1, 'passed': False, 'runnerOnly': True, 'installersExecuted': False,
              'runtimeInstalled': False, 'revision': os.environ.get('GITHUB_SHA')}
    try:
        report['packages'] = provision(load_lock(ROOT / '.github/hosted-windows-dependencies.json'), progress=report)
        report['phase'] = 'verified-sdk-archives-only'
        report['passed'] = True
    except Exception as error:
        report['failure'] = str(error) if isinstance(error, (ValueError, RuntimeError)) else type(error).__name__
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
