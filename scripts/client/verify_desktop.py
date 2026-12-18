"""Independently verify and optionally extract a candidate into a NEW directory.

No desktop, backend connection, browser profile or media device is started.
Legacy schema-1 archives are readable only with explicit --allow-legacy.
"""
import argparse
import json
from pathlib import Path, PurePosixPath
import re
import struct
import sys
from zipfile import ZipFile

from desktop_identity import privacy_check, sha256, validate_receipt, DESKTOP_GATES
import run_desktop as launcher

MAX_FILES, MAX_BYTES = 20000, 1024**3


def unique_object(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError('Duplicate JSON field in release evidence.')
        value[key] = item
    return value


def safe_name(name):
    path = PurePosixPath(name)
    reserved = re.compile(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', re.I)
    if (not name or path.is_absolute() or path.as_posix() != name
            or any(part in ('', '.', '..') or part.endswith((' ', '.')) or reserved.fullmatch(part)
                   for part in path.parts)
            or re.search(r'[\\:\x00-\x1f]', name)):
        raise ValueError('Unsafe archive member name.')
    return name


def pe_x64(body):
    if len(body) < 64 or body[:2] != b'MZ':
        return False
    offset = struct.unpack_from('<I', body, 60)[0]
    return (offset <= len(body) - 6 and body[offset:offset + 4] == b'PE\x00\x00'
            and struct.unpack_from('<H', body, offset + 4)[0] == 0x8664)


def reviewed_launcher_matches(packaged, reviewed):
    # Git checkouts on Windows may use CRLF. Python normalizes physical source
    # newlines too; archive and receipt digests still check the ORIGINAL bytes.
    # Do not strip whitespace, BOMs, comments, statements or decode errors.
    try:
        return packaged.decode('utf-8').replace('\r\n', '\n') == reviewed.decode('utf-8').replace('\r\n', '\n')
    except UnicodeDecodeError:
        return False


def inspect_archive(archive_path, revision, allow_legacy=False):
    if not re.fullmatch(r'[0-9a-f]{40}', revision):
        raise ValueError('Expected full source revision is required.')
    with ZipFile(archive_path) as archive:
        infos = archive.infolist()
        if not infos or len(infos) > MAX_FILES or sum(info.file_size for info in infos) > MAX_BYTES:
            raise ValueError('Archive exceeds reviewed file or size limits.')
        names = [safe_name(info.filename) for info in infos]
        if len(set(name.casefold() for name in names)) != len(names):
            raise ValueError('Duplicate or case-colliding archive members.')
        if any(info.is_dir() or info.flag_bits & 1 or ((info.external_attr >> 16) & 0o170000) == 0o120000
               for info in infos):
            raise ValueError('Directory, encrypted or linked archive member rejected.')
        if 'release-manifest.json' not in names:
            raise ValueError('Release manifest is missing.')
        manifest = json.loads(archive.read('release-manifest.json'), object_pairs_hook=unique_object)
        if (manifest.get('schema') not in ((1, 2) if allow_legacy else (2,))
                or manifest.get('revision') != revision or manifest.get('platform') != 'windows-x64'
                or not isinstance(manifest.get('files'), dict) or not manifest['files']):
            raise ValueError('Release identity or schema differs from the selected candidate.')
        if set(names) != set(manifest['files']) | {'release-manifest.json'}:
            raise ValueError('Archive contains missing or unlisted files.')
        payload = {}
        for name, digest in manifest['files'].items():
            safe_name(name)
            if not isinstance(digest, str) or not re.fullmatch(r'[0-9a-f]{64}', digest):
                raise ValueError('Invalid file digest in release manifest.')
            body = archive.read(name)
            if sha256(body) != digest:
                raise ValueError('Release archive hash mismatch: ' + name)
            payload[name] = body
        privacy_check(payload)
        if manifest['schema'] == 2:
            gate_contract = manifest.get('requiredGates')
            gates_accepted = gate_contract == DESKTOP_GATES or (allow_legacy and gate_contract == DESKTOP_GATES[:3])
            if (manifest.get('targetPlatform') != 'windows-x64'
                    or manifest.get('declaredCapabilities') != ['windows-portable']
                    or not gates_accepted
                    or manifest.get('evidence') != {'build': 'build-receipt.json'}):
                raise ValueError('Candidate capability or evidence contract is missing.')
            receipt = json.loads(payload['build-receipt.json'], object_pairs_hook=unique_object)
            runtime = {name: body for name, body in payload.items()
                       if name not in ('README.md', 'LICENSE', 'build-receipt.json')}
            validate_receipt(receipt, runtime, revision)
            if (receipt.get('version') != manifest.get('version')
                    or receipt.get('frontendVersion') != manifest.get('frontendVersion')
                    or receipt.get('extensionVersion') != manifest.get('extensionVersion')):
                raise ValueError('Manifest and build resource versions differ.')
            if not pe_x64(payload['nebula_companion.exe']) or not pe_x64(payload['WebView2Loader.dll']):
                raise ValueError('Desktop executable and loader must be Windows x64 PE files.')
        payload['release-manifest.json'] = archive.read('release-manifest.json')
    return manifest, payload


def verify(archive, revision, destination=None, allow_legacy=False):
    manifest, payload = inspect_archive(archive, revision, allow_legacy)
    report = {'schema': 1, 'passed': True, 'revision': revision, 'version': manifest['version'],
              'targetPlatform': 'windows-x64', 'archiveSha256': sha256(Path(archive).read_bytes()),
              'manifestSha256': sha256(payload['release-manifest.json']), 'files': len(payload),
              'binarySha256': sha256(payload['nebula_companion.exe']),
              'candidateEvidence': manifest['schema'] == 2 and manifest.get('requiredGates') == DESKTOP_GATES,
              'archiveIntegrity': True,
              'freshExtraction': False, 'launcherChecked': False, 'desktopStarted': False,
              'physicalMediaTested': False, 'backendTested': False}
    if destination is not None:
        destination = Path(destination).absolute()
        if destination.exists() or destination.resolve() != destination:
            raise ValueError('Extraction requires a new directory without linked ancestors.')
        # All members, bounds and digests were checked BEFORE any extraction.
        destination.mkdir(parents=True, exist_ok=False)
        for name, body in payload.items():
            target = destination / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as stream:
                stream.write(body)
            if sha256(target.read_bytes()) != sha256(body):
                raise ValueError('Extracted file differs from the verified archive.')
        report['freshExtraction'] = True
        # The launcher --check verifies runtime paths only. It never runs the exe.
        trusted_launcher = Path(launcher.__file__).read_bytes()
        if not reviewed_launcher_matches(payload['run_desktop.py'], trusted_launcher):
            raise ValueError('Packaged launcher differs from the reviewed local verifier version.')
        args = launcher.options(['--check',
            '--binary', str(destination / 'nebula_companion.exe'),
            '--frontend', str(destination / 'frontend/phase11'),
            '--data-dir', str(destination / 'unused-private-data')])
        launcher.build_command(args)
        report['launcherChecked'] = True
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--revision', required=True)
    parser.add_argument('--extract', type=Path)
    parser.add_argument('--allow-legacy', action='store_true')
    parser.add_argument('--report', required=True, type=Path)
    args = parser.parse_args()
    report = {'passed': False, 'desktopStarted': False}
    try:
        report = verify(args.archive, args.revision, args.extract, args.allow_legacy)
    finally:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
