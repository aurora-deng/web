"""Bounded, read-only Linux aggregate context around a measured workload.

No process lists, environment, credentials, database rows or global settings.
Missing/invalid counters stay unavailable, never a fabricated zero. Context is
system-wide (including this benchmark), not causal proof or an acceptance gate.
"""
from pathlib import Path
import os
import time

_LIMIT = 131072
_FILES = ("stat", "vmstat", "meminfo", "pressure/cpu", "pressure/memory", "pressure/io")


def _read(proc_root, name):
    if name not in _FILES:
        raise ValueError("unsupported aggregate source")
    try:
        with (proc_root / name).open("r", encoding="ascii") as stream:
            text = stream.read(_LIMIT + 1)
        return text if len(text) <= _LIMIT else None
    except (OSError, UnicodeError):
        return None


def _counters(text, names, unit=None):
    result = {}
    for line in (text or "").splitlines():
        fields = line.split()
        name = fields[0].rstrip(":") if fields else ""
        if name not in names:
            continue
        if (len(fields) != (3 if unit else 2) or not fields[1].isascii()
                or not fields[1].isdecimal() or (unit and fields[2] != unit)
                or name in result):
            return {}
        result[name] = int(fields[1])
    return result


def snapshot(proc_root=Path("/proc")):
    """Two snapshots per workload; never a polling thread or a proc tree scan."""
    cpu = None
    stat = _read(proc_root, "stat")
    for line in (stat or "").splitlines():
        fields = line.split()
        if fields and fields[0] == "cpu":
            # guest/guest_nice are already included in user/nice; do not sum twice.
            selected = fields[1:9]
            if len(selected) == 8 and all(x.isascii() and x.isdecimal() for x in selected):
                cpu = [int(x) for x in selected]
            break
    pressure = {}
    for resource in ("cpu", "memory", "io"):
        values = {}
        for line in (_read(proc_root, "pressure/" + resource) or "").splitlines():
            fields = line.split()
            if not fields or fields[0] not in ("some", "full"):
                continue
            if resource == "cpu" and fields[0] == "full":
                continue  # Undefined for system-wide CPU pressure.
            totals = [x[6:] for x in fields[1:] if x.startswith("total=")]
            if len(totals) == 1 and totals[0].isascii() and totals[0].isdecimal():
                values[fields[0]] = int(totals[0])
        pressure[resource] = values
    swap = _counters(_read(proc_root, "vmstat"), ("pswpin", "pswpout"))
    memory = _counters(_read(proc_root, "meminfo"), ("MemAvailable", "SwapFree"), "kB")
    affinity = getattr(os, "sched_getaffinity", None)
    try:
        own_cpus = sorted(affinity(0)) if affinity else None
    except OSError:
        own_cpus = None
    return {"atNs": time.monotonic_ns(), "processCpuAffinity": own_cpus, "cpuTicks": cpu,
            "swapPages": swap, "memoryKiB": memory, "pressureTotalUs": pressure}


def _delta(before, after):
    if type(before) is not int or type(after) is not int or before < 0 or after < before:
        return None
    return after - before


def describe(before, after):
    elapsed = _delta(before.get("atNs"), after.get("atNs"))
    cpu = None
    first, last = before.get("cpuTicks"), after.get("cpuTicks")
    if (elapsed and isinstance(first, list) and isinstance(last, list)
            and len(first) == len(last) == 8):
        changes = [_delta(a, b) for a, b in zip(first, last)]
        if all(x is not None for x in changes) and sum(changes):
            total = sum(changes)
            cpu = {"executing": round(100 * sum(changes[i] for i in (0, 1, 2, 5, 6)) / total, 3),
                   "idle": round(100 * changes[3] / total, 3),
                   "iowait": round(100 * changes[4] / total, 3),
                   "steal": round(100 * changes[7] / total, 3)}
    swap = {key: _delta(before.get("swapPages", {}).get(key), after.get("swapPages", {}).get(key))
            if elapsed else None for key in ("pswpin", "pswpout")}
    pressure = {}
    for resource in ("cpu", "memory", "io"):
        pressure[resource] = {}
        for kind in (("some",) if resource == "cpu" else ("some", "full")):
            delta = _delta(before.get("pressureTotalUs", {}).get(resource, {}).get(kind),
                           after.get("pressureTotalUs", {}).get(resource, {}).get(kind))
            ratio = 100 * delta * 1000 / elapsed if elapsed and delta is not None else None
            pressure[resource][kind] = round(ratio, 3) if ratio is not None and ratio <= 100 else None
    return {"source": "allowlisted aggregate /proc counters", "readOnly": True,
            "scope": "system-wide including benchmark and other workloads",
            "windowSeconds": round(elapsed / 1e9, 6) if elapsed else None,
            "loadGeneratorCpuAffinity": {"before": before.get("processCpuAffinity"), "after": after.get("processCpuAffinity")},
            "cpuPercent": cpu, "swapPages": swap, "pressureStallPercent": pressure,
            "memoryKiB": {"before": before.get("memoryKiB", {}), "after": after.get("memoryKiB", {})},
            "descriptiveOnly": True, "acceptanceGateChanged": False,
            "caveat": "Endpoint snapshots are not atomic; iowait is approximate. Missing/reset counters are null; no causal attribution or sample exclusion."}
