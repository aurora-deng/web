"""Offline, numeric-only attribution of synthetic ACK traces; never a performance gate."""
import json
import math
from pathlib import Path
from measurement_noise import percentile

MARKER = "NEBULA_CHAT_ACK_TRACE "
FIELDS = ("queueUs", "poolAcquireUs", "commitStartUs", "commitUs", "ackReadyUs")
SQL_FIELDS = ("preCommitSqlCalls", "preCommitSqlTotalUs", "preCommitSqlMaxUs",
              "preCommitSqlTruncated", "preCommitThreadCpuUs")
MAX_SAMPLES = 10000
MAX_LOG_BYTES = 16 * 1024 * 1024


def read_traces(log_path):
    """Parse this owned synthetic-test log locally; never return any raw log lines."""
    log_path = Path(log_path)
    if log_path.stat().st_size > MAX_LOG_BYTES:
        raise ValueError("Synthetic trace log exceeds bounded diagnostic size")
    traces = {}
    consumed = 0
    with log_path.open("rb") as stream:
        while True:
            raw = stream.readline(65537)
            if not raw:
                break
            consumed += len(raw)
            if len(raw) > 65536 or consumed > MAX_LOG_BYTES:
                raise ValueError("Synthetic trace log exceeds diagnostic bounds")
            marker = MARKER.encode("ascii")
            if marker not in raw:
                continue
            try:
                row = json.loads(raw.split(marker, 1)[1])
            except (ValueError, UnicodeError):
                raise ValueError("Malformed synthetic trace; raw log not disclosed") from None
            if not isinstance(row, dict):
                raise ValueError("Synthetic trace must be an object")
            key = str(row.get("messageId", ""))
            if not key.isascii() or not key.isdecimal() or len(key) > 20 or key in traces:
                raise ValueError("Missing/invalid/duplicate synthetic trace identity")
            traces[key] = {field: row.get(field) for field in FIELDS}
            traces[key].update({field: row[field] for field in SQL_FIELDS if field in row})
            if len(traces) > MAX_SAMPLES:
                raise ValueError("Too many synthetic traces")
    return traces


def analyse_ack_stages(samples, traces):
    if not isinstance(samples, list) or not 1 <= len(samples) <= MAX_SAMPLES:
        raise ValueError("Bounded nonempty synthetic ACK samples required")
    paired, seen = [], set()
    sql_schema = None
    for sample in samples:
        if not isinstance(sample, dict):
            raise ValueError("Synthetic ACK must be an object")
        key = sample.get("messageId")
        if not isinstance(key, str) or not key.isascii() or not key.isdecimal() or len(key) > 20 or key in seen or key not in traces:
            raise ValueError("Missing/invalid/duplicate ACK/trace pair")
        seen.add(key)
        rtt = sample.get("rttMs")
        if isinstance(rtt, bool) or not isinstance(rtt, (int, float)) or not math.isfinite(rtt) or rtt <= 0:
            raise ValueError("Invalid ACK RTT")
        trace = traces[key]
        if any(type(trace.get(k)) is not int or trace[k] < -1 or trace[k] > 3600 * 1_000_000 for k in FIELDS):
            raise ValueError("Invalid numeric trace fields")
        if any(trace[k] < 0 for k in ("commitStartUs", "commitUs", "ackReadyUs")):
            raise ValueError("Incomplete commit/ACK trace")
        # commitStart includes pool acquisition; neither is additive to ackReady.
        if trace["commitStartUs"] + trace["commitUs"] > trace["ackReadyUs"] + 1000:
            raise ValueError("Inconsistent overlapping ACK stages")
        has_sql = any(field in trace for field in SQL_FIELDS)
        if sql_schema is not None and sql_schema != has_sql:
            raise ValueError("Mixed SQL diagnostic schemas")
        sql_schema = has_sql
        if has_sql:
            if not all(field in trace for field in SQL_FIELDS):
                raise ValueError("Incomplete SQL diagnostic fields")
            if type(trace["preCommitSqlTruncated"]) is not bool or trace["preCommitSqlTruncated"]:
                raise ValueError("Truncated or invalid SQL diagnostic")
            count, total, longest, cpu = (trace[key] for key in
                ("preCommitSqlCalls", "preCommitSqlTotalUs", "preCommitSqlMaxUs", "preCommitThreadCpuUs"))
            if (any(type(value) is not int for value in (count, total, longest, cpu)) or
                    not 0 <= count <= 64 or not 0 <= longest <= total <= 3600 * 1_000_000 or
                    cpu < -1 or cpu > trace["commitStartUs"] + 1000 or
                    total > trace["commitStartUs"] + 1000 or
                    (count == 0 and (total != 0 or longest != 0))):
                raise ValueError("Invalid bounded SQL timings")
        paired.append((sample, trace))
    def quantiles(values):
        return {"samples": len(values), **{f"p{p}": round(percentile(values, p), 3) if values else None for p in (50, 95, 99)}}
    def describe(rows):
        result = {field: quantiles([trace[field] / 1000 for _, trace in rows if trace[field] >= 0]) for field in FIELDS}
        result["clientRttMs"] = quantiles([sample["rttMs"] for sample, _ in rows])
        residuals = [sample["rttMs"] - (trace["ackReadyUs"] + trace["queueUs"]) / 1000
                     for sample, trace in rows if trace["queueUs"] >= 0]
        result["clientTransportSchedulingResidualMs"] = quantiles(residuals)
        return result
    tail = sorted(paired, key=lambda row: row[0]["rttMs"], reverse=True)[:math.ceil(len(paired) / 100)]
    def describe_sql(rows):
        return {"callCount": quantiles([trace["preCommitSqlCalls"] for _, trace in rows]),
                "sqlTotalMs": quantiles([trace["preCommitSqlTotalUs"] / 1000 for _, trace in rows]),
                "sqlMaxMs": quantiles([trace["preCommitSqlMaxUs"] / 1000 for _, trace in rows]),
                "threadCpuMs": quantiles([trace["preCommitThreadCpuUs"] / 1000 for _, trace in rows
                                           if trace["preCommitThreadCpuUs"] >= 0]),
                "otherBeforeCommitMs": quantiles([max(0, trace["commitStartUs"] - trace["preCommitSqlTotalUs"]) / 1000
                                                  for _, trace in rows])}
    sql_timing = {"available": bool(sql_schema), "timingUnits": "milliseconds", "callCountUnits": "calls",
                  "includesCommit": False, "cpuOverlapsSql": True,
                  "wallClockIncludesDatabaseIpcAndScheduling": True}
    if sql_schema:
        sql_timing.update(allSamples=describe_sql(paired), slowestOnePercent=describe_sql(tail))
    return {"mode": "diagnostic-only", "pairedSamples": len(paired), "units": "milliseconds",
            "sqlTiming": sql_timing,
            "allSamples": describe(paired), "slowestOnePercent": {"samples": len(tail), "stages": describe(tail)},
            "rawIdentifiersReturned": False, "outliersRemoved": 0, "acceptanceGateChanged": False,
            "caveat": "Instrumentation adds overhead. Before-commit includes pool wait; ackReady excludes queue. Residual includes network, encoding and client/server scheduling, not network latency alone. Stage quantiles are not additive; diagnostic results cannot satisfy acceptance/calibration."}
