"""Bind a Windows build receipt to the tested executable and staged runtime.

Receipts are integrity evidence, not a publisher signature or device acceptance.
Only explicit project runtime paths are inventoried; private state is excluded.
"""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import shutil
import os

from run_desktop import RUNTIME_FILES

ROOT = Path(__file__).resolve().parents[2]
EXTENSION_FILES = ('manifest.json', 'bootstrap.js', 'legacy.js', 'package.json',
                   'native-channel.html', 'native-channel.js', 'catalog.js')
FRONTEND_SUFFIXES = {'.html', '.css', '.js', '.json', '.svg', '.webp', '.png', '.jpg', '.jpeg',
                     '.woff', '.woff2', '.txt', '.ttf', '.pfb', '.bcmap', '.icc', '.wasm'}
CONTRACTS = frozenset(('storage', 'storage_pointer', 'storage_view', 'redaction', 'private_data',
    'loopback_policy', 'action', 'speech', 'browser_policy', 'recruitment_snapshot',
    'recruitment_catalog', 'browser_profile_path', 'recruitment_approval', 'mcp_governance'))
DESKTOP_GATES = ['desktop-contracts', 'archive-integrity', 'fresh-extraction', 'desktop-lifecycle']


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def client_version():
    text = (ROOT / 'client/companion/ClientVersion/ClientVersion.h').read_text(encoding='utf-8')
    return re.search(r'#define NEBULA_CLIENT_VERSION "([0-9]+\.[0-9]+\.[0-9]+(?:-rc\.[1-9][0-9]*)?)"', text)[1]


def source_identity():
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=ROOT, text=True, encoding='utf-8').strip()
    return {'revision': git('rev-parse', 'HEAD'),
            'clean': not bool(git('status', '--porcelain', '--untracked-files=normal'))}


def freeze_frontend(stage):
    """Copy tracked public assets into an unused stage, never private control UI."""
    target = Path(stage) / 'frontend/phase11'
    if target.exists():
        raise ValueError('Frozen frontend already exists; choose a fresh candidate stage.')
    tracked = subprocess.check_output(['git', 'ls-files', '-z', 'frontend/phase11'], cwd=ROOT).decode('utf-8').split('\0')
    for name in filter(None, tracked):
        relative = Path(name)
        if ('agent-control' in relative.parts or any(part.startswith('.') for part in relative.parts)
                or '.local.' in relative.name):
            continue
        if relative.suffix not in FRONTEND_SUFFIXES and not relative.name.startswith('LICENSE'):
            continue
        source = ROOT / relative
        if source.is_symlink() or not source.resolve().is_relative_to(ROOT):
            raise ValueError('Linked frontend source rejected.')
        destination = Path(stage) / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)


def runtime_files(stage, binary):
    stage, binary = Path(stage).resolve(), Path(binary).resolve()
    if binary.parent != stage:
        raise ValueError('Executable must be inside the staged runtime directory.')
    files = {}
    def add(name, source):
        if source.is_symlink() or getattr(source, 'is_junction', lambda: False)() or not source.is_file():
            raise ValueError('Missing or linked release resource: ' + name)
        if not source.resolve().is_relative_to(stage):
            raise ValueError('Release resource escapes the staged directory.')
        files[name] = source.read_bytes()
    add('nebula_companion.exe', binary)
    for name in ('run_desktop.py', 'WebView2Loader.dll', 'WebView2-LICENSE.txt', 'ocr_attachment.ps1'):
        add(name, stage / name)
    for name in RUNTIME_FILES:
        add('mcp-runtime/' + name, stage / 'mcp-runtime' / name)
    for name in ('GCC-COPYING.RUNTIME', 'GCC-COPYING3', 'SOURCE.json'):
        add('runtime-licenses/' + name, stage / 'runtime-licenses' / name)
    add('browser-runtime/BossAdapter.js', stage / 'browser-runtime/BossAdapter.js')
    for name in EXTENSION_FILES:
        add('browser-runtime/RecruitmentExtension/' + name, stage / 'browser-runtime/RecruitmentExtension' / name)
    for source in sorted((stage / 'frontend/phase11').rglob('*')):
        if source.is_symlink() or getattr(source, 'is_junction', lambda: False)():
            raise ValueError('Linked directory or file is not a release resource.')
        relative = source.relative_to(stage)
        if any(part.startswith('.') or part in {'private', 'credentials', 'profiles', 'logs', 'agent-control'}
               for part in relative.parts) or '.local.' in source.name:
            raise ValueError('Private or hidden resource is not allowed in the frontend package.')
        if source.is_dir():
            continue
        if source.suffix not in FRONTEND_SUFFIXES and not source.name.startswith('LICENSE'):
            raise ValueError('Unexpected frontend release resource: ' + relative.as_posix())
        add(relative.as_posix(), source)
    for required in ('index.html', 'asset-manifest.json'):
        if 'frontend/phase11/' + required not in files:
            raise ValueError('Frozen frontend is incomplete.')
    return files


def privacy_check(files):
    for name, body in files.items():
        for text in (body.decode('utf-8', errors='ignore'), body.decode('utf-16-le', errors='ignore')):
            if re.search(r'[A-Za-z]:[\\/]Users[\\/]|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----', text, re.I):
                raise ValueError('A local user path or private key remains in release resource: ' + name)


def create_receipt(stage, binary, before, validation, compiler_version, webview_version):
    after = source_identity()
    files = runtime_files(stage, binary)
    privacy_check(files)
    tests = validation.get('tests', [])
    return {'schema': 1, 'revision': before['revision'], 'version': client_version(),
            'passed': validation.get('passed') is True and before == after and before['clean'],
            'platform': 'windows-x64', 'sourceClean': before['clean'] and after['clean'],
            'sourceUnchanged': before == after, 'configuration': validation['configuration'],
            'compilerVersion': compiler_version, 'pythonVersion': validation['python'],
            'boostVersion': validation['boost'], 'webviewSdkVersion': webview_version,
            'runnerEnvironment': os.environ.get('RUNNER_ENVIRONMENT', 'local'),
            'contracts': [{'name': row['name'], 'passed': row['passed']} for row in tests],
            'contractsPassed': validation.get('passed') is True,
            'frontendVersion': json.loads(files['frontend/phase11/asset-manifest.json'])['version'],
            'extensionVersion': json.loads(files['browser-runtime/RecruitmentExtension/manifest.json'])['version'],
            'files': {name: sha256(body) for name, body in sorted(files.items())},
            'physicalMediaTested': False, 'externalRecruitmentTested': False}


def validate_receipt(receipt, files, revision):
    rows = receipt.get('contracts', [])
    if (receipt.get('schema') != 1 or receipt.get('revision') != revision
            or receipt.get('platform') != 'windows-x64' or receipt.get('configuration') != 'release'
            or receipt.get('sourceClean') is not True or receipt.get('sourceUnchanged') is not True
            or receipt.get('contractsPassed') is not True or not isinstance(rows, list)
            or any(not isinstance(row, dict) or row.get('passed') is not True for row in rows)
            or len(rows) != len(CONTRACTS) or {row.get('name') for row in rows} != CONTRACTS):
        raise ValueError('Build receipt lacks clean, unchanged source or complete passed contracts.')
    if receipt.get('files') != {name: sha256(body) for name, body in sorted(files.items())}:
        raise ValueError('Staged runtime differs from the tested build receipt.')
    if (receipt.get('frontendVersion') != json.loads(files['frontend/phase11/asset-manifest.json'])['version']
            or receipt.get('extensionVersion') != json.loads(files['browser-runtime/RecruitmentExtension/manifest.json'])['version']):
        raise ValueError('Build receipt resource versions differ from the staged runtime.')
