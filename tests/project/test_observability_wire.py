"""Sampling regression with synthetic counters; no database, sockets or exporter."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.observability.verification import verify


def metrics(skipped, roots):
    return (f'nebula_http_trace_sampling_skipped_total {skipped}\n'
            f'nebula_http_trace_failure_roots_total {roots}\n').encode()


class HttpSampling(unittest.TestCase):
    def check_sampling(self, after, before=None, roots=None):
        failure = {'traceId':'synthetic-failure', 'name':'GET /api/conversations',
                   'status':{'code':2}, 'attributes':[
                       {'key':'http.response.status_code', 'value':{'intValue':'500'}}]}
        spans = [failure] if roots is None else roots
        responses = [(200, metrics(17, 3) if before is None else before),
                     (200, b''), (200, b''), (500, b''), (500, b''),
                     (200, b''), (200, after)]
        with patch.object(verify, 'probe_http', side_effect=responses), \
             patch.object(verify, 'captured_spans', side_effect=[[], spans, spans]), \
             patch('tools.observability.laboratory.alert_lab.sql') as sql, \
             patch('tools.observability.laboratory.alert_lab.wait_for', side_effect=lambda action: action()):
            result = verify.verify_http_sampling(Path('/fixture'), 'synthetic', 0, 'synthetic', [], {})
        self.assertEqual(sql.call_count, 2)
        return result

    def test_setup_requests_do_not_change_exact_scenario_counts(self):
        result = self.check_sampling(metrics(19, 4))
        self.assertEqual(result, {'locallySkipped':2, 'failureRoots':1, 'upstreamUnsampledHonored':True})

    def test_wrong_deltas_and_counter_reset_still_fail(self):
        for sample in (metrics(20, 4), metrics(19, 3), metrics(19, 5), metrics(2, 1)):
            with self.subTest(sample=sample), self.assertRaisesRegex(RuntimeError, 'deltas'):
                self.check_sampling(sample)

    def test_missing_baseline_or_final_counter_still_fails(self):
        for before, after in ((b'', metrics(19, 4)), (metrics(17, 3), b'')):
            with self.subTest(before=before), self.assertRaisesRegex(RuntimeError, 'counters'):
                self.check_sampling(after, before)

    def test_matching_counters_cannot_hide_extra_failure_spans(self):
        with self.assertRaisesRegex(RuntimeError, 'one failure root'):
            self.check_sampling(metrics(19, 4), roots=[{'traceId':'one'}, {'traceId':'two'}])


if __name__ == '__main__':
    unittest.main()
