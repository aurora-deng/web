"""Run real browser media checks with synthetic devices and local signaling only."""
import json
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]


def main():
    output = ROOT / 'build-function3/browser-report.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'passed': False, 'syntheticMedia': True, 'signaling': 'local-fixture',
              'installsDependencies': False, 'checks': []}
    report['revision'] = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    try:
        for name, script in [('chat-calls', 'tests/function3/frontend/chat_calls_browser.cjs')]:
            entry = {'name': name, 'passed': False}
            report['checks'].append(entry)
            start = time.monotonic()
            try:
                subprocess.run(['node', script], cwd=ROOT, check=True, timeout=100)
                entry['passed'] = True
            finally:
                entry['seconds'] = round(time.monotonic() - start, 3)
        report['passed'] = True
        return 0
    except (OSError, subprocess.SubprocessError) as error:
        report['failure'] = type(error).__name__
        return 1
    finally:
        output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
        print(json.dumps(report))


if __name__ == '__main__':
    sys.exit(main())
