"""Docker failure paths use command doubles; no engine, container or network is used."""
from pathlib import Path
from contextlib import contextmanager
import json
import tempfile
import io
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

    def test_boundary_failure_prints_only_fixed_names_and_numeric_results(self):
        private = 'synthetic private credential must never be copied'
        with tempfile.TemporaryDirectory() as folder, patch('sys.stdout', new_callable=io.StringIO) as output:
            with self.assertRaises(docker.BoundaryFailure):
                with docker.verification_report(Path(folder)) as report:
                    report['webBoundaries'] = {'passed':False, 'phase':'business-checks', 'body':private,
                        'checks':[{'name':'concurrent-idempotency', 'passed':False, 'failure':'BoundaryFailure',
                                   'actualStatus':500, 'milliseconds':17, 'cookie':private, 'status':private},
                                  {'name':private, 'passed':False}]}
                    raise docker.BoundaryFailure()
            value = json.loads(output.getvalue())
            self.assertNotIn(private, output.getvalue())
            self.assertEqual(value['boundaryDiagnostics']['webBoundaries']['checks'], [
                {'name':'concurrent-idempotency', 'passed':False, 'failure':'BoundaryFailure',
                 'actualStatus':500, 'milliseconds':17}])

    def complete_probe(self):
        return {'schema': 1, 'passed': True, 'phase': 'complete', 'syntheticOnly': True,
                'externalNetwork': False, 'checks': [
                    {'name': name, 'passed': True} for name in sorted(docker.WEB_BOUNDARY_NAMES)]}

    def test_incomplete_or_duplicate_web_checks_cannot_pass_even_with_success_flag(self):
        valid = self.complete_probe()
        self.assertEqual(len(valid['checks']), 50)
        self.assertTrue(docker.complete_web_boundaries(valid))
        for change in (
            {'checks': []},
            {'checks': valid['checks'][1:]},
            {'checks': [valid['checks'][1], *valid['checks'][1:]]},
            {'checks': [{'name': valid['checks'][0]['name'], 'passed': 1}, *valid['checks'][1:]]},
            {'phase': 'resource-checks'},
        ):
            with self.subTest(field=next(iter(change))):
                self.assertFalse(docker.complete_web_boundaries({**valid, **change}))

    def test_reload_proves_both_delivery_tags_were_absent_and_restored(self):
        images = {'web': 'nebula-web:fixture', 'fleet': 'nebula-fleet:fixture'}
        builds = {name: tag + '-build-owned' for name, tag in images.items()}
        ids = {'web': 'sha256:' + 'a' * 64, 'fleet': 'sha256:' + 'b' * 64}
        original_tags = {tag: ids[name] for refs in (images, builds) for name, tag in refs.items()}
        for result in ('restored', 'no-op-import', 'changed-before-removal', 'wrong-import-id'):
            with self.subTest(result=result), tempfile.TemporaryDirectory() as folder:
                tags = original_tags.copy()
                artifact = Path(folder) / 'fixture.tar.gz'
                removed = []

                def save(destination, references):
                    self.assertEqual(destination, artifact)
                    self.assertEqual(list(references), list(images.values()))
                    if result == 'changed-before-removal':
                        tags[images['fleet']] = 'sha256:' + 'c' * 64

                def commands(*args, **kwargs):
                    if args[:2] == ('image', 'inspect'):
                        return tags[args[-1]]
                    if args[:2] == ('image', 'ls'):
                        tag = args[3].removeprefix('reference=')
                        return tag if tag in tags else ''
                    if args[:2] == ('image', 'rm'):
                        self.assertEqual(args[2], '--no-prune')
                        removed.append(args[3])
                        tags.pop(args[3])
                        return ''
                    if args[:2] == ('image', 'load'):
                        self.assertEqual(args[3], str(artifact.resolve()))
                        self.assertTrue(all(tag not in tags for tag in images.values()))
                        if result != 'no-op-import':
                            tags.update({tag: ids[name] for name, tag in images.items()})
                        if result == 'wrong-import-id':
                            tags[images['fleet']] = 'sha256:' + 'c' * 64
                        return ''
                    raise AssertionError('Unexpected Docker operation')

                with patch.object(docker, 'export_images', side_effect=save), \
                        patch.object(docker, 'command', side_effect=commands):
                    if result == 'restored':
                        docker.reload_delivery(artifact, images, builds, ids)
                    else:
                        with self.assertRaises(RuntimeError):
                            docker.reload_delivery(artifact, images, builds, ids)
                self.assertTrue(all(tags[tag] == ids[name] for name, tag in builds.items()))
                self.assertEqual(removed, [] if result == 'changed-before-removal' else list(images.values()))

    def test_web_boundary_fixture_passes_exact_origin_allowlist_by_environment_name(self):
        captured={}
        @contextmanager
        def database(*args): yield 'host=/fixture dbname=synthetic',44
        @contextmanager
        def instance(image,libraries,args,**options):
            captured.update(args=args,**options); yield self.name
        def execute(*args,**options):
            return '127.0.0.1:40000' if args[0]=='port' else 'true'
        with tempfile.TemporaryDirectory() as folder:
            work=Path(folder)
            def child(*args,**kwargs):
                (work/'web-boundaries.json').write_text(json.dumps(self.complete_probe()))
                return type('Result',(),{'returncode':0})()
            stamp={'revision':'a'*12,'sourceFingerprint':'synthetic-fingerprint','requiredMigration':44}
            with patch.object(docker,'disposable_database',database),patch.object(docker,'container',instance), \
                    patch.object(docker,'command',side_effect=execute),patch.object(docker,'http_smoke',return_value=stamp), \
                    patch.object(docker,'get_json',side_effect=lambda port,path:{'status':'alive' if path.endswith('live') else 'ready'}), \
                    patch.object(docker,'browser_fixture'),patch.object(docker,'business_smoke'), \
                    patch.object(docker.os,'getuid',return_value=10001,create=True), \
                    patch.object(docker.os,'getgid',return_value=10001,create=True), \
                    patch.object(docker.subprocess,'run',side_effect=child):
                docker.verify_web('fixture-image',Path('fixture-release'),Path('fixture-libraries'),
                                  Path('fixture-postgres'),work,{'revision':'a'*40,'sourceFingerprint':'synthetic-fingerprint','migration':44})
        self.assertEqual(captured['env']['WEB_ALLOWED_ORIGINS'],'http://localhost')
        self.assertIn('WEB_ALLOWED_ORIGINS',captured['args'])
        self.assertNotIn('http://localhost',captured['args'])

    def test_fleet_robot_and_operator_credentials_are_scoped_by_reference(self):
        captured={};executions=[];operator='a'*48;robot='b'*48;rpc_calls=[];boundary={}
        @contextmanager
        def fake_container(image,libraries,args,**kwargs):
            captured.update(args=args,**kwargs)
            yield 'fixture-container'
        def fake_command(*args,**kwargs):
            executions.append((args,kwargs))
            if args[0]=='logs':return 'READY 127.0.0.1:12345'
            if 'nebula_fleet_agent' in ' '.join(args):return json.dumps({'proposal':{'skillId':'fleet.propose_sim_reschedule'}})
            if 'agent-smoke' in args:return json.dumps({'phase':'queued'})
            if '--detach' in args:return ''
            return json.dumps({'phase':'succeeded','outcome':'arrived','epoch':7,'traceId':'fixture-trace'})
        def fake_rpc(args,**kwargs):
            value=kwargs['env']['NEBULA_FLEET_OPERATOR_TOKEN']
            self.assertEqual(len(value),48)
            self.assertNotIn(value,repr(args))
            if not rpc_calls:self.assertNotEqual(value,operator)
            else:self.assertEqual(value,operator)
            status=(16,3,3)[len(rpc_calls)];rpc_calls.append(status)
            return type('Result',(),{'returncode':2,'stderr':f'rpc_status={status}\n'})()
        with patch.object(docker,'container',fake_container),patch.object(docker,'command',side_effect=fake_command), \
                patch.object(docker.secrets,'token_hex',side_effect=[operator,robot]), \
                patch.object(docker.subprocess,'run',side_effect=fake_rpc):
            result=docker.verify_fleet('fixture-image',Path('fixture-libraries'),boundary)
        self.assertEqual(rpc_calls,[16,3,3]);self.assertTrue(boundary['passed'])
        env_names={captured['args'][i+1] for i,value in enumerate(captured['args']) if value=='--env'}
        self.assertEqual(env_names,{'NEBULA_FLEET_OPERATOR_TOKEN','DEMO_EDGE_KEY'})
        self.assertEqual(captured['env']['NEBULA_FLEET_OPERATOR_TOKEN'],operator)
        self.assertEqual(captured['env']['NEBULA_FLEET_ROBOT_TOKEN'],robot)
        self.assertEqual(captured['env']['DEMO_EDGE_KEY'],robot)
        edge,options=next((args,kwargs) for args,kwargs in executions if '/app/nebula_fleet_edge' in args)
        self.assertEqual(edge[:4],('exec','--detach','--env','NEBULA_FLEET_ROBOT_TOKEN'))
        self.assertEqual(options['env']['NEBULA_FLEET_ROBOT_TOKEN'],robot)
        self.assertNotIn(operator,repr(edge));self.assertNotIn(robot,repr(edge))
        self.assertNotIn(operator,repr(captured['args']))
        self.assertNotIn(robot,repr(captured['args']))
        self.assertNotIn(operator,json.dumps(result));self.assertNotIn(robot,json.dumps(result))


if __name__ == '__main__':
    unittest.main()
