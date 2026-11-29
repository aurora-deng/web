"""Explicit, disjoint benchmark CPU placement; never changes an existing process."""
import os
import re
import shutil


def _parse(value):
    if value is None:
        return None
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,4}(?:,[0-9]{1,4}){0,63}", value):
        raise ValueError("CPU lists must be bounded comma-separated nonnegative integers")
    values = [int(part) for part in value.split(",")]
    if len(set(values)) != len(values):
        raise ValueError("CPU lists must not contain duplicate entries")
    return sorted(values)


def resolve_placement(server, load):
    server, load = _parse(server), _parse(load)
    if (server is None) != (load is None):
        raise ValueError("Specify both --server-cpus and --load-cpus, or neither")
    if server is not None and set(server) & set(load):
        raise ValueError("Server and load-generator CPU sets must be disjoint")
    affinity = getattr(os, "sched_getaffinity", None)
    try:
        allowed = sorted(affinity(0)) if affinity else None
    except OSError:
        allowed = None
    taskset = None
    if server is not None:
        if allowed is None or not (set(server) | set(load)) <= set(allowed):
            raise ValueError("Explicit CPU sets must be within this Linux harness's available affinity")
        taskset = shutil.which("taskset")
        if not taskset:
            raise ValueError("Existing taskset required; this harness does not install dependencies")
    return {"mode": "explicit-disjoint" if server is not None else "inherited",
            "serverCpus": server, "loadCpus": load, "inheritedCpus": allowed,
            "tasksetExecutable": taskset}


def placed_command(placement, role, command):
    if role not in ("server", "load"):
        raise ValueError("Unknown benchmark process role")
    cpus = placement[role + "Cpus"]
    prefix = [placement["tasksetExecutable"], "--cpu-list", ",".join(map(str, cpus))] if cpus else []
    return prefix + list(command)


def verify_server_placement(placement, pid):
    affinity = getattr(os, "sched_getaffinity", None)
    actual = sorted(affinity(pid)) if affinity else None
    if placement["serverCpus"] is not None and actual != placement["serverCpus"]:
        raise RuntimeError("Owned benchmark server CPU affinity differs from the recorded configuration")
    return {"requestedCpus": placement["serverCpus"], "observedCpus": actual,
            "explicitPlacementVerified": placement["serverCpus"] is not None}
