"""数据库范围保护的离线回归；不连接数据库、不启动服务、不读取凭据。"""
import copy
import io
import json
import runpy
import types
from contextlib import ExitStack, redirect_stdout
from unittest.mock import MagicMock, patch
import importlib.util
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("benchmark_databases", ROOT / "scripts/function3/validation/benchmark_databases.py")
databases = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(databases)


class DatabaseScopeTests(unittest.TestCase):
    def trace_plan(self, **overrides):
        arguments = dict(diagnostic=True, trace_acks=True,
                         allowed_databases=[databases.BASELINE_DATABASE])
        arguments.update(overrides)
        return databases.resolve_database_plan(**arguments)

    def test_both_trace_variants_select_the_same_explicit_actual_target(self):
        plan = self.trace_plan()
        connections = [databases.checked_connection(plan, variant) for variant in ("baseline", "current")]
        self.assertEqual(connections[0], connections[1])
        self.assertEqual(connections[0][0], databases.BASELINE_DATABASE)
        self.assertEqual(connections[0][1].split("dbname=")[1], databases.BASELINE_DATABASE)
        self.assertNotIn(databases.CURRENT_DATABASE, connections[0][1])
        self.assertEqual(plan["allowedDatabases"], [databases.BASELINE_DATABASE])

    def test_trace_requires_one_explicit_allowed_baseline_database(self):
        for allowed in (None, [], [databases.CURRENT_DATABASE], list(databases.TEST_DATABASES),
                        [databases.BASELINE_DATABASE] * 2, ["phase11"], ["function3_baseline_test options=unsafe"]):
            with self.subTest(allowed=allowed), self.assertRaises(ValueError):
                self.trace_plan(allowed_databases=allowed)
        with self.assertRaises(ValueError):
            self.trace_plan(diagnostic=False)

    def test_explicit_scope_rejects_ordinary_two_database_run_before_use(self):
        with self.assertRaises(ValueError):
            databases.resolve_database_plan(allowed_databases=[databases.BASELINE_DATABASE])
        for arguments in ({}, {"diagnostic": True}):
            plan = databases.resolve_database_plan(**arguments)
            self.assertEqual(databases.checked_connection(plan, "current")[0], databases.CURRENT_DATABASE)

    def test_same_binary_modes_retain_one_database_behavior(self):
        for mode in ("calibration", "postgres_tuning"):
            plan = databases.resolve_database_plan(**{mode: True}, allowed_databases=[databases.BASELINE_DATABASE])
            for variant in ("baseline", "current"):
                self.assertEqual(databases.checked_connection(plan, variant)[0], databases.BASELINE_DATABASE)

    def test_changed_scope_or_route_is_rejected_at_connection_boundary(self):
        for mutation in ("route", "scope", "extra", "production"):
            plan = copy.deepcopy(self.trace_plan())
            if mutation == "route": plan["variants"]["current"] = databases.CURRENT_DATABASE
            if mutation == "scope": plan["allowedDatabases"] = []
            if mutation == "extra": plan["allowedDatabases"].append(databases.CURRENT_DATABASE)
            if mutation == "production": plan["variants"]["current"] = "phase11"
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                databases.checked_connection(plan, "current")
        with self.assertRaises(ValueError):
            databases.checked_connection(self.trace_plan(), "unknown")

    def test_missing_scope_is_rejected_by_actual_cli_before_environment_access(self):
        harness = ROOT / "scripts/function3/validation/phase47_benchmark.py"
        for options in ([], ["--allowed-database", databases.CURRENT_DATABASE],
                        ["--allowed-database", databases.BASELINE_DATABASE, "--allowed-database", databases.CURRENT_DATABASE]):
            result = subprocess.run([sys.executable, "-B", str(harness), "--diagnostic", "--trace-acks", *options],
                                    capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("--allowed-database function3_baseline_test", result.stderr)
            self.assertNotIn("fcntl", result.stderr)
            self.assertNotIn("Traceback", result.stderr)

    def test_harness_uses_checked_plan_for_reset_and_service_and_disables_trace_migrations(self):
        source = (ROOT / "scripts/function3/validation/phase47_benchmark.py").read_text(encoding="utf-8")
        self.assertLess(source.index("database_plan = resolve_database_plan("), source.index("credentials = benchmark_credentials("))
        self.assertLess(source.index("database_plan = resolve_database_plan("), source.index("ROOT.mkdir("))
        self.assertIn("db, connection = checked_connection(database_plan, variant)", source)
        self.assertIn("'WEB_PHASE11_DATABASE':connection", source)
        self.assertNotIn("db='function3_baseline_test' if", source)
        self.assertIn("if a.trace_acks and pending_migrations:", source)
        self.assertLess(source.index("if a.trace_acks and pending_migrations:"), source.index("for migration in pending_migrations:"))
        self.assertLess(source.index("identities[database] = verify_test_cluster("), source.index("for migration in pending_migrations:"))
        self.assertIn("summary['configuration']['databasePlan'] = database_plan", source)
        self.assertIn("'databaseScopeSourceSha256'", source)


class HarnessTargetTests(unittest.TestCase):
    def run_harness(self, missing_migration=False):
        """运行未经改写的 harness；替身截住全部文件、进程、套接字与 PG 边界。"""
        class TwoTargetsObserved(Exception):
            pass
        placement = types.ModuleType("benchmark_placement")
        placement.resolve_placement = lambda *_: dict(mode="inherited", serverCpus=None, loadCpus=None, inheritedCpus=None)
        placement.placed_command = lambda _, role, command: command
        placement.verify_server_placement = lambda *_: {}
        settings = types.ModuleType("postgres_settings")
        for name in ("capture_settings", "record_round_settings", "verify_test_cluster", "psql_environment",
                     "capture_activity", "activity_delta", "benchmark_environment", "benchmark_credentials"):
            setattr(settings, name, MagicMock())
        settings.verify_test_cluster.return_value = {}
        settings.benchmark_environment.return_value = {}
        settings.psql_environment.return_value = {}
        settings.activity_delta.side_effect = lambda *_: {}
        stages = types.ModuleType("chat_ack_stages")
        stages.read_traces = MagicMock(return_value={})
        stages.analyse_ack_stages = MagicMock(return_value={})
        fcntl = types.ModuleType("fcntl")
        fcntl.LOCK_EX, fcntl.LOCK_NB, fcntl.flock = 1, 2, MagicMock()
        mixed = {"durableChatAckMs": {"p99": 1}, "mixed": {"errors": 0},
                 "measurementContext": {}, "warmup": {}, "ackSamples": [], "durableChatAckSamples": 1,
                 "clientSchedule": {"version": "fixed-per-client-v1", "verified": True},
                 "residentStreams": {"expected": 4, "alive": 4, "failures": 0, "failureTypes": []}}
        def read_text(path, *args, **kwargs):
            if path.name.endswith("mixed.json"): return json.dumps(mixed)
            if path.name.endswith("tree.json"): return '{"latencyMs": {}}'
            if path.name == "stat": return "123 (owned-test) " + " ".join(["1"] * 20)
            return "performance"
        def open_file(path, *args, **kwargs):
            stream = MagicMock()
            stream.name = str(path)
            return stream
        def check_output(command, **kwargs):
            return "Requests/sec: 123.4" if command[0] == "wrk" else ""
        owned_process = MagicMock(pid=123)
        owned_process.poll.return_value = None
        arguments = [str(ROOT / "scripts/function3/validation/phase47_benchmark.py"),
                     "--diagnostic", "--trace-acks", "--allowed-database", databases.BASELINE_DATABASE]
        imports = {"benchmark_placement": placement, "postgres_settings": settings,
                   "chat_ack_stages": stages, "benchmark_databases": databases, "fcntl": fcntl}
        with ExitStack() as stack:
            stack.enter_context(patch.dict(sys.modules, imports))
            stack.enter_context(patch.object(sys, "argv", arguments))
            stack.enter_context(patch.object(sys, "path", [str(ROOT / "scripts/function3/validation"), *sys.path]))
            for name, value in (("is_dir", True), ("is_file", True), ("exists", False),
                                ("read_bytes", b"synthetic-binary")):
                stack.enter_context(patch.object(Path, name, return_value=value))
            stack.enter_context(patch.object(Path, "resolve", lambda path, **kwargs: path))
            stack.enter_context(patch.object(Path, "read_text", read_text))
            stack.enter_context(patch.object(Path, "open", open_file))
            stack.enter_context(patch.object(Path, "glob", return_value=[Path("999_missing.sql")] if missing_migration else []))
            stack.enter_context(patch.object(Path, "mkdir"))
            stack.enter_context(patch.object(Path, "write_text"))
            stack.enter_context(patch("shutil.copytree"))
            stack.enter_context(patch("socket.socket")).return_value.__enter__.return_value.connect_ex.return_value = 1
            stack.enter_context(patch("os.uname", return_value=types.SimpleNamespace(release="synthetic"), create=True))
            stack.enter_context(patch("os.getloadavg", return_value=(0, 0, 0), create=True))
            stack.enter_context(patch("os.kill"))
            stack.enter_context(patch("time.sleep"))
            calls = stack.enter_context(patch("subprocess.run", return_value=types.SimpleNamespace(returncode=0)))
            stack.enter_context(patch("subprocess.check_output", side_effect=check_output))
            launches = stack.enter_context(patch("subprocess.Popen", side_effect=[owned_process, TwoTargetsObserved()]))
            with redirect_stdout(io.StringIO()):
                with self.assertRaisesRegex(RuntimeError, "禁止隐式迁移") if missing_migration else self.assertRaises(TwoTargetsObserved):
                    runpy.run_path(arguments[0], run_name="__main__")
        return calls, launches, settings

    def test_actual_reset_and_server_connections_for_both_variants_stay_in_scope(self):
        calls, launches, settings = self.run_harness()
        resets = [call.args[0] for call in calls.call_args_list if "TRUNCATE " in " ".join(call.args[0])]
        self.assertEqual(len(resets), 2)
        self.assertEqual(launches.call_count, 2)
        for command in resets:
            self.assertIn("dbname=" + databases.BASELINE_DATABASE, command[2])
            self.assertNotIn(databases.CURRENT_DATABASE, " ".join(command))
        for call in launches.call_args_list:
            connection = call.kwargs["env"]["WEB_PHASE11_DATABASE"]
            self.assertIn("dbname=" + databases.BASELINE_DATABASE, connection)
            self.assertNotIn(databases.CURRENT_DATABASE, connection)
        self.assertEqual(settings.verify_test_cluster.call_count, 3)
        for call in settings.verify_test_cluster.call_args_list:
            self.assertEqual(call.args[2], databases.BASELINE_DATABASE)

    def test_missing_schema_never_migrates_resets_or_launches_in_trace_mode(self):
        calls, launches, _ = self.run_harness(missing_migration=True)
        self.assertEqual(launches.call_count, 0)
        self.assertEqual(calls.call_count, 0)


if __name__ == "__main__":
    unittest.main()
