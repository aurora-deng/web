"""Local startup validation; synthetic paths, no desktop/network process."""
from contextlib import redirect_stdout, redirect_stderr
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('desktop_launcher', ROOT / 'scripts/client/run_desktop.py')
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


class DesktopLauncher(unittest.TestCase):
    def setUp(self):
        base = ROOT / 'build-client/launcher-checks'
        base.mkdir(parents=True, exist_ok=True)
        self.root = Path(tempfile.mkdtemp(prefix='synthetic-', dir=base))
        self.binary = self.root / 'desktop with spaces.exe'
        self.binary.write_bytes(b'synthetic-not-executed')
        self.python = self.root / 'python.exe'
        self.python.write_bytes(b'synthetic-interpreter-not-executed')
        self.interpreter = patch.object(launcher.sys, 'executable', str(self.python))
        self.interpreter.start()
        self.addCleanup(self.interpreter.stop)
        self.frontend = self.root / 'frontend'
        self.frontend.mkdir()
        (self.frontend / 'index.html').write_text('<html></html>', encoding='utf-8')
        self.runtime = self.root / 'mcp-runtime'
        self.runtime.mkdir()
        for name in launcher.RUNTIME_FILES:
            (self.runtime / name).write_bytes(b'synthetic-not-executed')
        self.argv = ['--binary', str(self.binary), '--frontend', str(self.frontend),
                     '--data-dir', str(self.root / 'private')]

    def command(self, *extra):
        return launcher.build_command(launcher.options([*self.argv, *extra]))

    def test_existing_interpreter_is_always_forwarded_in_desktop_mode(self):
        command = self.command()
        self.assertEqual(command[command.index('--python') + 1], str(Path(sys.executable).resolve()))
        self.assertEqual(command[command.index('--ui') + 1], 'desktop')
        self.assertEqual(command[0], str(self.binary))
        self.assertFalse((self.root / 'private').exists())

    def test_trust_and_connection_options_are_preserved(self):
        command = self.command('--server', 'localhost', '--tls-port', '19062',
                               '--connect-host', '127.0.0.1', '--certificate-sha256', 'a' * 64,
                               '--port', '18099', '--stop-file', str(self.root / 'stop.request'))
        flags = dict(zip(command[1::2], command[2::2]))
        self.assertEqual(flags['--tls-port'], '19062')
        self.assertEqual(flags['--certificate-sha256'], 'a' * 64)
        self.assertEqual(flags['--connect-host'], '127.0.0.1')

    def test_missing_package_blocks_launch_without_storage_changes(self):
        (self.runtime / 'mcp_client.py').unlink()
        with self.assertRaises(launcher.LaunchError):
            self.command()
        self.assertFalse((self.root / 'private').exists())

    def test_relative_or_missing_interpreter_is_rejected(self):
        for value in ('python.exe', str(self.root / 'missing.exe')):
            with self.assertRaises(launcher.LaunchError):
                self.command('--python', value)

    def test_drive_root_and_used_stop_file_are_rejected(self):
        (self.root / 'stop.request').touch()
        with self.assertRaises(launcher.LaunchError):
            self.command('--stop-file', str(self.root / 'stop.request'))
        with self.assertRaises(launcher.LaunchError):
            self.command('--data-dir', str(Path(self.root.anchor)))

    def test_explicit_registry_is_forwarded_without_reading_or_discovering_it(self):
        registry = self.root / 'registry.json'
        registry.write_bytes(b'synthetic-unparsed')
        with patch.object(Path, 'read_text', side_effect=AssertionError('No configuration reading')):
            command = self.command('--mcp-config', str(registry))
        self.assertEqual(command[command.index('--mcp-config') + 1], str(registry))

    def test_check_reports_metadata_only_and_never_runs_a_process(self):
        output = io.StringIO()
        with patch.object(launcher.subprocess, 'run', side_effect=AssertionError('No process')):
            with redirect_stdout(output):
                self.assertEqual(launcher.main([*self.argv, '--check']), 0)
        report = json.loads(output.getvalue())
        self.assertTrue(report['pythonConfigured'])
        self.assertFalse(report['processStarted'])
        self.assertNotIn(str(self.root), output.getvalue())

    def test_bad_values_and_unknown_options_cannot_be_passed_through(self):
        for extra in (('--tls-port', '0'), ('--tls-port', '19062junk'), ('--ui', 'console')):
            with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.command(*extra)
        for key, value in (('--server', 'https://example.test/'), ('--certificate-sha256', 'invalid')):
            with self.assertRaises(launcher.LaunchError):
                self.command(key, value)

    def test_validation_failure_keeps_diagnostic_without_private_paths(self):
        output = io.StringIO()
        with redirect_stderr(output):
            self.assertEqual(launcher.main([*self.argv, '--python', str(self.root / 'missing.exe')]), 1)
        self.assertIn('launch failed', output.getvalue())
        self.assertNotIn(str(self.root), output.getvalue())


if __name__ == '__main__':
    unittest.main()
