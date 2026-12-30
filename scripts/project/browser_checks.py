"""Run real Edge feature workflows; services, accounts and media are synthetic."""
import json
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
SUITES = (
    ('chat-calls', 'chat_calls_browser.cjs'),
    ('interest-plugins', 'interest_plugins_browser.cjs'),
    ('visual-workflow', 'visual_workflow_browser.cjs'),
    ('personal-agent', 'personal_agent_browser.cjs'),
    ('chat-threads', 'chat_threads_browser.cjs'),
    ('career-pages', 'career_pages_browser.cjs'),
    ('embedded-browser', 'embedded_browser_browser.cjs'),
    ('resume-pdf', 'resume_pdf_browser.cjs'),
    ('web-ai-extension', 'ai_browser_extension.cjs'),
    ('reference-ui', 'ui_v5_browser.cjs'),
    ('profile-routes', 'profile_routes_browser.cjs'),
)


def main():
    output = ROOT / 'build-function3/browser-report.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'passed': False, 'syntheticMedia': True, 'signaling': 'local-fixture',
              'installsDependencies': False, 'checks': []}
    report['revision'] = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    report['worktreeDirty'] = bool(subprocess.check_output(
        ['git', 'status', '--porcelain', '--untracked-files=no'], cwd=ROOT, text=True).strip())
    try:
        deadline = time.monotonic() + 240
        for name, filename in SUITES:
            entry = {'name': name, 'passed': False}
            report['checks'].append(entry)
            start = time.monotonic()
            try:
                remaining = deadline - start
                if remaining <= 0:
                    entry['failure'] = 'total-budget-exhausted'
                    continue
                subprocess.run(['node', 'tests/function3/frontend/' + filename], cwd=ROOT,
                               check=True, timeout=min(80, remaining))
                entry['passed'] = True
            except (OSError, subprocess.SubprocessError) as error:
                entry['failure'] = type(error).__name__
            finally:
                entry['seconds'] = round(time.monotonic() - start, 3)
        report['passed'] = all(entry['passed'] for entry in report['checks'])
        return 0 if report['passed'] else 1
    except (OSError, subprocess.SubprocessError) as error:
        report['failure'] = type(error).__name__
        return 1
    finally:
        output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
        print(json.dumps(report))


if __name__ == '__main__':
    sys.exit(main())
