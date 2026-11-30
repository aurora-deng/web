"""Scripted reads and one local socketpair; no remote service or database."""
from pathlib import Path
import socket
import sys
import threading
import time
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'benchmarks'))
from phase15_business_benchmark import BusinessBenchmark, SseClient


class ScriptedSocket:
    def __init__(self, reads):
        self.reads = iter(reads)

    def recv(self, _size):
        value = next(self.reads)
        if isinstance(value, Exception):
            raise value
        return value


def frame(payload):
    return f'{len(payload):x}\r\n'.encode() + payload + b'\r\n'


class StreamTests(unittest.TestCase):
    def test_partial_chunk_timeout_preserves_framing_for_the_next_read(self):
        payload = b'event: update\ndata: {"value":1}\n\n'
        encoded = frame(payload)
        client = SseClient(types.SimpleNamespace())
        client.socket = ScriptedSocket([encoded[:12], socket.timeout(), encoded[12:]])
        with self.assertRaises(socket.timeout):
            client.read_event()
        self.assertEqual(client.read_event(), ('update', {'value': 1}))
        self.assertEqual(client.buffer, bytearray())

    def test_multiple_buffered_chunks_are_consumed_independently(self):
        client = SseClient(types.SimpleNamespace())
        client.socket = ScriptedSocket([])
        client.buffer.extend(frame(b'event: first\ndata: 1\n\n') + frame(b'data: 2\n\n'))
        self.assertEqual(client.read_event(), ('first', 1))
        self.assertEqual(client.read_event(), ('message', 2))

    def test_timeout_at_every_split_preserves_utf8_header_body_and_terminator(self):
        encoded = frame('event: update\ndata: {"value":"合成"}\n\n'.encode())
        for split in range(1, len(encoded)):
            with self.subTest(split=split):
                client = SseClient(types.SimpleNamespace())
                client.socket = ScriptedSocket([encoded[:split], socket.timeout(), encoded[split:]])
                with self.assertRaises(socket.timeout):
                    client.read_event()
                self.assertEqual(client.read_event(), ('update', {'value': '合成'}))

    def test_real_local_byte_stream_recovers_after_partial_chunk_timeout(self):
        encoded = frame(b'event: update\ndata: 7\n\n')
        reader, writer = socket.socketpair()
        try:
            reader.settimeout(.01)
            client = SseClient(types.SimpleNamespace())
            client.socket = reader
            writer.sendall(encoded[:12])
            with self.assertRaises(socket.timeout):
                client.read_event()
            # Windows socketpair uses TCP; allow its normal delivery time after
            # the deliberate timeout instead of testing a 10 ms network budget.
            reader.settimeout(2)
            writer.sendall(encoded[12:])
            self.assertEqual(client.read_event(), ('update', 7))
        finally:
            reader.close()
            writer.close()

    def test_invalid_chunk_terminator_and_end_are_not_valid_events(self):
        for encoded in (b'0\r\n\r\n', frame(b'data: 1\n\n')[:-2] + b'xx'):
            client = SseClient(types.SimpleNamespace())
            client.socket = ScriptedSocket([encoded])
            with self.assertRaises(AssertionError):
                client.read_event()


class FixedClientTests(unittest.TestCase):
    def test_slow_client_keeps_the_same_sequence_and_each_operation_is_measured(self):
        benchmark = BusinessBenchmark.__new__(BusinessBenchmark)
        seen = [[] for _ in range(4)]
        physical_threads = set()
        lock = threading.Lock()

        def operation(client, index):
            with lock:
                physical_threads.add(threading.get_ident())
            if client == 0:
                time.sleep(.0001)
            seen[client].append(index)

        result = benchmark.run_parallel('fixed', 4, 80, operation, fixed_clients=True)
        self.assertEqual(seen, [list(range(20)) for _ in range(4)])
        self.assertEqual(len(physical_threads), 4)
        self.assertEqual(result.error_count, 0)
        self.assertEqual(result.summary()['operations'], 80)
        self.assertEqual(result.units, 80)

    def test_failed_operation_keeps_other_clients_and_all_error_samples(self):
        benchmark = BusinessBenchmark.__new__(BusinessBenchmark)
        seen = [[] for _ in range(2)]

        def operation(client, index):
            seen[client].append(index)
            if client == 1 and index == 7:
                raise ValueError('synthetic operation failure')

        result = benchmark.run_parallel('failure', 2, 40, operation, fixed_clients=True)
        self.assertEqual(seen, [list(range(20)), list(range(20))])
        self.assertEqual(result.error_count, 1)
        self.assertEqual(len(result.latencies_ms), 39)
        self.assertIn('synthetic operation failure', result.errors[0])

    def test_default_shared_schedule_still_uses_unique_global_indices(self):
        benchmark = BusinessBenchmark.__new__(BusinessBenchmark)
        seen, lock = [], threading.Lock()

        def operation(client, index):
            with lock:
                seen.append(index)

        result = benchmark.run_parallel('legacy', 4, 80, operation)
        self.assertEqual(sorted(seen), list(range(80)))
        self.assertEqual(result.error_count, 0)

    def test_partial_client_cycles_are_rejected_before_threads_start(self):
        benchmark = BusinessBenchmark.__new__(BusinessBenchmark)
        with patch('phase15_business_benchmark.concurrent.futures.ThreadPoolExecutor',
                   side_effect=AssertionError('threads must not start')):
            for workers, operations in ((0, 0), (4, 3), (4, 81)):
                with self.subTest(workers=workers, operations=operations), self.assertRaises(ValueError):
                    benchmark.run_parallel('invalid', workers, operations, lambda *_: None, fixed_clients=True)


if __name__ == '__main__':
    unittest.main()
