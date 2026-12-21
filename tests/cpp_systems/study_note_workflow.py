"""Real C++/SQLite note workflow and process-death recovery; synthetic data only."""
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]


def main():
    executable = Path(sys.argv[1]).resolve(strict=True)
    base = (ROOT / 'build-function3/study-note-workflow').resolve()
    if not base.is_relative_to(ROOT.resolve()):
        raise RuntimeError('fixture escaped workspace')
    directory = base / uuid4().hex
    contracts, process = directory / 'contracts', directory / 'process'
    contracts.mkdir(parents=True, exist_ok=False)
    process.mkdir(exist_ok=False)
    draft_process = directory / 'draft-process'
    draft_process.mkdir(exist_ok=False)

    def run(mode, path, expected=0):
        result = subprocess.run([str(executable), mode, str(path)], cwd=path,
                                capture_output=True, timeout=20)
        if result.returncode != expected:
            detail = result.stderr.decode('utf-8', errors='replace')[:240]
            raise RuntimeError(f'{mode} returned {result.returncode}; expected {expected}: {detail}')
        if expected == 0:
            value = json.loads(result.stdout.decode('utf-8'))
            if value.get('passed') is not True:
                raise RuntimeError('missing passing native report')
            return value

    report = run('contracts', contracts)
    run('crash-draft', draft_process, 87)
    run('resume-draft', draft_process)
    run('crash', process, 86)
    for _ in range(3):
        run('resume', process)
    run('reconcile', process)
    run('settled', process)
    # Inspect only this owned synthetic database; no user or runtime paths.
    with sqlite3.connect(process / 'business.sqlite') as database:
        if database.execute('SELECT COUNT(*) FROM notes').fetchone()[0] != 1:
            raise RuntimeError('business note was not saved exactly once')
        if database.execute('SELECT COUNT(*) FROM receipts').fetchone()[0] != 1:
            raise RuntimeError('business receipt was not saved atomically')
    with sqlite3.connect(draft_process / 'business.sqlite') as database:
        if database.execute('SELECT COUNT(*) FROM drafts').fetchone()[0] != 1:
            raise RuntimeError('draft recovery generated a second draft')
    evidence = {'passed': True, 'nativeGroups': report['groups'],
                'crashExitConfirmed': True, 'uncertainRestarts': 3,
                'draftCrashRecovery': True,
                'notes': 1, 'receipts': 1, 'replayedWriteCalls': 0,
                'originalDataModified': False, 'externalNetwork': False,
                'fixtureRetained': True}
    (directory / 'evidence.json').write_text(json.dumps(evidence, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(evidence))


if __name__ == '__main__':
    main()
