"""Package only reviewed Windows runtime files; never include private state."""
import argparse
import json
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED

from desktop_identity import (ROOT, EXTENSION_FILES, FRONTEND_SUFFIXES, client_version,
                              runtime_files, privacy_check, sha256, validate_receipt, source_identity)
from run_desktop import RUNTIME_FILES


def package(stage, binary, output, revision, receipt=None):
    if not re.fullmatch(r'[0-9a-f]{40}', revision):
        raise ValueError('Package needs a full commit revision.')
    version = client_version()
    files = runtime_files(stage, binary)
    privacy_check(files)
    if receipt is not None:
        validate_receipt(receipt, files, revision)
        if receipt.get('version') != version:
            raise ValueError('Build receipt client version differs from the selected release.')
    files['README.md'] = (ROOT / 'docs/function3/companion-portable.md').read_bytes()
    files['LICENSE'] = (ROOT / 'LICENSE').read_bytes()
    privacy_check(files)
    manifest = {'schema': 2 if receipt is not None else 1, 'version': version, 'revision': revision, 'platform': 'windows-x64',
                'protocolVersion': 1, 'signed': False,
                'frontendVersion': json.loads(files['frontend/phase11/asset-manifest.json'])['version'],
                'extensionVersion': json.loads(files['browser-runtime/RecruitmentExtension/manifest.json'])['version'],
                'files': {name: sha256(body) for name, body in sorted(files.items())}}
    if receipt is not None:
        files['build-receipt.json'] = (json.dumps(receipt, indent=2) + '\n').encode('utf-8')
        manifest['files']['build-receipt.json'] = sha256(files['build-receipt.json'])
        manifest.update(targetPlatform='windows-x64', declaredCapabilities=['windows-portable'],
                        requiredGates=['desktop-contracts', 'archive-integrity', 'fresh-extraction'],
                        runtimeRequirements={'python': '>=3.11', 'webview2Runtime': 'installed',
                                             'backend': 'configured HTTPS service'},
                        unverifiedCapabilities=['physical-media', 'cross-device-media', 'boss-live-delivery',
                                                'all-mcp-tools', 'native-model-quality'],
                        evidence={'build': 'build-receipt.json'})
    files['release-manifest.json'] = (json.dumps(manifest, indent=2, ensure_ascii=False) + '\n').encode('utf-8')
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise ValueError('Release archive already exists; choose a fresh output filename.')
    checksum = output.with_suffix(output.suffix + '.sha256')
    if checksum.exists():
        raise ValueError('Release checksum already exists; choose a fresh output filename.')
    with ZipFile(output, 'x', compression=ZIP_DEFLATED) as archive:
        for name, body in sorted(files.items()):
            archive.writestr(name, body)
    with ZipFile(output) as archive:
        if archive.testzip() is not None or set(archive.namelist()) != set(files):
            raise ValueError('Release archive integrity check failed.')
        for name, digest in manifest['files'].items():
            if sha256(archive.read(name)) != digest:
                raise ValueError('Release archive hash mismatch.')
    digest = sha256(output.read_bytes())
    with checksum.open('x', encoding='ascii') as stream:
        stream.write(digest + '  ' + output.name + '\n')
    return {'version': version, 'revision': revision, 'files': len(files),
            'sha256': digest, 'bytes': output.stat().st_size,
            'privateStateIncluded': False, 'verified': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--staged', required=True, type=Path)
    parser.add_argument('--binary', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--revision', required=True)
    parser.add_argument('--build-receipt', type=Path, required=True)
    args = parser.parse_args()
    identity = source_identity()
    if identity['revision'] != args.revision or not identity['clean']:
        parser.error('Packaging requires the selected clean source checkout; existing packages are preserved.')
    print(json.dumps(package(args.staged, args.binary, args.output, args.revision,
        json.loads(args.build_receipt.read_text(encoding='utf-8')))))


if __name__ == '__main__':
    main()
