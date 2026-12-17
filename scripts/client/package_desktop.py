"""Package only reviewed Windows runtime files; never include private state."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED

from run_desktop import RUNTIME_FILES

ROOT = Path(__file__).resolve().parents[2]
EXTENSION_FILES = ('manifest.json', 'bootstrap.js', 'legacy.js', 'package.json',
                   'native-channel.html', 'native-channel.js', 'catalog.js')
FRONTEND_SUFFIXES = {'.html', '.css', '.js', '.json', '.svg', '.webp', '.png', '.jpg', '.jpeg',
                     '.woff', '.woff2', '.txt', '.ttf', '.pfb', '.bcmap', '.icc', '.wasm'}


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def package(stage, binary, output, revision):
    stage = stage.resolve()
    binary = binary.resolve()
    if not re.fullmatch(r'[0-9a-f]{40}', revision) or binary.parent != stage:
        raise ValueError('Package needs a reviewed staged executable and a full commit revision.')
    version = re.search(r'#define NEBULA_CLIENT_VERSION "([0-9.]+)"',
                        (ROOT / 'client/companion/ClientVersion/ClientVersion.h').read_text(encoding='utf-8'))[1]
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
    frontend = stage / 'frontend/phase11'
    for source in sorted(frontend.rglob('*')):
        if source.is_dir():
            if source.is_symlink() or getattr(source, 'is_junction', lambda: False)():
                raise ValueError('Linked directory is not a release resource.')
            continue
        relative = source.relative_to(stage)
        if any(part.startswith('.') or part in {'private', 'credentials', 'profiles', 'logs'} for part in relative.parts) or '.local.' in source.name:
            raise ValueError('Private or hidden resource is not allowed in the frontend package.')
        if source.suffix not in FRONTEND_SUFFIXES and not source.name.startswith('LICENSE'):
            raise ValueError('Unexpected frontend release resource: ' + relative.as_posix())
        add(relative.as_posix(), source)
    files['README.md'] = (ROOT / 'docs/function3/companion-portable.md').read_bytes()
    files['LICENSE'] = (ROOT / 'LICENSE').read_bytes()
    # Both UTF-8/ASCII and UTF-16 compiler strings are checked before upload.
    for name, body in files.items():
        for text in (body.decode('utf-8', errors='ignore'), body.decode('utf-16-le', errors='ignore')):
            if re.search(r'[A-Za-z]:[\\/]Users[\\/]', text, re.IGNORECASE):
                raise ValueError('A local user path remains in release resource: ' + name)
    manifest = {'schema': 1, 'version': version, 'revision': revision, 'platform': 'windows-x64',
                'protocolVersion': 1, 'signed': False,
                'frontendVersion': json.loads(files['frontend/phase11/asset-manifest.json'])['version'],
                'extensionVersion': json.loads(files['browser-runtime/RecruitmentExtension/manifest.json'])['version'],
                'files': {name: sha256(body) for name, body in sorted(files.items())}}
    files['release-manifest.json'] = (json.dumps(manifest, indent=2, ensure_ascii=False) + '\n').encode('utf-8')
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise ValueError('Release archive already exists; choose a fresh output filename.')
    with ZipFile(output, 'x', compression=ZIP_DEFLATED) as archive:
        for name, body in sorted(files.items()):
            archive.writestr(name, body)
    with ZipFile(output) as archive:
        if archive.testzip() is not None or set(archive.namelist()) != set(files):
            raise ValueError('Release archive integrity check failed.')
        for name, digest in manifest['files'].items():
            if sha256(archive.read(name)) != digest:
                raise ValueError('Release archive hash mismatch.')
    return {'version': version, 'revision': revision, 'files': len(files),
            'sha256': sha256(output.read_bytes()), 'bytes': output.stat().st_size,
            'privateStateIncluded': False, 'verified': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--staged', required=True, type=Path)
    parser.add_argument('--binary', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--revision', required=True)
    args = parser.parse_args()
    print(json.dumps(package(args.staged, args.binary, args.output, args.revision)))


if __name__ == '__main__':
    main()
