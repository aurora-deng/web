"""Embed a public content fingerprint in the binary. No credentials or runtime data are read."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

ROOT=Path(__file__).resolve().parents[2]
# The model registry was published as 040 before 036–039 were allocated.
RESERVED_MIGRATIONS = {36, 37, 38, 39}


def migration_files(root):
    folder=root/'backend/application/storage/postgres/migrations'
    paths=sorted(folder.glob('*.sql'))
    versions=set()
    for path in paths:
        match=re.fullmatch(r'(\d{3})_[A-Za-z0-9_]+\.sql',path.name)
        if not match:
            raise ValueError(f'Invalid migration filename: {path.name}')
        version=int(match.group(1))
        if version in versions:
            raise ValueError(f'Duplicate migration version: {version:03d}')
        versions.add(version)
    if not versions or min(versions)!=1 or set(range(1,max(versions)+1))-versions-RESERVED_MIGRATIONS:
        raise ValueError('Migrations must be contiguous from 001 outside the reserved range 036–039')
    return paths


def required_migration():
    return int(migration_files(ROOT)[-1].name[:3])

def fingerprint():
    paths=[ROOT/'main.cpp',ROOT/'CMakeLists.txt']
    paths.extend(p for p in (ROOT/'cmake').rglob('*.cmake') if not any(x.startswith(('build','.')) for x in p.relative_to(ROOT/'cmake').parts))
    for name in ('backend','client','frontend','shared'):
        paths.extend(p for p in (ROOT/name).rglob('*') if p.suffix in ('.h','.cpp','.def','.js','.css','.html','.json','.sql') and not any(x.startswith(('build','.')) for x in p.relative_to(ROOT/name).parts))
    h=hashlib.sha256()
    # WindowsPath compares case-insensitively; PosixPath does not. Serialize the
    # same case-preserving, slash-separated ordering on both build hosts.
    for p in sorted(paths,key=lambda p:p.relative_to(ROOT).as_posix()):
        h.update(p.relative_to(ROOT).as_posix().encode()+b'\0'+p.read_bytes().replace(b'\r\n',b'\n'))
    return h.hexdigest()
def public_revision(environment=None):
    environment = os.environ if environment is None else environment
    snapshot = environment.get('NEBULA_SOURCE_REVISION', '')
    if snapshot and not re.fullmatch(r'[0-9a-f]{40}', snapshot):
        raise ValueError('Snapshot revision must be the full source SHA')
    try:
        actual = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT,
                                         stderr=subprocess.DEVNULL, text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        return snapshot[:12] if snapshot else 'source-snapshot'
    if not re.fullmatch(r'[0-9a-f]{40}', actual) or snapshot and snapshot != actual:
        raise ValueError('Snapshot revision conflicts with the current source checkout')
    return actual[:12]


def main():
    p=argparse.ArgumentParser();p.add_argument('--header',type=Path,required=True);a=p.parse_args()
    revision=public_revision()
    payload=json.dumps({'sourceFingerprint':fingerprint(),'revision':revision,'requiredMigration':required_migration(),'testResults':'see phase49 evidence and retained phase43-48 history; not a runtime health assertion'},separators=(',',':'))
    text='#pragma once\nnamespace webserver::build { inline constexpr const char* versionJson=R"stamp('+payload+')stamp"; }\n'
    a.header.parent.mkdir(parents=True,exist_ok=True)
    if not a.header.exists() or a.header.read_text()!=text:a.header.write_text(text,encoding='utf-8')
if __name__=='__main__':main()
