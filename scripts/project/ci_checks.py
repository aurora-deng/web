"""Run source or provisioned full-business CI, with no dependency installation."""
import argparse
import ast
import json
import os
from pathlib import Path
import subprocess
import re
import sys

ROOT=Path(__file__).resolve().parents[2]
def run(args,**kw):return subprocess.run(args,cwd=ROOT,check=True,**kw)

def test_matrix(names):
    def business(name):
        stage=re.match(r'phase(\d+)_',name)
        return name.startswith('function3_') or (stage is not None and int(stage[1])>=11)
    matrix={
        'communication':[n for n in names if not business(n) and not n.startswith('nebula_')],
        'businessWithoutPostgres':[n for n in names if business(n) and 'postgres' not in n],
        'realPostgres':[n for n in names if 'postgres' in n],
    }
    required={'phase11_core_tests','function3_workspace_contract','phase11_chat_reliability_tests',
              'phase11_http_auth_tests','phase11_file_tests','phase11_sodium_credentials_tests',
              'phase11_postgres_contract_tests','function3_postgres_contract',
              'function3_runtime_config','function3_business_shutdown','function3_commit_wakeup',
              'function3_tree_contract','function3_ai_link_contract','function3_speech_link_contract'}
    missing=required-set(names)
    if missing or any(not lane for lane in matrix.values()):
        raise RuntimeError('Required test lanes/suites missing: '+','.join(sorted(missing)))
    if not any(n.startswith('HttpParserTest.') for n in names) or not any('WebSocket' in n and '.' in n for n in names):
        raise RuntimeError('Required HTTP/WebSocket protocol tests not registered; check installed GTest')
    matrix['cppSystems'] = [n for n in names if n.startswith('nebula_')]
    return matrix
def source_checks(report, observer_http):
    checks = report['checks'] = {}
    report['tools'] = {'python': sys.version.split()[0],
                       'node': subprocess.check_output(['node', '--version'], text=True).strip()}

    def check(name, *command):
        checks[name] = 'failed'
        run(list(command))
        checks[name] = 'passed'

    python = sys.executable
    for name, script, *args in [
        ('sharedPrivacyRules', 'scripts/privacy/generate_redaction_rules.py', '--check'),
        ('mcpResultPolicy', 'tests/client/test_mcp_result_policy.py'),
        ('desktopLauncher', 'tests/client/test_desktop_launcher.py'),
        ('desktopLifecycle', 'tests/client/test_desktop_process_poll.py'),
        ('desktopPackage', 'tests/client/test_desktop_package.py'),
        ('desktopMcpIdentity', 'tests/client/test_mcp_desktop_gate.py'),
        ('releaseCandidate', 'tests/project/test_release_candidate.py'),
        ('hostedPreflight', 'tests/project/test_hosted_preflight.py'),
        ('hostedWindows', 'tests/project/test_hosted_windows.py'),
        ('hostedInspection', 'tests/project/test_hosted_inspection.py'),
        ('hostedCentos', 'tests/project/test_hosted_centos.py'),
        ('offlineDockerCleanup', 'tests/project/test_offline_docker_cleanup.py'),
        ('offlineDockerBoundaries', 'tests/project/test_docker_boundaries.py'),
        ('hostedFleet', 'tests/project/test_hosted_fleet.py'),
        ('hostedNative', 'tests/project/test_hosted_native.py'),
        ('centosDependencies', 'tests/project/test_centos_dependency_gate.py'),
        ('toolUiContract', 'tests/project/test_tool_ui_contract.py'),
        ('boundaries', 'scripts/project/check_boundaries.py'),
        ('function3Boundaries', 'tests/function3/architecture/check_boundaries.py'),
        ('artwork', 'scripts/project/chat_backdrop_artwork.py', '--check'),
        ('assetVersions', 'scripts/project/frontend_release.py', '--check'),
        ('presentation', 'scripts/project/check_presentation.py'),
        ('apiVersions', 'scripts/project/sync_api_contracts.py', '--check'),
        ('docs', 'scripts/project/check_doc_links.py'),
        ('businessDocs', 'scripts/project/check_business_docs.py'),
        ('apiContracts', 'tests/project/test_api_contracts.py'),
        ('releaseGates', 'tests/project/test_ci_gates.py'),
        ('workflowCatalog', 'scripts/project/check_workflows.py'),
        ('workflowCatalogContracts', 'tests/project/test_workflow_catalog.py'),
        ('ciAcceptance', 'tests/project/test_ci_acceptance.py'),
        ('hostedDependencies', 'tests/project/test_hosted_dependencies.py'),
        ('hostedBusiness', 'tests/project/test_hosted_business.py'),
        ('ciResourceBudget', 'tests/project/test_ci_resource_guard.py'),
        ('observabilityWire', 'tests/project/test_observability_wire.py'),
        ('cppSystemsGates', 'tests/project/test_cpp_systems_gate.py'),
        ('agentCatalog', 'tests/project/test_agent_catalog_layout.py'),
        ('nativeSkillCatalog', 'scripts/project/generate_skill_catalog.py', '--check'),
        ('toolRuntime', 'tests/project/test_tool_runtime.py'),
        ('nebulaToolAdapters', 'tests/project/test_nebula_tool_adapters.py'),
        ('skillRuntime', 'tests/project/test_skill_runtime.py'),
        ('workbenchHttp', 'tests/project/test_workbench_http.py'),
        ('agentControl', 'tests/project/test_agent_control_integration.py'),
        ('agentRoutes', 'tests/project/test_agent_control_routes.py'),
        ('controlStartup', 'tests/project/test_control_startup_config.py'),
        ('runtimeDelivery', 'tests/project/test_runtime_delivery.py'),
        ('mcpProtocolBoundaries', 'tests/client/test_mcp_protocol_boundaries.py'),
        ('mcpResponseBoundaries', 'tests/client/test_mcp_response_boundaries.py'),
        ('mcpInspectionPolicy', 'tests/client/test_browser_inspection_policy.py'),
        ('observerQueries', 'tests/project/test_observer_queries.py'),
        ('observerLayout', 'tests/project/test_observer_layout.py'),
        ('observabilityToolsLayout', 'tests/project/test_observability_tools_layout.py'),
        ('phase11OperationsLayout', 'tests/project/test_phase11_operations_layout.py'),
        ('applicationObservabilityLayout', 'tests/project/test_application_observability_layout.py'),
        ('layoutEvidence', 'tests/project/test_layout_evidence.py'),
        ('gatewayContracts', 'tests/project/test_gateway.py'),
        ('gatewayTlsPreflight', 'tests/project/test_gateway_tls_preflight.py'),
        ('grpcTlsCompatibility', 'tests/project/test_grpc_tls_compatibility.py'),
        ('distributedObservability', 'tests/project/test_distributed_observability.py'),
        ('processIdentity', 'tests/project/test_process_identity.py'),
        ('inventory', 'tests/project/test_source_inventory.py'),
        ('snapshotPruning', 'tests/project/test_snapshot_pruning.py'),
        ('measurement', 'tests/project/test_measurement_evidence.py'),
        ('mixedMeasurement', 'tests/project/test_mixed_measurement.py'),
        ('benchmarkClients', 'tests/project/test_benchmark_streams.py'),
        ('benchmarkDatabases', 'tests/project/test_benchmark_databases.py'),
        ('postgresTuningGate', 'tests/project/test_postgres_tuning_gate.py'),
        ('postgresSettings', 'tests/project/test_postgres_settings.py'),
        ('postgresActivity', 'tests/project/test_postgres_activity.py'),
        ('modelSelection', 'tests/project/test_model_selection.py'),
        ('modelBenchmark', 'tests/project/test_model_benchmark.py'),
        ('onnxBusinessProbe', 'tests/project/test_onnx_business_probe.py'),
        ('onnxBusinessSession', 'tests/project/test_onnx_business_session.py'),
        ('frontendGraph', 'tests/project/test_frontend_graph.py'),
        ('frontendReleaseAssets', 'tests/project/test_frontend_release_assets.py'),
        ('trainingDataGenerator', 'tests/phase11/test_training_data_generator.py'),
        ('aiPipelineContracts', 'tests/project/test_ai_pipeline_contracts.py'),
        ('aiScriptLayout', 'tests/project/test_ai_script_layout.py'),
        ('aiCppLayout', 'tests/project/test_ai_cpp_layout.py'),
        ('applicationLayout', 'tests/project/test_application_layout.py'),
        ('scriptUtilitiesLayout', 'tests/project/test_script_utilities_layout.py'),
        ('dailyOnnxWorker', 'tests/project/test_daily_onnx_worker.py'),
        ('yantuQuestionWorkflow', 'tests/client/yantu_question_workflow_test.py'),
        ('yantuFilenameCompatibility', 'tests/client/yantu_filename_test.py'),
        ('yantuAccountWorkspace', 'tests/client/yantu_account_workspace_test.py'),
        ('crawlerPolicy', '-m', 'unittest', 'discover', '-s', 'tests/project', '-p', 'test_crawler_policy.py'),
        ('readerAudio', '-m', 'unittest', 'discover', '-s', 'tests/project', '-p', 'test_reader_audio.py'),
        ('reviewedSources', '-m', 'unittest', 'discover', '-s', 'tests/project', '-p', 'test_reviewed_sources.py'),
        ('matlabWorksheet', '-m', 'unittest', 'discover', '-s', 'tests/project', '-p', 'test_matlab_worksheet.py'),
    ]:
        check(name, python, script, *args)
    if os.name != 'nt' or observer_http:
        check('observerHttp', python, 'tests/project/test_observability.py')
    else:
        checks['observerHttp'] = 'not requested; use --observer-http on Windows with loopback access'

    checks['pythonSyntax'] = 'failed'
    for folder in ('scripts', 'tests', 'tools/observability'):
        for path in sorted((ROOT / folder).rglob('*.py')):
            ast.parse(path.read_text(encoding='utf-8-sig'), filename=str(path))
    checks['pythonSyntax'] = 'passed'

    checks['javascriptSyntax'] = 'failed'
    for folder in ('frontend/phase11', 'frontend/observability'):
        for path in sorted((ROOT / folder).rglob('*.js')):
            if 'vendor' not in path.parts:
                run(['node', '--check', str(path)], stdout=subprocess.DEVNULL)
    checks['javascriptSyntax'] = 'passed'
    frontend_tests = [str(path) for stage in ('function3', 'phase11')
                      for path in sorted((ROOT / 'tests' / stage / 'frontend').glob('*.test.mjs'))]
    if not frontend_tests:
        raise RuntimeError('No frontend tests found')
    check('frontendContracts', 'node', '--test', *frontend_tests)
    check('recruitmentConfirmed', 'node', 'tests/client/recruitment_confirmed_test.cjs')
    check('recruitmentGreeting', 'node', 'tests/client/recruitment_greeting_test.cjs')
    check('interestPlugins', 'node', 'tests/client/interest_registry_test.mjs')
    check('recruitmentPreview', 'node', 'tests/client/recruitment_preview_test.cjs')
    check('recruitmentExtension', 'node', 'tests/client/recruitment_extension_test.cjs')
    check('recruitmentAutomation', 'node', 'tests/client/recruitment_automation_test.cjs')
    check('recruitmentQualification', 'node', 'tests/client/recruitment_qualification_test.cjs')
    check('recruitmentCatalog', 'node', 'tests/client/recruitment_catalog_test.cjs')
    check('agentFrontendContracts', 'node', 'tests/project/test_agent_control_frontend.cjs')
    check('personnelFrontendContracts', 'node', 'tests/project/test_personnel_frontend.cjs')


def main():
    p=argparse.ArgumentParser();p.add_argument('profile',choices=['source','full']);p.add_argument('--build',type=Path,default=Path('build-release'));p.add_argument('--output',type=Path,default=Path('build-function3/ci-report.json'))
    p.add_argument('--observer-http',action='store_true',help='Also require Observer HTTP contracts on Windows')
    a=p.parse_args()
    report={'profile':a.profile,'passed':False,'installsDependencies':False};a.output.parent.mkdir(parents=True,exist_ok=True)
    report['revision']=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
    try:
        if a.profile=='source':
            source_checks(report, a.observer_http)
        else:
            build=a.build.resolve();cache=build/'CMakeCache.txt'
            if not cache.exists():raise RuntimeError('A provisioned Linux build is required. Configure PostgreSQL/libsodium ON; no silent fallback or installation.')
            values={line.split(':',1)[0]:line.split('=',1)[1] for line in cache.read_text().splitlines() if '=' in line and not line.startswith(('#','//'))}
            if Path(values.get('CMAKE_HOME_DIRECTORY','/missing-ci-source')).resolve()!=ROOT.resolve():raise RuntimeError('Configured build belongs to another source checkout; reconfigure this checkout first')
            required=['WEBSERVER_ENABLE_PHASE11','WEBSERVER_ENABLE_POSTGRES','WEBSERVER_ENABLE_SODIUM','BUILD_TESTING'];report['features']={n:values.get(n,'MISSING') for n in required}
            if any(report['features'][n] not in ('ON','TRUE','1') for n in required):raise RuntimeError('Required business features disabled: '+str(report['features']))
            if not os.environ.get('PHASE11_POSTGRES_CONNECTION'):raise RuntimeError('A real isolated PHASE11_POSTGRES_CONNECTION is required')
            run(['cmake','--build',str(build),'-j','2'])
            commands=json.loads((build/'compile_commands.json').read_text())
            report['compiledAdapters']={}
            for source,macro in [('PostgresStore.cpp','WEBSERVER_HAS_POSTGRES=1'),('SodiumCredentialCodec.cpp','WEBSERVER_HAS_SODIUM=1')]:
                entries=[entry for entry in commands if Path(entry['file']).name==source]
                if not entries or not all(macro in entry.get('command',' '.join(entry.get('arguments',[]))) for entry in entries):raise RuntimeError('Required adapter not compiled: '+source)
                report['compiledAdapters'][source]=True
            report['optionalAiFeatures']={n:values.get(n,'OFF') for n in ['WEBSERVER_ENABLE_CURL_CLIENT','WEBSERVER_ENABLE_ONNX_GENAI','WEBSERVER_ENABLE_GRPC']}
            tests=json.loads(subprocess.check_output(['ctest','--test-dir',str(build),'--show-only=json-v1'],text=True))
            report['discoveredTests']=[t['name'] for t in tests['tests']]
            report['matrix']=test_matrix(report['discoveredTests'])
            run(['ctest','--test-dir',str(build),'--output-on-failure','-j','1'])
        report['passed']=True
    finally:a.output.write_text(json.dumps(report,indent=2)+'\n')
if __name__=='__main__':main()
