"""Offline warmup/context contracts. No real socket, database, proc scan or model."""
import contextlib
import copy
import importlib.util
import io
import json
from pathlib import Path
import runpy
import socket
import subprocess
import sys
import tempfile
import time
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("measurement_context", ROOT / "benchmarks/measurement_context.py")
context = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(context)


class ContextTests(unittest.TestCase):
    def test_allowlisted_counters_exclude_guest_and_skip_cpu_full(self):
        files = {"stat": "cpu 100 20 50 800 10 3 7 10 999 888\ncpu0 9 9 9 9 9 9 9 9\n",
                 "vmstat": "pswpin 4\npswpout 8\npgfault 10000\n",
                 "meminfo": "MemAvailable: 4096 kB\nSwapFree: 1024 kB\nSecretField: 77 kB\n",
                 "pressure/cpu": "some avg10=0.00 total=200\nfull avg10=0.00 total=999\n"}
        with patch.object(context, "_read", side_effect=lambda _, n: files.get(n)) as read:
            result = context.snapshot()
        self.assertEqual(result["cpuTicks"], [100, 20, 50, 800, 10, 3, 7, 10])
        self.assertEqual(result["swapPages"], {"pswpin": 4, "pswpout": 8})
        self.assertEqual(result["memoryKiB"], {"MemAvailable": 4096, "SwapFree": 1024})
        self.assertEqual(result["pressureTotalUs"]["cpu"], {"some": 200})
        self.assertEqual({call.args[1] for call in read.call_args_list}, set(context._FILES))
        with self.assertRaises(ValueError): context._read(Path("/proc"), "environ")

    def test_bounded_read_and_unavailable_input(self):
        for content in ("x" * (context._LIMIT + 1),):
            with patch.object(Path, "open", return_value=io.StringIO(content)):
                self.assertIsNone(context._read(Path("/proc"), "stat"))
        with patch.object(Path, "open", side_effect=PermissionError):
            self.assertIsNone(context._read(Path("/proc"), "stat"))
        with patch.object(context, "_read", return_value=None):
            result = context.snapshot()
        self.assertIsNone(result["cpuTicks"])
        self.assertEqual(result["swapPages"], {})
        for bad in ("pswpin -1\n", "pswpin 1\npswpin 2\n", "pswpin false\n"):
            self.assertEqual(context._counters(bad, ("pswpin",)), {})

    @staticmethod
    def endpoints():
        before = {"atNs": 1_000_000_000, "cpuTicks": [100] * 8,
                  "swapPages": {"pswpin": 5, "pswpout": 9}, "memoryKiB": {"MemAvailable": 1000},
                  "pressureTotalUs": {"cpu": {"some": 20_000}, "io": {"full": 10}}}
        after = {"atNs": 3_000_000_000, "cpuTicks": [110, 100, 120, 160, 105, 101, 102, 102],
                 "swapPages": {"pswpin": 5, "pswpout": 12}, "memoryKiB": {"MemAvailable": 900},
                 "pressureTotalUs": {"cpu": {"some": 40_000}, "io": {"full": 10}}}
        return before, after

    def test_delta_context_is_descriptive_and_real_zero_is_distinct_from_missing(self):
        before, after = self.endpoints()
        original = copy.deepcopy((before, after))
        report = context.describe(before, after)
        self.assertEqual(report["windowSeconds"], 2.0)
        self.assertEqual(report["cpuPercent"], {"executing": 33.0, "idle": 60.0, "iowait": 5.0, "steal": 2.0})
        self.assertEqual(report["swapPages"], {"pswpin": 0, "pswpout": 3})
        self.assertEqual(report["pressureStallPercent"]["cpu"]["some"], 1.0)
        self.assertEqual(report["pressureStallPercent"]["io"]["full"], 0.0)
        self.assertIsNone(report["pressureStallPercent"]["memory"]["full"])
        self.assertTrue(report["readOnly"] and report["descriptiveOnly"])
        self.assertFalse(report["acceptanceGateChanged"])
        self.assertEqual((before, after), original)

    def test_reset_counters_missing_clock_and_invalid_pressure_are_not_zero(self):
        before, after = self.endpoints()
        after["cpuTicks"][4] = 99  # iowait may decrease: do not invent CPU usage.
        after["swapPages"]["pswpout"] = 8
        after["pressureTotalUs"]["cpu"]["some"] = 9_000_000
        report = context.describe(before, after)
        self.assertIsNone(report["cpuPercent"])
        self.assertIsNone(report["swapPages"]["pswpout"])
        self.assertIsNone(report["pressureStallPercent"]["cpu"]["some"])
        after["atNs"] = before["atNs"]
        self.assertIsNone(context.describe(before, after)["windowSeconds"])
        self.assertTrue(all(v is None for v in context.describe({}, {})["swapPages"].values()))


class MixedWarmupTests(unittest.TestCase):
    def run_fixture(self, root, warmup_operations=40, fail_warmup=False, fail_stream=False):
        events, sent = [], []

        class FakeSocket:
            def settimeout(self, *_): pass

        class Api:
            def request(self, *_): return 200, []
            def close(self): pass

        class Channel:
            socket = FakeSocket()
            last = None
            def send_json(self, value):
                self.last = value
                sent.append(value["id"])
            def wait(self, kind, key=None, **_):
                return {"status": "inserted", "id": key or "fixture"}
            def close(self): pass

        class Sse:
            socket = FakeSocket()
            def __init__(self, _): pass
            def connect(self): pass
            def read_event(self):
                if fail_stream:
                    raise AssertionError('synthetic SSE transport failure')
                time.sleep(.001)
                raise socket.timeout()
            def close(self): pass

        class Sampler:
            def __init__(self, _): pass
            def start(self): events.append("sampler.start")
            def stop(self): return {"available": False}

        class Metric:
            def __init__(self, errors, count): self.error_count, self.count = errors, count
            def summary(self): return {"errors": self.error_count, "operations": self.count}

        class Benchmark:
            suffix = "synthetic-fixture"
            users = []
            def __init__(self, _): pass
            def create_pair(self, _):
                return types.SimpleNamespace(sender=types.SimpleNamespace(api=Api()),
                       receiver=types.SimpleNamespace(api=Api()), conversation="fixture")
            def _message_channels(self, pairs): return [(Channel(), Channel()) for _ in pairs]
            def application_metrics(self):
                events.append("metrics")
                return {}
            def run_parallel(self, name, workers, operations, operation, units=1, *, fixed_clients=False):
                events.append(name)
                if name == "mixed-warmup-excluded" and fail_warmup: return Metric(1, operations)
                if fixed_clients:
                    for client in range(workers):
                        for index in range(operations // workers):operation(client,index)
                else:
                    for index in range(operations):operation(index % workers,index)
                return Metric(0, operations * units)

        fake = types.ModuleType("phase15_business_benchmark")
        fake.BusinessBenchmark, fake.SseClient, fake.ResourceSampler = Benchmark, Sse, Sampler
        fake.percentile = lambda values, _: max(values, default=0)
        fake_context = types.ModuleType("measurement_context")
        fake_context.snapshot = lambda: {}
        fake_context.describe = lambda *_: {"descriptiveOnly": True}
        destination = root / "mixed.json"
        argv = [str(ROOT / "benchmarks/function3_mixed.py"), "--server-pid", "1", "--operations", "80",
                "--warmup-operations", str(warmup_operations), "--capture-acks", "--output", str(destination)]
        with patch.dict(sys.modules, {"phase15_business_benchmark": fake, "measurement_context": fake_context}), \
             patch.object(sys, "argv", argv), patch("socket.socket", side_effect=AssertionError("real socket forbidden")), \
             contextlib.redirect_stdout(io.StringIO()):
            if fail_stream:
                with self.assertRaisesRegex(AssertionError, 'SSE'):
                    runpy.run_path(argv[0], run_name='__main__')
                self.assertFalse(destination.exists())
                self.assertNotIn('mixed-http-ws-sse', events)
                return
            if fail_warmup:
                with self.assertRaisesRegex(AssertionError, "warmup errors"):
                    runpy.run_path(argv[0], run_name="__main__")
                self.assertFalse(destination.exists())
                self.assertNotIn("mixed-http-ws-sse", events)
                return
            runpy.run_path(argv[0], run_name="__main__")
        return json.loads(destination.read_text(encoding="utf-8")), events, sent

    def test_warmup_uses_distinct_ids_and_is_excluded_from_metrics_and_captured_acks(self):
        with tempfile.TemporaryDirectory() as folder:
            report, events, sent = self.run_fixture(Path(folder))
        self.assertEqual(report["durableChatAckSamples"], 24)
        self.assertEqual(len(report["ackSamples"]), 24)
        self.assertTrue(all("-measured-" in a["messageId"] for a in report["ackSamples"]))
        self.assertEqual(sum("-warmup-" in key for key in sent), 12)
        self.assertEqual(len(sent), len(set(sent)))
        for client in range(4):
            self.assertEqual(sum(f"-warmup-{client}-" in key for key in sent), 3)
        self.assertFalse(report["warmup"]["includedInMeasuredSamples"])
        self.assertTrue(report['clientSchedule']['verified'])
        self.assertEqual(report['residentStreams']['alive'], 4)
        self.assertEqual(report['residentStreams']['failures'], 0)
        self.assertEqual(report["warmup"]["metric"]["operations"], 40)
        self.assertLess(events.index("mixed-warmup-excluded"), events.index("metrics"))
        self.assertLess(events.index("metrics"), events.index("mixed-http-ws-sse"))

    def test_default_zero_and_warmup_error_are_not_silent_successes(self):
        with tempfile.TemporaryDirectory() as folder:
            report, events, _ = self.run_fixture(Path(folder), warmup_operations=0)
            self.assertEqual(report["durableChatAckSamples"], 24)
            self.assertIsNone(report["warmup"]["metric"])
            self.assertNotIn("mixed-warmup-excluded", events)
        with tempfile.TemporaryDirectory() as folder:
            self.run_fixture(Path(folder), fail_warmup=True)

    def test_measured_mix_is_identical_for_each_client_not_only_globally(self):
        with tempfile.TemporaryDirectory() as folder:
            report, _, sent = self.run_fixture(Path(folder))
        self.assertEqual(report['durableChatAckSamples'], 24)
        for client in range(4):
            self.assertEqual(sum(f'-measured-{client}-' in key for key in sent), 6,
                             'each client must execute the same 50/20/30 sequence')

    def test_dead_resident_stream_is_not_a_successful_mixed_workload(self):
        with tempfile.TemporaryDirectory() as folder:
            self.run_fixture(Path(folder), fail_stream=True)

    def test_invalid_warmup_is_rejected_before_service_or_database_access(self):
        mixed = ROOT / "benchmarks/function3_mixed.py"
        harness = ROOT / "scripts/function3/validation/phase47_benchmark.py"
        for script, flag, required in ((mixed, "--warmup-operations", ["--server-pid", "1", "--output", "unused.json"]),
                                       (harness, "--mixed-warmup-operations", [])):
            for value in ("-40", "11", "120"):
                with self.subTest(script=script.name, value=value):
                    result = subprocess.run([sys.executable, "-B", str(script), "--operations", "80", flag, value, *required],
                                            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn("warmup", result.stderr.lower())
                    self.assertIn("multiple of 10", result.stderr)

    def test_incomplete_measured_client_cycles_are_rejected_before_access(self):
        for script, required in (
            (ROOT / 'benchmarks/function3_mixed.py', ['--server-pid', '1', '--output', 'unused.json']),
            (ROOT / 'scripts/function3/validation/phase47_benchmark.py', ['--diagnostic']),
        ):
            result = subprocess.run([sys.executable, '-B', str(script), '--operations', '81', *required],
                                    capture_output=True, text=True, encoding='utf-8', timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('multiple of 10 per worker', result.stderr)

    def test_harness_forwards_and_hashes_the_exact_protocol(self):
        source = (ROOT / "scripts/function3/validation/phase47_benchmark.py").read_text(encoding="utf-8")
        self.assertIn("'--warmup-operations',str(a.mixed_warmup_operations)", source)
        self.assertIn("'mixedWarmupOperations':a.mixed_warmup_operations", source)
        self.assertIn("'measurementContextSourceSha256'", source)
        self.assertIn("entry['measurementContext'] = mixed['measurementContext']", source)
        self.assertIn("'observationWindow'", source)
        self.assertIn("mixedClientSchedule='fixed-per-client-v1'", source)
        self.assertIn("entry['clientSchedule'] = mixed['clientSchedule']", source)
        self.assertIn("entry['residentStreams'] = mixed['residentStreams']", source)
        self.assertLess(source.index("if not 0 <= a.mixed_warmup_operations"), source.index("ROOT.mkdir("))


class PlacementTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location("benchmark_placement", ROOT / "scripts/function3/validation/benchmark_placement.py")
        cls.placement = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.placement)

    def resolve(self, server="2,3", load="0,1", allowed=(0, 1, 2, 3), taskset="/usr/bin/taskset"):
        with patch.object(self.placement.os, "sched_getaffinity", return_value=set(allowed), create=True), \
             patch.object(self.placement.shutil, "which", return_value=taskset):
            return self.placement.resolve_placement(server, load)

    def test_default_preserves_inheritance_and_explicit_sets_are_disjoint(self):
        plan = self.resolve(None, None)
        command = ["owned-server", "--bounded"]
        self.assertEqual(self.placement.placed_command(plan, "server", command), command)
        self.assertEqual(plan["mode"], "inherited")
        plan = self.resolve("3,2", "1,0")
        self.assertEqual(plan["serverCpus"], [2, 3])
        self.assertEqual(self.placement.placed_command(plan, "server", command),
                         ["/usr/bin/taskset", "--cpu-list", "2,3", *command])
        self.assertEqual(self.placement.placed_command(plan, "load", ["wrk"]),
                         ["/usr/bin/taskset", "--cpu-list", "0,1", "wrk"])
        self.assertEqual(command, ["owned-server", "--bounded"])
        with self.assertRaises(ValueError): self.placement.placed_command(plan, "database", command)

    def test_invalid_overlapping_unavailable_and_missing_tool_fail_closed(self):
        for server, load in (("", "0"), ("2,2", "0,1"), ("2-3", "0,1"),
                             ("2,3;true", "0,1"), ("-1", "0"), ("2", None),
                             ("2,3", "1,2"), ("4", "0"), ("1," * 65 + "2", "0")):
            with self.subTest(server=server, load=load), self.assertRaises(ValueError):
                self.resolve(server, load)
        with self.assertRaises(ValueError): self.resolve(taskset=None)
        with patch.object(self.placement.os, "sched_getaffinity", None, create=True):
            with self.assertRaises(ValueError): self.placement.resolve_placement("2,3", "0,1")

    def test_observed_owned_server_affinity_must_match_request(self):
        plan = self.resolve()
        with patch.object(self.placement.os, "sched_getaffinity", return_value={2, 3}, create=True) as read:
            observed = self.placement.verify_server_placement(plan, 123)
        read.assert_called_once_with(123)
        self.assertTrue(observed["explicitPlacementVerified"])
        with patch.object(self.placement.os, "sched_getaffinity", return_value={0, 1, 2, 3}, create=True):
            with self.assertRaises(RuntimeError): self.placement.verify_server_placement(plan, 123)

    def test_harness_records_placement_and_rejects_overlap_before_runtime(self):
        harness = ROOT / "scripts/function3/validation/phase47_benchmark.py"
        source = harness.read_text(encoding="utf-8")
        self.assertLess(source.index("placement = resolve_placement("), source.index("ROOT.mkdir("))
        for fragment in ("['configuration']['cpuPlacement']", "'placementSourceSha256'",
                         "placed_command(placement,'server'", "placed_command(placement,'load'",
                         "verify_server_placement(placement,process.pid)", "['loadGeneratorCpuAffinity']"):
            self.assertIn(fragment, source)
        result = subprocess.run([sys.executable, "-B", str(harness), "--server-cpus", "2,3", "--load-cpus", "1,2"],
                                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("disjoint", result.stderr)


class AckStageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = ROOT / "scripts/function3/validation"
        spec = importlib.util.spec_from_file_location("measurement_noise", folder / "measurement_noise.py")
        noise = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(noise)
        spec = importlib.util.spec_from_file_location("chat_ack_stages", folder / "chat_ack_stages.py")
        cls.stages = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"measurement_noise": noise}):
            spec.loader.exec_module(cls.stages)

    @staticmethod
    def trace():
        return {"queueUs": 1000, "poolAcquireUs": 100, "commitStartUs": 2000,
                "commitUs": 3000, "ackReadyUs": 5500}

    def test_all_samples_retained_and_tail_is_joined_by_synthetic_identity(self):
        samples = [{"messageId": str(n), "rttMs": n + 10.0} for n in range(1, 201)]
        traces = {str(n): self.trace() for n in range(1, 201)}
        result = self.stages.analyse_ack_stages(samples, traces)
        self.assertEqual(result["pairedSamples"], 200)
        self.assertEqual(result["slowestOnePercent"]["samples"], 2)
        self.assertEqual(result["allSamples"]["commitUs"]["p99"], 3.0)
        self.assertGreater(result["slowestOnePercent"]["stages"]["clientRttMs"]["p50"], 200)
        self.assertEqual(result["allSamples"]["clientTransportSchedulingResidualMs"]["samples"], 200)
        self.assertFalse(result["rawIdentifiersReturned"] or result["acceptanceGateChanged"])
        self.assertEqual(result["outliersRemoved"], 0)
        self.assertNotIn("messageId", json.dumps(result))
        traces["1"]["queueUs"] = -1
        result = self.stages.analyse_ack_stages(samples, traces)
        self.assertEqual(result["allSamples"]["queueUs"]["samples"], 199)

    def test_missing_pairs_invalid_timings_and_overlap_are_rejected(self):
        samples = [{"messageId": "1", "rttMs": 10.0}]
        for invalid in ({}, {"1": {**self.trace(), "commitUs": -1}},
                        {"1": {**self.trace(), "queueUs": True}},
                        {"1": {**self.trace(), "ackReadyUs": 1}}):
            with self.subTest(trace=invalid), self.assertRaises(ValueError):
                self.stages.analyse_ack_stages(samples, invalid)
        for invalid in ([], samples * 2, [{"messageId": "1", "rttMs": float("nan")}],
                        [{"messageId": "secret-looking-id", "rttMs": 10}]):
            with self.subTest(samples=invalid), self.assertRaises(ValueError):
                self.stages.analyse_ack_stages(invalid, {"1": self.trace()})

    def test_trace_reader_is_bounded_and_does_not_return_raw_log_data(self):
        blob = b"irrelevant private test startup line\n" + self.stages.MARKER.encode() + json.dumps({"messageId": 1, **self.trace(), "ignored": "never-return"}).encode() + b"\n"
        def read(content):
            with patch.object(Path, "stat", return_value=types.SimpleNamespace(st_size=len(content))), \
                 patch.object(Path, "open", return_value=io.BytesIO(content)):
                return self.stages.read_traces("unused-synthetic-server.log")
        self.assertEqual(read(blob), {"1": self.trace()})
        self.assertNotIn("never-return", json.dumps(read(blob)))
        for invalid in (blob + blob, b"x" * 65537, self.stages.MARKER.encode() + b"invalid\n"):
            with self.subTest(bytes=len(invalid)), self.assertRaises(ValueError): read(invalid)
        with patch.object(Path, "stat", return_value=types.SimpleNamespace(st_size=self.stages.MAX_LOG_BYTES + 1)):
            with self.assertRaises(ValueError): self.stages.read_traces("unused")

    def test_trace_mode_rejected_before_runtime_unless_explicit_diagnostic(self):
        harness = ROOT / "scripts/function3/validation/phase47_benchmark.py"
        for arguments in (["--trace-acks"], ["--trace-acks", "--diagnostic", "--operations", "40000"]):
            result = subprocess.run([sys.executable, "-B", str(harness), *arguments], capture_output=True,
                                    text=True, encoding="utf-8", errors="replace", timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("ACK tracing requires diagnostic mode", result.stderr)
        source = harness.read_text(encoding="utf-8")
        self.assertIn("elif a.diagnostic:command+=['--observe-database',db]", source)
        self.assertIn("if a.trace_acks:command+=['--capture-acks']", source)
        self.assertIn("'ackStagesSourceSha256'", source)

    @staticmethod
    def sql_trace():
        return {**AckStageTests.trace(), "preCommitSqlCalls": 3, "preCommitSqlTotalUs": 1200,
                "preCommitSqlMaxUs": 700, "preCommitSqlTruncated": False, "preCommitThreadCpuUs": 400}

    def test_sql_timings_are_numeric_bounded_and_cpu_is_not_added_to_sql(self):
        result = self.stages.analyse_ack_stages([{"messageId": "1", "rttMs": 10.0}], {"1": self.sql_trace()})
        sql = result["sqlTiming"]
        self.assertTrue(sql["available"] and sql["cpuOverlapsSql"])
        self.assertFalse(sql["includesCommit"])
        self.assertEqual(sql["allSamples"]["callCount"]["p99"], 3)
        self.assertEqual(sql["allSamples"]["sqlTotalMs"]["p99"], 1.2)
        self.assertEqual(sql["allSamples"]["sqlMaxMs"]["p99"], 0.7)
        self.assertEqual(sql["allSamples"]["threadCpuMs"]["p99"], 0.4)
        self.assertEqual(sql["allSamples"]["otherBeforeCommitMs"]["p99"], 0.8)
        self.assertNotIn("messageId", json.dumps(result))

    def test_old_schema_and_unsupported_thread_clock_are_unavailable_not_zero(self):
        sample = [{"messageId": "1", "rttMs": 10.0}]
        self.assertFalse(self.stages.analyse_ack_stages(sample, {"1": self.trace()})["sqlTiming"]["available"])
        trace = {**self.sql_trace(), "preCommitThreadCpuUs": -1}
        cpu = self.stages.analyse_ack_stages(sample, {"1": trace})["sqlTiming"]["allSamples"]["threadCpuMs"]
        self.assertEqual(cpu["samples"], 0)
        self.assertIsNone(cpu["p99"])

    def test_partial_truncated_mixed_or_impossible_sql_trace_is_rejected(self):
        base = self.sql_trace()
        invalids = [{k: v for k, v in base.items() if k != "preCommitThreadCpuUs"}]
        invalids += [{**base, key: value} for key, value in (
            ("preCommitSqlCalls", True), ("preCommitSqlCalls", 65), ("preCommitSqlCalls", 0),
            ("preCommitSqlTotalUs", -1), ("preCommitSqlTotalUs", 4000),
            ("preCommitSqlMaxUs", 1300), ("preCommitSqlTruncated", True),
            ("preCommitSqlTruncated", 0), ("preCommitThreadCpuUs", -2),
            ("preCommitThreadCpuUs", 4000), ("preCommitThreadCpuUs", float("nan")))]
        for trace in invalids:
            with self.subTest(trace=trace), self.assertRaises(ValueError):
                self.stages.analyse_ack_stages([{"messageId": "1", "rttMs": 10.0}], {"1": trace})
        with self.assertRaises(ValueError):
            self.stages.analyse_ack_stages([{"messageId": str(n), "rttMs": 10.0} for n in (1, 2)],
                                           {"1": base, "2": self.trace()})

    def test_reader_retains_only_allowlisted_sql_fields(self):
        row = {"messageId": 1, **self.sql_trace(), "sql": "private query", "parameters": "private values"}
        blob = self.stages.MARKER.encode() + json.dumps(row).encode() + b"\n"
        with patch.object(Path, "stat", return_value=types.SimpleNamespace(st_size=len(blob))), \
             patch.object(Path, "open", return_value=io.BytesIO(blob)):
            self.assertEqual(self.stages.read_traces("unused"), {"1": self.sql_trace()})


if __name__ == "__main__":
    unittest.main()
