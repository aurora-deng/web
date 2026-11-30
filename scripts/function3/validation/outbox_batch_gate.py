"""Offline delivery evidence for a same-binary 0 ms / 4 ms comparison."""
import math
import re

try:
    from .measurement_noise import analyse, digest, paired_rounds
    from .postgres_tuning_gate import validate_tuning_context, verify_round_observation
except ImportError:
    from measurement_noise import analyse, digest, paired_rounds
    from postgres_tuning_gate import validate_tuning_context, verify_round_observation

BUCKET = re.compile(r'webserver_business_outbox_event_age_microseconds_bucket\{le="(\d+|\+Inf)"\}')


def delivery_p95_bounds(metrics, expected):
    samples = []
    before, after = metrics['before'], metrics['after']
    for key, end in after.items():
        bucket = BUCKET.fullmatch(key)
        if not bucket:
            continue
        delta = end - before[key]
        if not math.isfinite(delta) or delta < 0 or delta % 1:
            raise ValueError('invalid outbox histogram delta')
        samples.append((float(bucket[1]), int(delta)))
    samples.sort()
    if (len(samples) < 2 or not math.isinf(samples[-1][0]) or samples[-1][1] < expected
            or any(current[1] < previous[1] for previous, current in zip(samples, samples[1:]))):
        raise ValueError('outbox delivery histogram is missing or incomplete')
    target = math.ceil(samples[-1][1] * .95)
    lower = 0.0
    for upper, count in samples:
        if count >= target:
            return [lower / 1000, upper / 1000 if math.isfinite(upper) else None]
        lower = upper
    raise ValueError('delivery P95 is outside the histogram')


def evaluate(calibration, performance):
    if performance.get('mode') != 'outbox-ab':
        raise ValueError('explicit 0 ms / 4 ms comparison evidence is required')
    binary = performance['baselineBinarySha256']
    validated = validate_tuning_context(calibration, binary, performance['configuration'], performance['workload'])
    if performance['currentBinarySha256'] != binary or performance.get('outboxWindowsMs') != {'baseline': 0, 'current': 4}:
        raise ValueError('outbox comparison needs the calibrated binary for both 0 ms and 4 ms')
    expected = performance['workload']['mixedOperations'] * 3 // 10
    if performance['workload']['mixedOperations'] % 10 or expected < 1000:
        raise ValueError('a complete fixed-ratio workload is required')
    pairs = paired_rounds(performance)
    if len(pairs) < 3 or len(pairs) != performance['roundsRequested']:
        raise ValueError('outbox comparison needs at least three complete pairs')
    fixture = paired_rounds(validated)[0][0]['fixtureSha256']
    settings = validated['postgresSettings']['baseline']
    config_hash, workload_hash = digest(performance['configuration']), digest(performance['workload'])
    floor = analyse(calibration)['absolutePairDifferenceP95Percent']
    results = []
    for before, after in pairs:
        for variant, row in (('baseline', before), ('current', after)):
            verify_round_observation(performance, variant, row)
            if (performance['postgresSettings'][variant] != settings or row['fixtureSha256'] != fixture
                    or row['binarySha256'] != binary or row['outboxWindowMs'] != performance['outboxWindowsMs'][variant]
                    or row['configurationSha256'] != config_hash or row['workloadSha256'] != workload_hash):
                raise ValueError('binary, fixture, PostgreSQL or per-round configuration drifted')
            evidence = {'expected': expected, 'received': expected, 'duplicates': 0}
            if row['ackSamples'] != expected or row.get('deliveryEvidence') != evidence:
                raise ValueError('missing ACKs, missing deliveries or duplicate deliveries')
        for row in (before, after):
            lower, upper = row['outboxDeliveryP95BoundsMs']
            if not math.isfinite(lower) or lower < 0 or (upper is not None and
                    (not math.isfinite(upper) or upper < lower)):
                raise ValueError('outbox P95 histogram bounds are invalid')
        old_lower, _ = before['outboxDeliveryP95BoundsMs']
        _, new_upper = after['outboxDeliveryP95BoundsMs']
        delivery_increase = None if new_upper is None else new_upper - old_lower
        ack = 100 * (1 - after['ackP99Ms'] / before['ackP99Ms'])
        fast = 100 * (1 - after['fastQps'] / before['fastQps'])
        passed = (ack >= 20 and ack > floor and fast <= 10
                  and delivery_increase is not None and delivery_increase <= 5)
        results.append({'round': before['round'], 'ackP99ImprovementPercent': ack, 'fastQpsLossPercent': fast,
                        'deliveryP95IncreaseUpperBoundMs': delivery_increase, 'passed': passed})
    return {'passed': all(row['passed'] for row in results), 'paired': results, 'noiseP95Percent': floor,
            'deliveryDefinition': 'Outbox event creation to publish attempt, histogram bucket bounds',
            'deliveryVerification': 'All expected WebSocket deliveries plus a 150 ms duplicate observation window'}
