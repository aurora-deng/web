"""Reproduce client assignment drift with synthetic operations, not chat latency.

No service, database or model. Delays intentionally perturb the client schedule;
the resulting wall times are not performance comparisons or A/A acceptance.
"""
import argparse
import hashlib
import json
from pathlib import Path
import threading
import time

from phase15_business_benchmark import BusinessBenchmark


def run(fixed, slow_client, operations):
    benchmark = BusinessBenchmark.__new__(BusinessBenchmark)
    counts = [{'client': i, 'operations': 0, 'conversations': 0, 'history': 0, 'chat': 0} for i in range(4)]
    ready = threading.Barrier(4)

    def operation(client, index):
        row = counts[client]
        if row['operations'] == 0:
            ready.wait(timeout=10)
        time.sleep(.0005 if client == slow_client else .00001)
        row['operations'] += 1
        row['conversations' if index % 10 < 5 else 'history' if index % 10 < 7 else 'chat'] += 1

    metric = benchmark.run_parallel('synthetic-schedule', 4, operations, operation, fixed_clients=fixed)
    assert metric.error_count == 0
    cycles = operations // 40
    expected = {'operations': cycles * 10, 'conversations': cycles * 5, 'history': cycles * 2, 'chat': cycles * 3}
    return {'schedule': 'fixed-per-client-v1' if fixed else 'legacy-shared',
            'deliberatelySlowerClient': slow_client, 'totalOperations': metric.units,
            'clients': counts, 'everyClientMatchesExpected': all(
                all(row[key] == value for key, value in expected.items()) for row in counts)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--operations', type=int, default=400)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.operations < 40 or args.operations % 40:
        parser.error('operations must contain complete 10-operation cycles for four clients')
    if args.output.exists():
        parser.error('retain existing evidence and choose a new output path')
    rows = [run(fixed, slow, args.operations) for fixed in (False, True) for slow in (0, 1)]
    report = {'schema': 'synthetic-client-schedule-diagnostic-v1', 'rows': rows,
              'supportSourceSha256Lf': hashlib.sha256(Path(__file__).with_name('phase15_business_benchmark.py').read_bytes().replace(b'\r\n', b'\n')).hexdigest(),
              'diagnosticSourceSha256Lf': hashlib.sha256(Path(__file__).read_bytes().replace(b'\r\n', b'\n')).hexdigest(),
              'realDatabase': False, 'realChatAck': False, 'noiseGateEvaluated': False,
              'limitation': 'Synthetic client speed skew proves schedule identity, not historical ACK noise attribution or performance gain.'}
    assert all(row['everyClientMatchesExpected'] for row in rows if row['schedule'] == 'fixed-per-client-v1')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open('x', encoding='utf-8') as stream:
        json.dump(report, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
