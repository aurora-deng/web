"""使用固定合成数据测量 Tool/Skill 分派成本；不连接服务或真实数据库。"""
from __future__ import annotations

import argparse
import gc
import hashlib
import json
from pathlib import Path
import platform
import statistics
import sys
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--implementation-root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--iterations", type=int, default=1000)
    parser.add_argument("--rounds", type=int, default=9)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not 100 <= args.iterations <= 10000 or not 5 <= args.rounds <= 20:
        parser.error("iterations 必须为 100–10000，rounds 必须为 5–20")
    if args.output.exists():
        parser.error("输出文件已存在，请使用新的证据路径")
    sys.path.insert(0, str(args.implementation_root.resolve(strict=True)))
    from backend.agent.tool_runtime.registry import default_registry
    from backend.agent.tool_runtime.runtime import ToolRuntime
    from backend.agent.tool_runtime.skills import SkillRuntime
    from backend.agent.tool_runtime.sources import Binding, observed

    class CountingAudit:
        # 保留每次调用的审计路径和记录构造，仅排除磁盘及保存列表的成本。
        count = 0
        def append(self, record):
            self.count += 1

    class OwnerStore:
        def authorize(self, actor, name, parameters):
            return actor == "benchmark"

    registry = default_registry()
    audit = CountingAudit()
    tools = ToolRuntime(registry, audit)
    rows = [{"id": str(i), "text": "synthetic " * 16} for i in range(200)]
    tools.bind("chat.search", Binding("benchmark.synthetic", lambda actor, name, p: actor == "benchmark",
               read=lambda p, context: observed(rows[:5] if p["query"] == "small" else rows, "benchmark.synthetic")))
    skills = SkillRuntime(tools, OwnerStore())
    small = {"query": "small", "scope": "workspace", "limit": 5}
    large = {"query": "bounded", "scope": "workspace", "limit": 5}
    def construct_registry():
        fresh = default_registry()
        return {"ok": fresh.tool("chat.search").max_items > 0, "value": [0] * 5, "truncated": False}
    cases = {
        "registry_construct": construct_registry,
        "tool_small": lambda: tools.call("chat.search", small, actor_id="benchmark", trace_id="bench"),
        "skill_small": lambda: skills.invoke("chat.recall", small, actor_id="benchmark", trace_id="bench"),
        "tool_bounded_200_to_5": lambda: tools.call("chat.search", large, actor_id="benchmark", trace_id="bench"),
        "skill_bounded_200_to_5": lambda: skills.invoke("chat.recall", large, actor_id="benchmark", trace_id="bench"),
    }
    for name, call in cases.items():
        result = call()
        assert result["ok"] is True and len(result["value"]) == 5, name
        assert result["truncated"] == ("bounded" in name), name
        for _ in range(100):
            call()
    samples = {name: [] for name in cases}
    names = list(cases)
    for round_number in range(args.rounds):
        # 每轮轮换顺序；所有样本保留，不选择最快轮次。
        for name in names[round_number % len(names):] + names[:round_number % len(names)]:
            gc.collect()
            started = time.perf_counter_ns()
            for _ in range(args.iterations):
                result = cases[name]()
            elapsed = time.perf_counter_ns() - started
            assert result["ok"] is True, name
            samples[name].append(elapsed / args.iterations / 1000)
    result = {"schema": "agent-runtime-microbenchmark-v1", "python": platform.python_version(),
              "iterationsPerRound": args.iterations, "rounds": args.rounds,
              "warmupCallsPerCase": 100, "databaseAccessed": False, "networkUsed": False,
              "auditMode": "construct-and-count-no-disk", "allSamplesRetained": True,
              "implementationHashes": {name: hashlib.sha256((args.implementation_root / "backend/agent/tool_runtime" / name).read_bytes()).hexdigest()
                                       for name in ("catalog.py", "registry.py", "runtime.py", "skills.py")},
              "cases": {name: {"medianUs": statistics.median(values), "roundMeanUs": values}
                        for name, values in samples.items()}, "auditRecords": audit.count}
    assert audit.count == 12 * (args.iterations * args.rounds + 101)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, ensure_ascii=False, indent=2)
    print(json.dumps({name: round(statistics.median(values), 3) for name, values in samples.items()}))


if __name__ == "__main__":
    main()
