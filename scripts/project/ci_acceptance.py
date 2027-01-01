"""Fail closed on missing/failed/incorrectly skipped CI lanes; summarize coverage."""
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def evaluate(catalog, results, event, inputs):
    entry = next(row for row in catalog['workflows'] if row['id'] == 'ci')
    summary = entry['summaryJob']
    lanes = {row['id']: row for row in catalog['workflows'] if row['kind'] == 'reusable'}
    expected = set(entry['jobs']) - {summary}
    errors = []
    if event not in ('push', 'pull_request', 'workflow_dispatch'):
        errors.append('Unsupported event')
    if not isinstance(results, dict) or set(results) != expected:
        errors.append('Missing or unexpected job results')
    if not isinstance(inputs, dict) or any(type(v) is not bool for v in inputs.values()):
        errors.append('Invalid dispatch inputs')
        inputs = {}
    if set(inputs) - set(entry['inputs']):
        errors.append('Unknown dispatch input')
    if inputs.get('run_native_models') and not inputs.get('run_native'):
        errors.append('Native model verification requires the Native lane')
    rows = []
    for name in sorted(expected):
        policy = lanes[name]
        required = not policy['manualOnly'] or (event == 'workflow_dispatch' and
                    any(inputs.get(key, False) for key in policy.get('requestInputs', [])))
        status = results.get(name, {}).get('result', 'missing') if isinstance(results, dict) else 'missing'
        if status != ('success' if required else 'skipped'):
            errors.append(name + ': expected ' + ('success' if required else 'skipped') + ', got ' + str(status))
        rows.append({'lane': name, 'required': bool(required), 'result': status})
    return {'passed': not errors, 'event': event, 'lanes': rows, 'errors': errors,
            'notRun': [row['lane'] for row in rows if row['result'] == 'skipped'],
            'productionDeployed': False}


def main():
    output = ROOT / 'build-function3/ci-acceptance.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = {'passed': False, 'errors': ['Invalid or absent CI result context']}
    try:
        catalog = json.loads((ROOT / '.github/workflow-catalog.json').read_text(encoding='utf-8'))
        report = evaluate(catalog, json.loads(os.environ['CI_JOB_RESULTS']),
                          os.environ['GITHUB_EVENT_NAME'], json.loads(os.environ['CI_REQUESTED_INPUTS']))
        report['revision'] = os.environ.get('GITHUB_SHA')
    finally:
        output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        lines = ['## CI acceptance', '', '| Lane | Required | Result |', '| --- | --- | --- |']
        lines.extend('| {lane} | {required} | {result} |'.format(**row) for row in report.get('lanes', []))
        lines.extend(['', 'Skipped lanes were not tested. No production service was deployed.'])
        with open(summary, 'a', encoding='utf-8') as stream:
            stream.write('\n'.join(lines) + '\n')
    print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
