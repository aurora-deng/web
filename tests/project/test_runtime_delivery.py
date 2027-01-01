"""Delivery must fail closed for missing workers, configuration and changed libraries."""
import hashlib
import io
import json
from pathlib import Path
import platform
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'scripts/project'))
sys.path.insert(0,str(ROOT))
from runtime_inventory import inventory,WORKERS,NATIVE
from package_release import members, write_archive, runtime_path, bundle_payload, runtime_payload
from release_preflight import check, launch_command, bundled_linkage
import runtime_libs
from tools.observability.observer.http.access_preflight import metrics_access,private_file,prometheus_baseline
from tools.observability.lifecycle.retention import mark, prune


class Delivery(unittest.TestCase):
    def setUp(self):
        temporary=ROOT/'build-function3/delivery-checks';temporary.mkdir(parents=True,exist_ok=True)
        self.temp=tempfile.TemporaryDirectory(dir=temporary);self.root=Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)

    def fixture(self):
        flags=('PHASE11','POSTGRES','SODIUM','CURL_CLIENT',*NATIVE)
        (self.root/'CMakeCache.txt').write_text('\n'.join('WEBSERVER_ENABLE_'+key+':BOOL=ON' for key in flags))
        for file in ('webserver',*WORKERS.values()):
            path=self.root/file;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b'fixture-program')

    def test_native_genai_requires_the_selected_runtime_even_when_ldd_reports_no_missing_libraries(self):
        self.fixture()
        onnx = (self.root / 'onnx-sdk' / 'libonnxruntime.so.1').resolve()
        sherpa = (self.root / 'speech-sdk' / 'libonnxruntime.so.1').resolve()
        with (self.root / 'CMakeCache.txt').open('a') as cache:
            cache.write(f'\nWEBSERVER_ONNX_RUNTIME_LIBRARY:FILEPATH={onnx}\n')

        for selected, should_pass in ((onnx, True), (None, False), (sherpa, False)):
            def resolve(path):
                candidate = sherpa if path.name == 'function3-tts-worker' else selected
                return {'checked': True, 'resolved': True, 'dependencies': [] if candidate is None else [
                    {'soname': 'libonnxruntime.so.1', 'path': str(candidate)},
                ]}

            with self.subTest(selected=selected), patch('runtime_inventory.linkage', side_effect=resolve):
                report = inventory(self.root, 'native', {})
                self.assertEqual(report['passed'], should_pass)
                if not should_pass:
                    self.assertEqual(report['buildProblems'], [
                        'selected ONNX Runtime not resolved: webserver',
                        'selected ONNX Runtime not resolved: webserver-onnx-worker',
                    ])

    def test_runtime_image_pairing_rejects_another_build_of_the_same_revision(self):
        release = self.root / 'release'
        release.mkdir()
        binary = release / 'webserver'
        manifest_path = release / 'release.json'
        revision = 'a' * 40

        def build(content):
            binary.write_bytes(content)
            manifest_path.write_text(json.dumps({'revision': revision, 'files': {
                'webserver': hashlib.sha256(content).hexdigest(),
            }}), encoding='utf-8')
            return runtime_libs.program_identity(release, 'web')[1]

        published_identity = build(b'first compatible build')
        new_identity = build(b'other compiled build')
        self.assertNotEqual(published_identity, new_identity)
        loader = self.root / 'loader-fixture'
        loader.write_bytes(b'fixture loader')
        output = self.root / 'runtime-mount'
        image = 'nebula-web:function382-fixture'
        with patch.object(runtime_libs.platform, 'machine', return_value='x86_64'), \
                patch.object(runtime_libs.sys, 'platform', 'linux'), \
                patch.object(runtime_libs, 'libraries', return_value={runtime_libs.LOADER: loader}) as resolve, \
                patch.object(runtime_libs.subprocess, 'run') as inspect:
            inspect.return_value = subprocess.CompletedProcess([], 0, 'linux/amd64 ' + published_identity, '')
            with self.assertRaisesRegex(ValueError, 'programs differ'):
                runtime_libs.prepare(release, output, 'web', image)
            self.assertFalse(output.exists())
            resolve.assert_not_called()
            inspect.assert_called_once()
            self.assertEqual(inspect.call_args.args[0][:3], ['docker', 'image', 'inspect'])
            self.assertEqual(inspect.call_args.args[0][-1], image)

            inspect.return_value.stdout = 'linux/amd64 ' + new_identity
            staged = runtime_libs.prepare(release, output, 'web', image)
            self.assertEqual(staged['programSetSha256'], new_identity)
            self.assertTrue(staged['imageProgramSetVerified'])
            self.assertEqual((output / runtime_libs.LOADER).read_bytes(), loader.read_bytes())

    def test_invalid_image_reference_cannot_run_docker(self):
        for value in ('--help', 'registry.invalid/image:tag', 'nebula-fleet:wrong-role'):
            with self.subTest(value=value), patch.object(runtime_libs.subprocess, 'run') as docker:
                with self.assertRaises(ValueError):
                    runtime_libs.verify_image(value, 'web', 'a' * 64)
                docker.assert_not_called()

    def test_explicit_runtime_bundle_binds_revision_hashes_and_license_files(self):
        libs=self.root/'runtime-libs';libs.mkdir()
        names=('ld-linux-x86-64.so.2','libfixture.so.1')
        hashes={}
        for name in names:
            (libs/name).write_bytes(b'fixture-library')
            hashes[name]=hashlib.sha256(b'fixture-library').hexdigest()
        info={'revision':'a'*40,'role':'web','architecture':'linux/amd64','libraries':hashes}
        (libs/'libraries.json').write_text(json.dumps(info))
        licenses=self.root/'runtime-licenses';licenses.mkdir();(licenses/'COPYING').write_text('Synthetic license')
        payload=bundle_payload(self.root,'a'*40)
        self.assertIn('runtime-licenses/COPYING',payload)
        for name in ('runtime-libs//libfixture.so.1','runtime-libs/../private.so','runtime-licenses/.env'):
            self.assertFalse(runtime_path(name))
        with self.assertRaises(RuntimeError):bundle_payload(self.root,'b'*40)
        (libs/names[1]).write_bytes(b'changed')
        with self.assertRaises(RuntimeError):bundle_payload(self.root,'a'*40)

    def test_bundled_launcher_is_process_scoped_and_incomplete_loader_is_rejected(self):
        self.release()
        self.assertEqual(launch_command(self.root),[str(self.root/'webserver')])
        manifest=json.loads((self.root/'release.json').read_text())
        manifest['files']['runtime-libs/libraries.json']='a'*64
        (self.root/'release.json').write_text(json.dumps(manifest))
        with self.assertRaises(ValueError):launch_command(self.root)
        manifest['files']['runtime-libs/ld-linux-x86-64.so.2']='b'*64
        (self.root/'release.json').write_text(json.dumps(manifest))
        command=launch_command(self.root)
        self.assertEqual(command[1:3],['--library-path',str(self.root/'runtime-libs')])
        self.assertEqual(command[-1],str(self.root/'webserver'))

    def test_bundle_rejects_resolution_from_a_system_library_directory(self):
        libs=self.root/'runtime-libs';libs.mkdir()
        name='libfixture.so.1';checksum=hashlib.sha256(b'fixture').hexdigest()
        info={'revision':'a'*40,'role':'web','architecture':'linux/amd64','libraries':{name:checksum}}
        (libs/'libraries.json').write_text(json.dumps(info))
        manifest={'revision':'a'*40,'files':{'runtime-libs/libraries.json':'b'*64,
                   'runtime-libs/ld-linux-x86-64.so.2':'c'*64,'runtime-libs/'+name:checksum}}
        (self.root/'release.json').write_text(json.dumps(manifest))
        result=type('Reply',(),{'returncode':0,'stdout':name+' => /system/libfixture.so.1 (0x123)'})()
        with patch('release_preflight.subprocess.run',return_value=result):
            self.assertEqual(bundled_linkage(self.root,manifest),['a runtime library resolved outside its verified bundle'])

    def test_split_agent_contracts_and_documentation_are_packaged(self):
        manifest=json.loads((ROOT/'backend/agent/catalog.json').read_text(encoding='utf-8'))
        self.assertTrue(runtime_path('backend/agent/catalog.json'))
        self.assertTrue(runtime_path('backend/agent/tool_runtime/catalog.py'))
        for kind in ('tools','skills'):
            for name in manifest[kind]:
                directory='backend/agent/'+kind+'/'+name.replace('.','/')+'/'
                for file in ('spec.py','README.md')+(('impl.py',) if kind=='skills' else ()):
                    self.assertTrue(runtime_path(directory+file),directory+file)
        for file in ('backend/agent/tools/chat/search/.env',
                     'backend/agent/skills/chat/recall/private.key',
                     'backend/agent/tool_runtime/__pycache__/catalog.pyc'):
            self.assertFalse(runtime_path(file),file)

    def packaged_control(self, omit_note_service=False):
        (self.root/'webserver').write_bytes(b'synthetic-packaging-fixture')
        (self.root/'reproduction.json').write_text(json.dumps({'profile':'business'}))
        payload=runtime_payload(self.root)
        selected={name:data for name,data in payload.items() if name.startswith('backend/')
                  and not (omit_note_service and name.startswith('backend/study/NoteWorkflowService/'))}
        archive=self.root/'python-runtime.tar.gz'
        write_archive(archive,selected)
        stage=self.root/'isolated-runtime'
        stage.mkdir()
        for name,_,data in members(archive):
            target=stage/name
            target.parent.mkdir(parents=True,exist_ok=True)
            target.write_bytes(data)
        code='''import json, pathlib, sqlite3, ssl, socket, socketserver, http.server, urllib.request, subprocess, sys
root=pathlib.Path(sys.argv[1]).resolve()
sys.path.insert(0,str(root))
def denied(*args,**kwargs):
    raise RuntimeError('Import must not start a service, process, or database')
socket.socket=denied
subprocess.Popen=denied
sqlite3.connect=denied
try:
    from backend.study.AccountWorkspace import AgentControl
    from backend.study.NoteWorkflowService.worker import NativeNoteWorker
    outside=[name for name,module in tuple(sys.modules.items()) if name.startswith('backend.')
             and getattr(module,'__file__',None) and not pathlib.Path(module.__file__).resolve().is_relative_to(root)]
    result={'passed':not outside,'sourceExcerptMode':AgentControl.NOTE_SAVE=='study.note.save',
            'executorConfigured':NativeNoteWorker().configured,'outsideModules':outside}
except Exception as error:
    result={'passed':False,'errorClass':type(error).__name__,
            'missingModule':getattr(error,'name',None)}
print(json.dumps(result))
sys.exit(0 if result['passed'] else 1)
'''
        result=subprocess.run([sys.executable,'-I','-B','-S','-c',code,str(stage)],
                              cwd=stage,capture_output=True,text=True,encoding='utf-8',timeout=15)
        self.assertTrue(result.stdout.strip(),'Isolated import must return a bounded diagnostic')
        return result,json.loads(result.stdout)

    def test_packaged_control_imports_without_checkout_or_enabled_executor(self):
        result,report=self.packaged_control()
        self.assertEqual(result.returncode,0,report)
        self.assertTrue(report['passed'])
        self.assertTrue(report['sourceExcerptMode'])
        self.assertFalse(report['executorConfigured'])
        self.assertEqual(report['outsideModules'],[])

    def test_missing_packaged_note_service_cannot_fall_back_to_checkout(self):
        result,report=self.packaged_control(omit_note_service=True)
        self.assertEqual(result.returncode,1)
        self.assertFalse(report['passed'])
        self.assertEqual(report['errorClass'],'ModuleNotFoundError')
        self.assertEqual(report['missingModule'],'backend.study.NoteWorkflowService')

    def test_native_missing_worker_and_feature(self):
        self.fixture();result=inventory(self.root,'native',{},False)
        self.assertTrue(result['passed']);self.assertFalse(result['runtime']['modelWarmupProbed'])
        (self.root/WORKERS['onnx']).unlink()
        self.assertFalse(inventory(self.root,'native',{},False)['passed'])
        self.fixture()
        cache=self.root/'CMakeCache.txt';cache.write_text(cache.read_text().replace('GRPC:BOOL=ON','GRPC:BOOL=OFF'))
        self.assertFalse(inventory(self.root,'native',{},False)['passed'])

    def test_configuration_never_exposes_values(self):
        self.fixture();secret='private-password-never-serialize'
        result=inventory(self.root,'native',{'WEB_PHASE11_DATABASE':secret},False)
        self.assertFalse(result['runtime']['configurationValid'])
        self.assertNotIn(secret,json.dumps(result))

    def release(self):
        path=self.root/'webserver';path.write_bytes(b'elf-fixture')
        manifest={'schemaVersion':2,'profile':'business','machine':platform.machine(),
                  'files':{'webserver':hashlib.sha256(path.read_bytes()).hexdigest()}}
        (self.root/'release.json').write_text(json.dumps(manifest));return manifest

    def test_release_tamper_and_config(self):
        self.release();self.assertTrue(check(self.root,{},False)['passed'])
        result=check(self.root,{'WEB_TLS_CERT':'not-present'},False)
        self.assertFalse(result['passed']);self.assertNotIn('not-present',json.dumps(result))
        (self.root/'webserver').write_bytes(b'changed')
        self.assertFalse(check(self.root,{},False)['passed'])

    def test_running_business_matches_manifest_and_rejects_stale_assets(self):
        release = self.release()
        assets = b'{"version":"f36"}\n'
        asset_path = 'frontend/phase11/asset-manifest.json'
        manifest = self.root / asset_path
        manifest.parent.mkdir(parents=True)
        manifest.write_bytes(assets)
        release['files'][asset_path] = hashlib.sha256(assets).hexdigest()
        release.update(revision='a' * 40, sourceFingerprint='b' * 64, migration=26)
        (self.root / 'release.json').write_text(json.dumps(release))
        version = {
            'revision': 'a' * 12, 'sourceFingerprint': 'b' * 64,
            'requiredMigration': 26, 'schemaVerifiedAtStartup': True,
        }
        responses = {
            '/health/live': (200, b'{"status":"alive"}'),
            '/health/ready': (200, b'{"status":"ready"}'),
            '/health/version': (200, json.dumps(version).encode()),
            '/phase11/asset-manifest.json': (200, assets),
            '/api/me': (401, b''),
        }

        def serve():
            method, path = connection.request.call_args.args
            self.assertEqual(method, 'GET')
            response = MagicMock()
            response.__enter__.return_value = response
            response.status, body = responses[path]
            response.read.return_value = body
            return response

        with patch('release_preflight.http.client.HTTPConnection') as connect:
            connection = connect.return_value
            connection.getresponse.side_effect = serve
            report = check(self.root, {}, False, business_port=18096)
            self.assertTrue(report['passed'])
            self.assertTrue(report['localBusinessMatched'])
            connect.assert_called_with('127.0.0.1', 18096, timeout=3)
            self.assertEqual(connect.call_count, 5)
            responses['/phase11/asset-manifest.json'] = (200, b'{"version":"stale"}')
            responses['/health/version'] = (200, json.dumps({**version, 'requiredMigration': 25}).encode())
            responses['/api/me'] = (200, b'sensitive-content-never-read')
            report = check(self.root, {}, False, business_port=18096)
            self.assertFalse(report['localBusinessMatched'])
            self.assertEqual(len(report['problems']), 3)
            self.assertNotIn('sensitive-content-never-read', json.dumps(report))
            manifest.write_bytes(b'damaged')
            connect.reset_mock()
            self.assertFalse(check(self.root, {}, False, business_port=18096)['localBusinessProbed'])
            connect.assert_not_called()

    def test_zip_modes_match_the_existing_tar_delivery(self):
        contents = {"webserver": b"server", "fleet/nebula_fleet_edge": b"edge", "data.json": b"data"}
        tar_path = self.root / "runtime.tar.gz"
        zip_path = self.root / "runtime.zip"
        for path in (tar_path, zip_path):
            write_archive(path, contents)
        self.assertEqual(list(members(tar_path)), list(members(zip_path)))
        self.assertEqual([(name, mode) for name, mode, _ in members(zip_path)],
                         [("data.json", 0o644), ("fleet/nebula_fleet_edge", 0o755), ("webserver", 0o755)])

    def test_native_manifest_and_library_changes(self):
        manifest=self.release();manifest['profile']='native'
        (self.root/'release.json').write_text(json.dumps(manifest))
        self.assertFalse(check(self.root,{},False)['passed'])
        library=self.root/'libfixture.so';library.write_bytes(b'library')
        native={'programs':{'server':{'path':'webserver','sha256':manifest['files']['webserver'],
            'linkage':{'dependencies':[{'soname':'libfixture.so','sha256':hashlib.sha256(b'library').hexdigest()}]}}}}
        (self.root/'native-runtime.json').write_text(json.dumps(native))
        reply=type('Reply',(),{'returncode':0,'stdout':'libfixture.so => /runtime/libfixture.so (0x123)'})()
        from release_preflight import digest
        def runtime_digest(path):return digest(library if path.name=='libfixture.so' else path)
        with patch('release_preflight.subprocess.run',return_value=reply),patch('release_preflight.digest',side_effect=runtime_digest):
            self.assertTrue(check(self.root,{})['passed'])
            library.write_bytes(b'changed')
            self.assertFalse(check(self.root,{})['passed'])

    def test_private_input_rejects_directory(self):
        with self.assertRaises(ValueError):private_file(self.root)

    def test_ops_preflight_rejects_anonymous_success(self):
        class Reply:
            status=200
            def __enter__(self):return self
            def __exit__(self,*args):pass
        with patch('tools.observability.observer.http.access_preflight.urllib.request.urlopen',return_value=Reply()):
            with self.assertRaisesRegex(ValueError,'authentication'):metrics_access(12345,'private-ops')

    def test_first_zero_counter_is_a_baseline_but_missing_data_is_not(self):
        def response(rows):return io.BytesIO(json.dumps({'data':{'result':rows}}).encode())
        with patch('tools.observability.observer.http.access_preflight.urllib.request.urlopen',
                   return_value=response([{'value':[123,'0']}])):
            self.assertIsNone(prometheus_baseline(19091,18094,0))
        with patch('tools.observability.observer.http.access_preflight.urllib.request.urlopen',return_value=response([])):
            with self.assertRaisesRegex(ValueError,'no baseline'):prometheus_baseline(19091,18094,0)

    def test_retention_only_inactive_marked_telemetry(self):
        expired=self.root/'old';expired.mkdir();mark(expired,1)
        for name in ('events.sqlite','observer.log','original-business.dump','export.json'):(expired/name).touch()
        unmarked=self.root/'unmarked';unmarked.mkdir();(unmarked/'observer.log').touch()
        with patch('tools.observability.retention.active',return_value=True):
            self.assertEqual(prune(self.root,9*86400,True)['expiredTelemetry'],[])
        with patch('tools.observability.retention.active',return_value=False):
            plan=prune(self.root,9*86400)
            self.assertEqual(len(plan['expiredTelemetry']),2);self.assertTrue((expired/'events.sqlite').exists())
            prune(self.root,9*86400,True)
        self.assertTrue((expired/'original-business.dump').exists())
        self.assertTrue((expired/'export.json').exists())
        self.assertTrue((unmarked/'observer.log').exists())


if __name__=='__main__':unittest.main()
