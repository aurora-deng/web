"""Exercise final CI decision logic, including intentionally skipped suites."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
from ci_acceptance import evaluate


class Acceptance(unittest.TestCase):
    def setUp(self):
        self.catalog = json.loads((ROOT / '.github/workflow-catalog.json').read_text(encoding='utf-8'))
        self.results = {name: {'result': 'success'} for name in ('source', 'cpp-systems', 'browser', 'business')}
        self.results.update({name: {'result': 'skipped'} for name in ('native-preflight', 'native', 'fleet-grpc', 'windows-desktop', 'centos-environment')})

    def check(self, event='push', inputs=None):
        return evaluate(self.catalog, self.results, event, inputs or {})

    def test_push_covers_automatic_suites_and_records_optional_skips(self):
        result = self.check()
        self.assertTrue(result['passed'])
        self.assertEqual(set(result['notRun']), {'native-preflight', 'native', 'fleet-grpc', 'windows-desktop', 'centos-environment'})
        self.assertFalse(result['productionDeployed'])

    def test_each_automatic_failure_cancel_or_skip_is_rejected(self):
        for lane in ('source', 'cpp-systems', 'browser', 'business'):
            for status in ('failure', 'cancelled', 'skipped'):
                with self.subTest(lane=lane, status=status):
                    results = deepcopy(self.results)
                    results[lane]['result'] = status
                    self.assertFalse(evaluate(self.catalog, results, 'pull_request', {})['passed'])

    def test_absent_and_unregistered_job_results_fail(self):
        for results in ({}, {k:v for k,v in self.results.items() if k != 'browser'},
                        {**self.results, 'unregistered': {'result': 'success'}}):
            self.assertFalse(evaluate(self.catalog, results, 'push', {})['passed'])

    def test_native_selection_requires_business_and_native(self):
        inputs = {'run_native': True, 'run_business': False, 'run_fleet': False}
        self.assertFalse(self.check('workflow_dispatch', inputs)['passed'])
        self.results['native']['result'] = 'success'
        self.assertFalse(self.check('workflow_dispatch', inputs)['passed'])
        self.results['native-preflight']['result'] = 'success'
        self.assertTrue(self.check('workflow_dispatch', inputs)['passed'])
        self.results['business']['result'] = 'skipped'
        self.assertFalse(self.check('workflow_dispatch', inputs)['passed'])

    def test_native_preflight_success_cannot_replace_the_native_build(self):
        self.results['native-preflight']['result'] = 'success'
        self.assertFalse(self.check('workflow_dispatch', {'run_native': True})['passed'])

    def test_native_model_selection_requires_the_native_lane(self):
        self.assertFalse(self.check('workflow_dispatch', {'run_native_models': True})['passed'])
        self.results['native-preflight']['result'] = 'success'
        self.results['native']['result'] = 'success'
        self.assertTrue(self.check('workflow_dispatch', {'run_native_models': True, 'run_native': True})['passed'])

    def test_business_is_automatic_and_fleet_still_requires_dispatch(self):
        self.assertTrue(self.check('workflow_dispatch', {'run_business': False})['passed'])
        self.assertFalse(self.check('workflow_dispatch', {'run_fleet': True})['passed'])
        self.results['fleet-grpc']['result'] = 'success'
        self.assertTrue(self.check('workflow_dispatch', {'run_fleet': True})['passed'])
        self.results['business']['result'] = 'skipped'
        self.assertFalse(self.check('workflow_dispatch', {'run_fleet': True})['passed'])
        self.results['business']['result'] = 'success'
        self.assertTrue(self.check('workflow_dispatch', {'run_fleet': True, 'run_business': True})['passed'])

    def test_unrequested_privileged_lane_execution_is_rejected(self):
        self.results['native']['result'] = 'success'
        self.assertFalse(self.check()['passed'])

    def test_browser_or_public_page_selection_requires_the_actual_windows_lane(self):
        for selected in ('run_mcp_inspection', 'run_public_page_once'):
            self.results['windows-desktop']['result'] = 'skipped'
            self.assertFalse(self.check('workflow_dispatch', {selected: True})['passed'])
            self.results['windows-desktop']['result'] = 'success'
            self.assertTrue(self.check('workflow_dispatch', {selected: True})['passed'])

    def test_invalid_event_and_input_types_are_rejected(self):
        self.assertFalse(self.check('pull_request_target')['passed'])
        self.assertFalse(self.check('workflow_dispatch', {'run_native': 'false'})['passed'])
        self.assertFalse(self.check('workflow_dispatch', {'unknown': True})['passed'])


if __name__ == '__main__':
    unittest.main()
