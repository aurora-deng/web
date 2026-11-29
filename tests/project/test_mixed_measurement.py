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
    def run_fixture(self, root, warmup_operations=40, fail_warmup=False):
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
            def run_parallel(self, name, workers, operations, operation, units=1):
                events.append(name)
                if name == "mixed-warmup-excluded" and fail_warmup: return Metric(1, operations)
                for index in range(operations): operation(index % workers, index)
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

    def test_harness_forwards_and_hashes_the_exact_protocol(self):
        source = (ROOT / "scripts/function3/validation/phase47_benchmark.py").read_text(encoding="utf-8")
        self.assertIn("'--warmup-operations',str(a.mixed_warmup_operations)", source)
        self.assertIn("'mixedWarmupOperations':a.mixed_warmup_operations", source)
        self.assertIn("'measurementContextSourceSha256'", source)
        self.assertIn("entry['measurementContext'] = mixed['measurementContext']", source)
        self.assertIn("'observationWindow'", source)
        self.assertLess(source.index("if not 0 <= a.mixed_warmup_operations"), source.index("ROOT.mkdir("))


if __name__ == "__main__":
    unittest.main()
