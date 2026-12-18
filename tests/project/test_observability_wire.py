"""Synthetic sampling and bounded loopback HTTP; no database or exporter."""
from pathlib import Path
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
import sys
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.observability.verification import verify
from tools.observability.laboratory.probe import probe_http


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
        self.assertEqual(result, {'locallySkipped':2, 'failureRoots':1,
                                 'upstreamUnsampledHonored':True, 'metricBytes':len(metrics(19, 4))})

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


@contextmanager
def response_server(body):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            self.send_response(200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with HTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join()


class ProbeBounds(unittest.TestCase):
    def test_metrics_keep_trailing_counters_after_64_kib(self):
        body = b'# synthetic padding\n' * 5000 + metrics(19, 4)
        self.assertGreater(len(body), 64*1024)
        with response_server(body) as port:
            self.assertEqual(probe_http(port, '/metrics'), (200, body))

    def test_normal_responses_keep_the_original_bound(self):
        with response_server(b'x' * (64*1024 + 1)) as port:
            self.assertEqual(probe_http(port, '/other'), (0, b''))

    def test_oversized_metrics_are_rejected_without_partial_success(self):
        with response_server(b'x' * (256*1024 + 1)) as port:
            self.assertEqual(probe_http(port, '/metrics'), (0, b''))


if __name__ == '__main__':
    unittest.main()
