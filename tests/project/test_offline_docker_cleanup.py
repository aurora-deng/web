"""Docker failure paths use command doubles; no engine, container or network is used."""
from pathlib import Path
import json
import tempfile
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
with patch('subprocess.run', side_effect=AssertionError('No command allowed during import')):
    import offline_docker as docker


class DockerCleanup(unittest.TestCase):
    def setUp(self):
        self.name = 'nebula-release-' + 'a' * 12
        self.container_id = 'b' * 64
        self.calls = []
        self.run_error = None
        self.inspect_error = None
        self.remove_error = None
        self.owner = self.name
        self.addCleanup(patch.stopall)
        patch.object(docker.secrets, 'token_hex', return_value='a' * 12).start()
        patch.object(docker, 'command', side_effect=self.command).start()
        patch.object(docker.subprocess, 'run', side_effect=AssertionError('Real engine forbidden')).start()

    def command(self, *args, **kwargs):
        self.calls.append((args, kwargs))
        error = {'run':self.run_error, 'inspect':self.inspect_error, 'rm':self.remove_error}.get(args[0])
        if error is not None:
            raise error
        return self.container_id + ' ' + self.owner if args[0] == 'inspect' else ''

    def instance(self):
        return docker.container('fixture-only:local', Path('fixture-runtime'), ['--network','none'])

    def test_normal_cleanup_requires_matching_owner_and_retains_limits(self):
        with self.instance() as name:
            self.assertEqual(name, self.name)
        run = self.calls[0][0]
        for value in ('--pull=never','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
                      '--memory=384m','--pids-limit=128','--network','none'):
            self.assertIn(value, run)
        self.assertIn('org.nebula.validation-owner=' + self.name, run)
        self.assertEqual([args[0] for args, _ in self.calls], ['run','inspect','rm'])
        self.assertEqual(self.calls[-1][0], ('rm','--force',self.container_id))

    def test_partial_run_failure_still_cleans_its_owned_container(self):
        original = self.run_error = RuntimeError('synthetic startup failed after allocation')
        with self.assertRaises(RuntimeError) as caught:
            with self.instance():
                self.fail('Failed startup must not enter the body')
        self.assertIs(caught.exception, original)
        self.assertEqual([args[0] for args, _ in self.calls], ['run','inspect','rm'])

    def test_cleanup_error_does_not_replace_original_body_failure(self):
        original = ValueError('synthetic verification failure')
        self.remove_error = RuntimeError('synthetic cleanup failed')
        with self.assertRaises(ValueError) as caught:
            with self.instance():
                raise original
        self.assertIs(caught.exception, original)
        if hasattr(original, 'add_note'):
            self.assertIn('Docker validation cleanup was not confirmed; original failure preserved.', original.__notes__)

    def test_mismatched_label_is_never_removed(self):
        self.owner = 'unrelated-container-owner'
        with self.assertRaisesRegex(RuntimeError, 'ownership'):
            with self.instance():
                pass
        self.assertFalse(any(args[0] == 'rm' for args, _ in self.calls))

    def test_invalid_or_incomplete_identity_is_never_removed(self):
        for value in ('', 'b'*63, 'g'*64, '--all', 'b'*64+' unexpected'):
            with self.subTest(identity=value):
                self.calls.clear()
                self.container_id = value
                with self.assertRaisesRegex(RuntimeError, 'ownership'):
                    with self.instance():
                        pass
                self.assertFalse(any(args[0] == 'rm' for args, _ in self.calls))

    def test_cancellation_still_releases_owned_container(self):
        original = KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt) as caught:
            with self.instance():
                raise original
        self.assertIs(caught.exception, original)
        self.assertEqual(self.calls[-1][0], ('rm','--force',self.container_id))

    def test_unavailable_inspection_preserves_startup_error_and_never_guesses(self):
        original = self.run_error = RuntimeError('synthetic startup timeout')
        self.inspect_error = RuntimeError('synthetic engine unavailable')
        with self.assertRaises(RuntimeError) as caught:
            with self.instance():
                self.fail('Failed startup must not enter the body')
        self.assertIs(caught.exception, original)
        self.assertEqual([args[0] for args, _ in self.calls], ['run','inspect'])

    def test_cleanup_failure_after_success_is_not_reported_as_success(self):
        self.remove_error = RuntimeError('synthetic remove failure')
        with self.assertRaisesRegex(RuntimeError, 'synthetic remove failure'):
            with self.instance():
                pass

    def stage_fixture(self, release):
        for folder in ('frontend/phase11','static'):
            (release/folder).mkdir(parents=True)
        for name in ('webserver','LICENSE',*docker.FLEET_PROGRAMS):
            file=release/name;file.parent.mkdir(parents=True,exist_ok=True);file.write_bytes(b'fixture only')

    def test_staging_refuses_each_missing_fleet_binary_without_running_docker(self):
        for missing in docker.FLEET_PROGRAMS:
            with self.subTest(missing=missing), tempfile.TemporaryDirectory() as folder:
                root=Path(folder);release=root/'release';self.stage_fixture(release)
                (release/missing).unlink()
                with self.assertRaises(FileNotFoundError):docker.stage_context(release,root/'context')
        self.assertEqual(self.calls,[])

    def test_staging_does_not_copy_unrelated_release_root_files(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);release=root/'release';self.stage_fixture(release)
            (release/'fixture-private.txt').write_text('synthetic private data')
            docker.stage_context(release,root/'context')
            copied={p.relative_to(root/'context').as_posix() for p in (root/'context').rglob('*') if p.is_file()}
            self.assertEqual(copied,{'Dockerfile','app/webserver','app/LICENSE','fleet/LICENSE',
                                   *('fleet/'+Path(name).name for name in docker.FLEET_PROGRAMS)})
        self.assertEqual(self.calls,[])

    def test_failure_report_preserves_stage_without_raw_error_or_credentials(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);original=RuntimeError('synthetic private credential must not be copied')
            with self.assertRaises(RuntimeError) as caught:
                with docker.verification_report(root) as report:
                    report['stage']='verify-fleet'
                    raise original
            self.assertIs(caught.exception,original)
            text=(root/'delivery-verification.json').read_text()
            saved=json.loads(text)
            self.assertFalse(saved['passed']);self.assertEqual(saved['stage'],'verify-fleet')
            self.assertEqual(saved['failure'],{'kind':'RuntimeError','cleanupUnconfirmed':False})
            self.assertNotIn('private credential',text)
            self.assertEqual(saved['verifiedCapabilities'],[])

    def test_report_write_error_does_not_hide_primary_failure(self):
        original=ValueError('synthetic primary error')
        with patch.object(Path,'write_text',side_effect=OSError('synthetic disk failure')):
            with self.assertRaises(ValueError) as caught:
                with docker.verification_report(Path('fixture')):
                    raise original
        self.assertIs(caught.exception,original)

    def test_report_write_error_after_success_still_fails(self):
        with patch.object(Path,'write_text',side_effect=OSError('synthetic disk failure')):
            with self.assertRaises(OSError):
                with docker.verification_report(Path('fixture')) as report:
                    report['passed']=True


if __name__ == '__main__':
    unittest.main()
