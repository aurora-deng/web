"""Acquire the single reviewed Playwright SDK only in an ephemeral Windows job."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tarfile
import time
import urllib.error
import urllib.request

from hosted_windows import safe_relative, write_member

ROOT = Path(__file__).resolve().parents[2]
VERSION = '1.66.1'
URL = 'https://registry.npmjs.org/playwright-core/-/playwright-core-1.66.1.tgz'
DIGEST = 'lP5efAl+gYWinAxY57w9Nmrx84KG5xTxwNkMp+wygEFVXHLLjSIoVqRqW0DgJlLcTdr4qOKjyiyMb3tLHxJBAg=='
MAX_DOWNLOAD = 8 * 1024**2
MAX_EXTRACTED = 16 * 1024**2
EXPECTED_BYTES = 14151675
EXPECTED_FILES = 125


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        return None


def download(destination, opener=None):
    opener = opener or urllib.request.build_opener(NoRedirect()).open
    digest, size, started = hashlib.sha512(), 0, time.monotonic()
    with opener(URL, timeout=30) as reply:
        if reply.geturl() != URL:
            raise ValueError('SDK redirect refused')
        length = reply.headers.get('Content-Length')
        if length is not None and (not length.isdecimal() or not 0 < int(length) <= MAX_DOWNLOAD):
            raise ValueError('SDK response exceeds download budget')
        with Path(destination).open('xb') as output:
            while data := reply.read(min(65536, MAX_DOWNLOAD - size + 1)):
                size += len(data)
                if size > MAX_DOWNLOAD or time.monotonic() - started > 240:
                    raise ValueError('SDK download budget exceeded')
                digest.update(data)
                output.write(data)
    if not size or base64.b64encode(digest.digest()).decode('ascii') != DIGEST:
        raise ValueError('SDK digest mismatch; extraction refused')
    return {'version': VERSION, 'bytes': size, 'sha512': DIGEST, 'verified': True}


def extract(archive, destination):
    tally = {'names': set(), 'bytes': 0}
    started, entries = time.monotonic(), 0
    with tarfile.open(archive, 'r:gz') as package:
        for item in package:
            entries += 1
            if entries > 256 or time.monotonic() - started > 60:
                raise ValueError('SDK extraction entry/time budget exceeded')
            relative = safe_relative(item.name.rstrip('/'))
            if relative.parts[0] != 'package' or item.issym() or item.islnk():
                raise ValueError('SDK root or linked entry refused')
            if item.isdir():
                continue
            if not item.isfile() or len(relative.parts) < 2 or len(tally['names']) >= EXPECTED_FILES:
                raise ValueError('SDK special entry or file budget refused')
            with package.extractfile(item) as source:
                write_member(destination, '/'.join(relative.parts[1:]), item.size, source, tally, MAX_EXTRACTED)
    if tally['bytes'] != EXPECTED_BYTES or len(tally['names']) != EXPECTED_FILES:
        raise ValueError('SDK file set differs from reviewed metadata')
    metadata = json.loads((destination / 'package.json').read_text(encoding='utf-8'))
    if (metadata.get('name') != 'playwright-core' or metadata.get('version') != VERSION
            or metadata.get('license') != 'Apache-2.0'
            or any(metadata.get(key) for key in ('scripts', 'dependencies', 'optionalDependencies', 'bundledDependencies'))
            or not all((destination / name).is_file() for name in ('index.js', 'LICENSE', 'NOTICE'))):
        raise ValueError('SDK metadata, dependencies or license differs from approved scope')
    return {'files': len(tally['names']), 'bytes': tally['bytes'], 'license': 'Apache-2.0'}


def provision(progress):
    progress['phase'] = 'host-guard'
    if (os.name != 'nt' or os.environ.get('GITHUB_ACTIONS') != 'true'
            or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted'):
        raise RuntimeError('SDK acquisition requires ephemeral GitHub-hosted Windows')
    output = os.environ.get('GITHUB_ENV')
    if not output or shutil.disk_usage(ROOT).free < 8 * 1024**3:
        raise RuntimeError('Job environment or approved free space is unavailable')
    destination = ROOT / 'build-client/hosted-inspection-sdk'
    destination.mkdir(parents=True, exist_ok=False)
    progress['phase'] = 'sdk-download'
    archive = destination / 'playwright-core.tgz'
    receipt = download(archive)
    progress['phase'] = 'sdk-extract'
    module = destination / 'package'
    module.mkdir()
    receipt['extraction'] = extract(archive, module)
    with open(output, 'a', encoding='utf-8') as stream:
        stream.write('NEBULA_CI_INSPECTION_MODULE=' + str(module / 'index.js') + '\n')
    return receipt


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--acquire-approved', action='store_true')
    args = parser.parse_args(argv)
    if not args.acquire_approved:
        parser.error('Explicit --acquire-approved is required')
    output = ROOT / 'build-client/hosted-inspection-sdk.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'schema': 1, 'passed': False, 'runnerOnly': True, 'installersExecuted': False,
              'browserDownloaded': False, 'revision': os.environ.get('GITHUB_SHA')}
    try:
        report['package'] = provision(report)
        report.update(passed=True, phase='verified-sdk-only')
    except Exception as error:
        report['failure'] = {'kind': type(error).__name__}
        if isinstance(error, urllib.error.HTTPError):
            report['failure']['httpStatus'] = error.code
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    sys.exit(main())
