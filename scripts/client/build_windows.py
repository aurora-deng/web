"""Build with the existing MinGW compiler using relative paths.

The installed MinGW Ninja uses ANSI filesystem calls and fails on this Chinese
checkout's external-test object paths. This explicit fallback keeps all command
arguments ASCII/relative, changes no global environment and downloads nothing.
Dependencies on a different Windows drive use their absolute path instead.
"""
from pathlib import Path
import argparse
import os
import shutil
import subprocess
import json
import sys
import time
import re
import tempfile
import xml.etree.ElementTree as ET
from desktop_identity import source_identity, freeze_frontend, create_receipt

root=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('--boost-root',type=Path,required=True)
parser.add_argument('--configuration',choices=['release','debug'],default='release')
parser.add_argument('--build-only',action='store_true',help='Compile and package Companion without running local contracts')
parser.add_argument('--webview-sdk',type=Path,help='Approved SDK with headers and x64 Loader; no runtime installation')
parser.add_argument('--executable-name',default='nebula_companion.exe',help='Stage a new candidate beside a running previous executable')
parser.add_argument('--output-dir',type=Path,help='Dedicated candidate directory inside build-client; old stages are preserved')
args=parser.parse_args()
if not re.fullmatch(r'[A-Za-z0-9_-]+\.exe',args.executable_name):raise SystemExit('Executable name must be a plain ASCII .exe filename')
if os.name!='nt':raise SystemExit('Windows only')
compiler=shutil.which('g++')
if not compiler:raise SystemExit('Use the existing C++ compiler; no installation attempted')
boost=args.boost_root.resolve()
if not (boost/'boost/beast.hpp').exists():raise SystemExit('Approved Boost headers missing')
if '#define BOOST_VERSION 109200' not in (boost/'boost/version.hpp').read_text(encoding='utf-8'):
    raise SystemExit('This candidate requires the reviewed Boost 1.92.0 headers')
before=source_identity()
output=args.output_dir.resolve() if args.output_dir else root/'build-client'/args.configuration
if not output.is_relative_to((root/'build-client').resolve()):
    raise SystemExit('Build output must remain inside this checkout build-client directory')
if args.build_only:
    output=output/'companion-only'
output.mkdir(parents=True,exist_ok=True)

def include_path(directory):
    # Windows cannot express an E: dependency relative to a C: checkout.
    # Pass one path argument to the existing compiler; no shell or path alias.
    try:
        return os.path.relpath(directory,root)
    except ValueError:
        return str(directory)

flags=['-std=c++20','-DWIN32_LEAN_AND_MEAN','-DNOMINMAX','-D_WIN32_WINNT=0x0A00','-DBOOST_ASIO_NO_DEPRECATED',
       '-I.','-I'+include_path(boost)]
flags+=['-O2','-DNDEBUG'] if args.configuration=='release' else ['-Og','-g1']
if args.configuration=='release':
    # The portable executable must not depend on a developer's MinGW PATH or
    # embed their checkout location in diagnostics and compiler metadata.
    flags+=['-static']
    for directory,label in ((root,'.'),(boost,'deps/boost')):
        for spelling in sorted({str(directory),directory.as_posix()}):
            flags.append('-ffile-prefix-map='+spelling+'='+label)
if args.webview_sdk:
    sdk=args.webview_sdk.resolve()
    if not (sdk/'build/native/include/WebView2.h').is_file() or not (sdk/'build/native/x64/WebView2Loader.dll').is_file():
        raise SystemExit('Approved WebView2 SDK files missing')
    metadata=ET.parse(sdk/'Microsoft.Web.WebView2.nuspec')
    webview_version=next((e.text for e in metadata.iter() if e.tag.rsplit('}',1)[-1]=='version'),None)
    if webview_version!='1.0.4370.26':raise SystemExit('This candidate requires the reviewed WebView2 SDK 1.0.4370.26')
    flags+=['-DNEBULA_HAS_WEBVIEW2=1','-I'+include_path(sdk/'build/native/include')]
    if args.configuration=='release':
        for spelling in sorted({str(sdk),sdk.as_posix()}):
            flags.append('-ffile-prefix-map='+spelling+'=deps/webview2')
sources=['client/companion/JsonRuntime/JsonRuntime.cpp','client/storage/SqliteStore/SqliteStore.cpp',
         'client/storage/StorageDefaults/StorageDefaults.cpp','client/storage/StoragePointer/StoragePointer.cpp',
         'client/storage/WindowsProtection/WindowsProtection.cpp',
         'client/assistant/LocalKnowledge/LocalKnowledge.cpp','client/assistant/PrivateHistory/PrivateHistory.cpp',
         'client/companion/BoundedPool/BoundedPool.cpp','client/companion/LoopbackPolicy/LoopbackPolicy.cpp','client/companion/EmbeddedBrowser/BrowserPolicy.cpp',
         'client/companion/SChannelStream/SChannelStream.cpp','client/companion/UpstreamTransport/UpstreamTransport.cpp',
         'client/companion/HttpConnectionPool/HttpConnectionPool.cpp',
         'client/companion/ProxyServer/ProxyServer.cpp','client/assistant/DocumentImport/DocumentImport.cpp',
         'client/storage/CredentialVault/CredentialVault.cpp','client/assistant/LocalAssistantService/LocalAssistantService.cpp',
         'client/assistant/ActionService/ActionService.cpp','client/assistant/PrivateMigration/PrivateMigration.cpp',
         'client/assistant/LocalSkills/LocalSkills.cpp','client/assistant/StudyOcr/StudyOcr.cpp',
         'client/companion/ProcessRunner/ProcessRunner.cpp','client/assistant/BrowserAiSites/BrowserAiSites.cpp',
         'client/companion/McpRuntime/McpRegistry.cpp','client/companion/McpRuntime/McpService.cpp',
         'client/assistant/DesktopAi/DesktopAi.cpp',
         'client/assistant/PreferenceInference/PreferenceInference.cpp',
         'client/assistant/PersonalSpeech/PersonalSpeech.cpp','client/assistant/WindowsCloudSpeech/WindowsCloudSpeech.cpp','client/assistant/WindowsDictation/WindowsDictation.cpp',
         'backend/ai/speech/application/SpeechText/SpeechText.cpp','backend/ai/speech/application/WaveCodec/WaveCodec.cpp',
         'backend/ai/speech/application/SpeechWire/SpeechWire.cpp','backend/ai/speech/application/CloudSpeechPolicy/CloudSpeechPolicy.cpp']
objects=[]
# Changing only the test runner must not rebuild every C++ translation unit.
# Compare the actual compiler/options instead; missing metadata forces one full build.
signature={'compiler':str(Path(compiler).resolve()),'flags':flags}
signature_path=output/'compile-options.json'
try:options_changed=json.loads(signature_path.read_text(encoding='utf-8'))!=signature
except (OSError,ValueError):options_changed=True
# Shared domain/port headers are also transitive client dependencies. A broad
# conservative watermark prevents stale objects after a server-domain refactor.
header_time=max(p.stat().st_mtime for folder in (root/'client',root/'backend',root/'shared') for p in folder.rglob('*') if p.suffix in ('.h','.ipp'))
for source in sources:
    target=output/(Path(source).stem+'.o');objects.append(os.path.relpath(target,root))
    command=[compiler,*flags,'-c',source,'-o',objects[-1]]
    if options_changed or not target.exists() or target.stat().st_mtime<max((root/source).stat().st_mtime,header_time):
        subprocess.run(command,cwd=root,check=True)
    print('Compiled',source,flush=True)
signature_path.write_text(json.dumps(signature,indent=2)+'\n',encoding='utf-8')
report={'configuration':args.configuration,'compiler':compiler,'boost':'1.92.0','python':sys.version.split()[0],
        'compileOptions':signature,'tests':[]}
libraries=['-lcrypt32','-lbcrypt','-ladvapi32','-lws2_32','-lmswsock','-lsecur32','-lwinhttp','-lshell32','-lole32','-luser32','-luuid','-lsapi']
if not args.build_only:
    for name in ['storage','storage_pointer','storage_view','redaction','private_data','loopback_policy','action','speech','browser_policy','recruitment_snapshot','recruitment_catalog']:
        test=output/f'companion_{name}_contract.exe'
        source='tests/function3/unit/speech_policy.cpp' if name=='speech' else f'tests/client/{name}_contract.cpp'
        subprocess.run([compiler,*flags,source,*objects,'-o',os.path.relpath(test,root),*libraries],cwd=root,check=True)
        start=time.monotonic()
        result=subprocess.run([str(test)],cwd=output,check=True,capture_output=True,text=True,encoding='utf-8')
        report['tests'].append({'name':name,'passed':True,'seconds':time.monotonic()-start,'output':result.stdout.strip()})
        print(result.stdout.strip(),flush=True)
    for name in ['browser_profile_path','recruitment_approval']:
        test=output/f'{name}_contract.exe'
        subprocess.run([compiler,*flags,f'tests/client/{name}_contract.cpp',*objects,'-municode','-o',
                        os.path.relpath(test,root),*libraries],cwd=root,check=True)
        # A long stage name must not push the synthetic legacy-profile fixture
        # beyond Windows MAX_PATH before the migration code is exercised.
        fixture=Path(tempfile.mkdtemp(prefix='contract-',dir=root/'build-client'))
        start=time.monotonic()
        result=subprocess.run([str(test),str(fixture)],cwd=output,check=True,capture_output=True,text=True,encoding='utf-8')
        report['tests'].append({'name':name,'passed':True,'seconds':time.monotonic()-start,'output':result.stdout.strip()})
        print(result.stdout.strip(),flush=True)
    for name in ['tls_probe','http_pool_probe','http_pool_cancellation_probe']:
        subprocess.run([compiler,*flags,f'tests/client/{name}.cpp',*objects,'-o',
            os.path.relpath(output/f'companion_{name}.exe',root),*libraries],cwd=root,check=True)
    print('Built TLS and HTTP pool diagnostics; no network connection or certificate trust performed',flush=True)
windres=shutil.which('windres')
if not windres:raise SystemExit('Existing windres is required for the Windows version resource; no installation attempted')
resource=os.path.relpath(output/'CompanionVersion.o',root)
subprocess.run([windres,'-I','client/companion/ClientVersion','client/companion/ClientVersion/CompanionVersion.rc',resource],cwd=root,check=True)
subprocess.run([compiler,*flags,'client/companion/CompanionMain/CompanionMain.cpp',
    'client/companion/ClientOptions/ClientOptions.cpp','client/companion/ClientRuntime/ClientRuntime.cpp',
    'client/companion/TrayShell/TrayShell.cpp','client/companion/SingleInstance/SingleInstance.cpp',
    'client/companion/DesktopShell/DesktopShell.cpp',*(['client/companion/EmbeddedBrowser/EmbeddedBrowserHost.cpp'] if args.webview_sdk else []),resource,*objects,'-municode','-o',os.path.relpath(output/args.executable_name,root),
    *libraries],cwd=root,check=True)
if args.webview_sdk:
    loader_source=sdk/'build/native/x64/WebView2Loader.dll';loader_target=output/'WebView2Loader.dll'
    if not loader_target.is_file() or loader_target.read_bytes()!=loader_source.read_bytes():
        shutil.copyfile(loader_source,loader_target)
    shutil.copyfile(sdk/'LICENSE.txt',output/'WebView2-LICENSE.txt')
    browser_runtime=output/'browser-runtime';browser_runtime.mkdir(exist_ok=True)
    shutil.copyfile(root/'frontend/phase11/jobs/BossAdapter.js',browser_runtime/'BossAdapter.js')
    subprocess.run([sys.executable,'scripts/client/package_recruitment_extension.py','--output',
                    str(browser_runtime/'RecruitmentExtension')],cwd=root,check=True)
shutil.copyfile(root/'client/yantu/runtime/ocr_attachment.ps1',output/'ocr_attachment.ps1')
shutil.copyfile(root/'scripts/client/run_desktop.py',output/'run_desktop.py')
licenses=output/'runtime-licenses';licenses.mkdir(exist_ok=True)
for name in ('GCC-COPYING.RUNTIME','GCC-COPYING3','SOURCE.json'):
    shutil.copyfile(root/'client/companion/licenses'/name,licenses/name)
runtime=output/'mcp-runtime'
runtime.mkdir(exist_ok=True)
for resource in ('client/companion/McpRuntime/mcp_client.py','client/companion/McpRuntime/builtin_server.py',
                 'client/companion/McpRuntime/browser_inspect.cjs',
                 'client/companion/McpRuntime/approved_documents.py','client/companion/McpRuntime/office_documents.py',
                 'tools/matlab/worksheet.py','tools/crawler/safe_fetch.py'):
    shutil.copyfile(root/resource,runtime/Path(resource).name)
if not args.build_only:
    name='mcp_governance';test=output/f'companion_{name}_contract.exe'
    subprocess.run([compiler,*flags,f'tests/client/{name}_contract.cpp',*objects,'-municode','-o',
        os.path.relpath(test,root),*libraries],cwd=root,check=True)
    start=time.monotonic()
    result=subprocess.run([str(test),sys.executable],cwd=output,check=True,capture_output=True,text=True,encoding='utf-8')
    report['tests'].append({'name':name,'passed':True,'seconds':time.monotonic()-start,'output':result.stdout.strip()})
    print(result.stdout.strip(),flush=True)
    report['passed']=True
    (output/'validation.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    if args.webview_sdk:
        freeze_frontend(output)
        compiler_version=subprocess.check_output([compiler,'-dumpfullversion'],text=True).strip()
        receipt=create_receipt(output,output/args.executable_name,before,report,compiler_version,webview_version)
        (output/'build-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8')
print('Built native Windows companion; no service started',flush=True)
