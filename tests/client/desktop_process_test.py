"""Synthetic Windows process and loopback smoke; no server or third-party calls."""
import argparse
import http.client
import hashlib
import json
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time

ROOT=Path(__file__).resolve().parents[2]
SHUTDOWN_PHASES={'stop-requested','proxy-io-stopped','proxy-work-drain','proxy-read-drain',
    'proxy-write-drain','proxy-pools-stopped','desktop-close-begin','desktop-primary-close',
    'desktop-close-complete','desktop-loop-returned','assistant-drain','runtime-stopped'}


def wait_state(path,child):
    deadline=time.monotonic()+15
    while time.monotonic()<deadline:
        if child.poll() is not None:
            raise RuntimeError('Synthetic Companion exited before readiness')
        if path.exists():
            try:state=json.loads(path.read_text(encoding='utf-8'))
            except (FileNotFoundError,PermissionError,json.JSONDecodeError):
                time.sleep(.05);continue
            # A restart reuses the path. Only this child's complete snapshot is ready.
            if state.get('running') and state.get('pid')==child.pid:return state
        time.sleep(.05)
    raise RuntimeError('Synthetic Companion readiness timed out')


def wait_shutdown(child, directory, seconds, report, scope):
    started=time.monotonic()
    try:
        child.wait(timeout=seconds)
    except subprocess.TimeoutExpired:
        snapshot={'scope':scope,'pid':child.pid,'seconds':seconds,'phase':'unavailable',
                  'processAlive':child.poll() is None}
        try:
            with (directory/'shutdown-status.json').open(encoding='utf-8') as stream:raw=stream.read(4097)
            if len(raw)>4096:raise ValueError('oversized snapshot')
            value=json.loads(raw)
            if (type(value.get('schema')) is int and value['schema']==1 and value.get('pid')==child.pid
                    and type(value.get('sequence')) is int and 0<value['sequence']<10000
                    and isinstance(value.get('phase'),str) and value['phase'] in SHUTDOWN_PHASES):
                snapshot['phase']=value['phase'];snapshot['sequence']=value['sequence']
        except (OSError,ValueError,TypeError,AttributeError):pass
        report['shutdownTimeout']=snapshot
        raise RuntimeError('Owned desktop shutdown deadline exceeded; phase='+snapshot['phase']) from None
    report.setdefault('shutdownSamples',[]).append({'scope':scope,'pid':child.pid,
        'milliseconds':round((time.monotonic()-started)*1000,3),'cleanExit':child.returncode==0})


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--binary',type=Path,required=True)
    parser.add_argument('--frontend',type=Path,default=ROOT/'frontend/phase11',help='Use the exact frozen candidate frontend when provided')
    parser.add_argument('--desktop-window',action='store_true',help='Use the existing Runtime with a disposable WebView profile')
    parser.add_argument('--shutdown-cycles',type=int,default=1,help='Repeat one pair of isolated desktop starts/stops, from 1 to 10')
    parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
    if not 1<=args.shutdown_cycles<=10:parser.error('shutdown cycles must be between 1 and 10')
    expected_version=re.search(r'#define NEBULA_CLIENT_VERSION "([^"]+)"', (ROOT/'client/companion/ClientVersion/ClientVersion.h').read_text(encoding='utf-8'))[1]
    binary=args.binary.resolve();base=ROOT/'build-client/process-smoke';base.mkdir(parents=True,exist_ok=True)
    run=Path(tempfile.mkdtemp(prefix='synthetic-',dir=base));children=[]
    report={'passed':False,'checks':[],'syntheticOnly':True,
            'revision':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
            'binarySha256':hashlib.sha256(binary.read_bytes()).hexdigest(),
            'desktopWindowTested':args.desktop_window}
    def checked(condition,name):
        if not condition:raise RuntimeError(name)
        report['checks'].append(name)
    def command(root,stop,extra=()):
        return [str(binary),'--data-dir',str(root),'--frontend',str(args.frontend.resolve()),
                '--server','localhost','--tls-port','65432','--stop-file',str(stop),*extra]
    def start(root,stop,extra=()):
        output=(run/f'process-{len(children)}.txt').open('w',encoding='utf-8')
        child=subprocess.Popen(command(root,stop,extra),cwd=ROOT,stdout=output,stderr=output,
                               creationflags=subprocess.CREATE_NO_WINDOW)
        children.append((child,output,stop));return child
    try:
        result=subprocess.run([binary,'--version'],capture_output=True,check=True)
        checked(result.stdout.strip()==expected_version.encode('ascii'),'versionBeforeStorage')
        result=subprocess.run([binary,'--help'],capture_output=True,check=True)
        checked(b'18091..18100' in result.stdout,'helpBeforeStorage')
        duplicate=run/'duplicate'
        result=subprocess.run(command(duplicate,run/'unused',('--port','18098','--port','18099')),capture_output=True)
        checked(result.returncode!=0 and not duplicate.exists(),'duplicateOptionRejected')
        for value in ('18091extra','-1','65536'):
            bad=run/('invalid-'+value)
            result=subprocess.run(command(bad,run/'unused',('--port',value)),capture_output=True)
            checked(result.returncode!=0 and not bad.exists(),'invalidPortRejected:'+value)
        for index,extra in enumerate((('--desktop-scope','profile'),
                                      ('--ui','console','--desktop-scope','profile'),
                                      ('--ui','desktop','--desktop-scope','unknown'))):
            bad=run/('invalid-scope-'+str(index))
            result=subprocess.run(command(bad,run/'unused',extra),capture_output=True,timeout=10,
                                  creationflags=subprocess.CREATE_NO_WINDOW)
            checked(result.returncode!=0 and not bad.exists(),'invalidDesktopScopeRejected:'+str(index))
        # Reserve both loopback families on the default port without touching existing listeners.
        sockets=[]
        for family,address in ((socket.AF_INET,'127.0.0.1'),(socket.AF_INET6,'::1')):
            sock=socket.socket(family,socket.SOCK_STREAM)
            if family==socket.AF_INET6:sock.setsockopt(socket.IPPROTO_IPV6,socket.IPV6_V6ONLY,1)
            try:sock.bind((address,18091));sock.listen(1);sockets.append(sock)
            except OSError:sock.close()  # An existing listener also exercises the fallback.
        root=run/'data';stop=run/'stop';child=start(root,stop)
        state=wait_state(root/'runtime.json',child)
        checked(18092<=state['port']<=18100,'autoPortFallback')
        checked(set(state)=={'clientVersion','protocolVersion','pid','port','running'},'runtimeMetadataOnly')
        origin='http://localhost:'+str(state['port'])
        connection=http.client.HTTPConnection('localhost',state['port'],timeout=3)
        connection.request('GET','/api/local/session/info',headers={'Host':origin[7:]})
        response=connection.getresponse();info=json.loads(response.read());connection.close()
        checked(response.status==200 and info['clientVersion']==expected_version and info['protocolVersion']==1,'realHttpVersionHandshake')
        for asset in ('index.html','WorkflowCanvas.js','SchemaForm/SchemaForm.js'):
            connection=http.client.HTTPConnection('localhost',state['port'],timeout=3)
            connection.request('GET','/phase11/agent-control/'+asset,headers={'Host':origin[7:]})
            response=connection.getresponse();response.read();connection.close()
            checked(response.status==401,'privateControlRequiresLocalSession:'+asset)
        launch=None;deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            found=re.search(r'#companion=([0-9a-f]{64})',(run/'process-0.txt').read_text(encoding='utf-8'))
            if found:launch=found[1];break
            time.sleep(.02)
        checked(launch is not None,'syntheticBootstrapReady')
        connection=http.client.HTTPConnection('localhost',state['port'],timeout=3)
        connection.request('POST','/api/local/session/bootstrap',json.dumps({'token':launch}),
                           {'Host':origin[7:],'Origin':origin,'Content-Type':'application/json'})
        response=connection.getresponse();response.read();cookie=response.getheader('Set-Cookie');connection.close()
        checked(response.status==200 and bool(cookie),'realBootstrap')
        connection=http.client.HTTPConnection('localhost',state['port'],timeout=3)
        connection.request('GET','/api/local/session/info',headers={'Host':origin[7:],'Cookie':cookie.split(';',1)[0]})
        response=connection.getresponse();info=json.loads(response.read());connection.close()
        checked(response.status==200 and info['authenticated'] is True,'authenticatedSameOriginHandshake')
        for asset in ('','index.html','app.js','WorkflowCanvas.js'):
            connection=http.client.HTTPConnection('localhost',state['port'],timeout=3)
            connection.request('GET','/phase11/agent-control/'+asset,headers={'Host':origin[7:],'Cookie':cookie.split(';',1)[0]})
            response=connection.getresponse();response.read();connection.close()
            checked(response.status==404,'localBootstrapDoesNotGrantConsole:'+asset)
        connection=http.client.HTTPConnection('localhost',state['port'],timeout=3)
        connection.request('GET','/phase11/shared/SchemaForm/SchemaForm.js',headers={'Host':origin[7:]})
        response=connection.getresponse();public_form=response.read();connection.close()
        checked(response.status==200 and b'nebulaAgentSchemaForm' in public_form,'ordinaryToolRendererDoesNotRequireConsoleAccess')
        device=info.get('deviceId')
        checked(bool(re.fullmatch('[a-f0-9]{64}',device or '')),'opaqueAuthenticatedDeviceIdentity')
        connection=http.client.HTTPConnection('localhost',state['port'],timeout=3)
        connection.request('GET','/download',headers={'Host':origin[7:]})
        response=connection.getresponse();html=response.read();connection.close()
        checked(response.status==200 and b'DownloadWorkspace.js' in html,'realDownloadPage')
        script=re.search(rb'<script type="module" src="([^"]+)"',html).group(1).decode()
        checked(script.startswith('/phase11/download/'),'canonicalDownloadModuleAddress')
        connection=http.client.HTTPConnection('localhost',state['port'],timeout=3)
        connection.request('GET',script,headers={'Host':origin[7:]})
        response=connection.getresponse();module=response.read();connection.close()
        checked(response.status==200 and b'fetchRelease' in module,'realDownloadModule')
        for _ in range(5):
            second=subprocess.run(command(root,run/'stop-other'),capture_output=True,timeout=10,
                                  creationflags=subprocess.CREATE_NO_WINDOW)
            checked(second.returncode!=0,'sameDataRootLocked')
        fixed=run/'fixed'
        result=subprocess.run(command(fixed,run/'fixed-stop',('--port','18091')),capture_output=True,timeout=10,
                              creationflags=subprocess.CREATE_NO_WINDOW)
        checked(result.returncode!=0,'explicitPortDoesNotMove')
        started=time.monotonic();stop.touch();child.wait(timeout=5)
        checked(child.returncode==0 and time.monotonic()-started<3,'cleanExitUnderThreeSeconds')
        checked(json.loads((root/'runtime.json').read_text())['running'] is False,'stoppedStatePersisted')
        # The same root and chosen port can be reopened after a clean stop.
        restartStop=run/'restart-stop';restart=start(root,restartStop,('--port',str(state['port'])))
        wait_state(root/'runtime.json',restart);restartStop.touch();restart.wait(timeout=5)
        checked(restart.returncode==0,'restartReleasesPortAndLock')
        checked((root/'device-id.txt').read_text()==device,'deviceIdentitySurvivesRestart')
        # Abrupt termination affects only this disposable test child.
        abruptStop=run/'abrupt-stop';abrupt=start(root,abruptStop,('--port',str(state['port'])))
        wait_state(root/'runtime.json',abrupt);abrupt.kill();abrupt.wait(timeout=5)
        checked(json.loads((root/'runtime.json').read_text())['running'] is True,'uncleanExitMarkerRetained')
        trayStop=run/'tray-stop';tray=start(root,trayStop,('--ui','tray','--port',str(state['port'])))
        wait_state(root/'runtime.json',tray);time.sleep(.4)
        checked(tray.poll() is None,'optInTrayStarts')
        trayStop.touch();tray.wait(timeout=5)
        checked(tray.returncode==0,'optInTrayStops')
        if args.desktop_window:
            desktopRoot=run/'desktop';desktopStop=run/'desktop-stop'
            desktop=start(desktopRoot,desktopStop,('--ui','desktop'))
            desktopState=wait_state(desktopRoot/'runtime.json',desktop)
            def wait_desktop(expected):
                deadline=time.monotonic()+25
                while time.monotonic()<deadline:
                    checked(desktop.poll() is None,'desktopOwnedProcessRunning') if desktop.poll() is not None else None
                    try:
                        current=json.loads((desktopRoot/'desktop-status.json').read_text())
                        if current.get('state')==expected:return current
                        if current.get('state','').endswith(('_failed','_missing')):raise RuntimeError('Desktop initialization unavailable: '+current['state'])
                    except (FileNotFoundError,PermissionError,json.JSONDecodeError):pass
                    time.sleep(.05)
                raise RuntimeError('Desktop state timed out: '+expected)
            display=wait_desktop('ready')
            checked(display['runtimeAvailable'],'existingRuntimeNavigationReady')
            checked(display.get('dpiAwareness')==2,'perMonitorDpiAwareness')
            checked(display.get('dpi',0)>=96 and abs(display.get('rasterizationScale',0)-display['dpi']/96)<.02,
                    'webviewRasterizationMatchesWindowDpi')
            checked(not re.search('companion=',(run/f'process-{len(children)-1}.txt').read_text()),'desktopBootstrapNotPrinted')
            import ctypes
            native=ctypes.windll.user32
            native.FindWindowW.restype=ctypes.c_void_p
            native.FindWindowW.argtypes=[ctypes.c_wchar_p,ctypes.c_wchar_p]
            native.PostMessageW.argtypes=[ctypes.c_void_p,ctypes.c_uint,ctypes.c_size_t,ctypes.c_ssize_t]
            native.IsWindowVisible.argtypes=[ctypes.c_void_p]
            native.GetWindowThreadProcessId.argtypes=[ctypes.c_void_p,ctypes.POINTER(ctypes.c_ulong)]
            window=native.FindWindowW('NebulaDesktopWindow','NEBULA');owner=ctypes.c_ulong()
            native.GetWindowThreadProcessId(window,ctypes.byref(owner))
            checked(window and owner.value==desktop.pid,'ownedIndependentWindow')
            for index in range(5):
                native.PostMessageW(window,0x10,0,0)
                deadline=time.monotonic()+2
                while native.IsWindowVisible(window) and time.monotonic()<deadline:time.sleep(.02)
                checked(not native.IsWindowVisible(window),'closeHidesToTray')
                unused=run/f'activation-{index}'
                second=subprocess.run(command(unused,run/'unused-stop',('--ui','desktop')),capture_output=True,timeout=10,
                                      creationflags=subprocess.CREATE_NO_WINDOW)
                deadline=time.monotonic()+2
                while not native.IsWindowVisible(window) and time.monotonic()<deadline:time.sleep(.02)
                checked(second.returncode==0 and not unused.exists() and native.IsWindowVisible(window),'repeatLaunchActivatesExistingWindow')
                checked(json.loads((desktopRoot/'runtime.json').read_text())['pid']==desktopState['pid'],'noSecondBusinessInstance')
            isolated=[]
            def wait_profile(directory,process):
                deadline=time.monotonic()+25
                while time.monotonic()<deadline:
                    if process.poll() is not None:raise RuntimeError('Isolated desktop exited before readiness')
                    try:
                        current=json.loads((directory/'desktop-status.json').read_text(encoding='utf-8'))
                        if current.get('state')=='ready':return current
                        if current.get('state','').endswith(('_failed','_missing')):
                            raise RuntimeError('Isolated desktop initialization failed')
                    except (FileNotFoundError,PermissionError,json.JSONDecodeError):pass
                    time.sleep(.05)
                raise RuntimeError('Isolated desktop readiness deadline')
            for cycle in range(args.shutdown_cycles):
                isolated=[]
                for index in range(2):
                    label=str(cycle)+'-'+str(index)
                    private=run/('isolated-'+label);privateStop=run/('isolated-stop-'+label)
                    owned=start(private,privateStop,('--ui','desktop','--desktop-scope','profile'))
                    value=wait_state(private/'runtime.json',owned);wait_profile(private,owned)
                    isolated.append((private,owned,privateStop,value))
                    checked(not re.search('companion=',(run/f'process-{len(children)-1}.txt').read_text(encoding='utf-8')),
                            'isolatedDesktopBootstrapNotPrinted:'+label)
                checked(len({desktopState['pid'],*(v['pid'] for _,_,_,v in isolated)})==3,
                        'explicitProfilesCoexistWithOrdinaryDesktop')
                checked(len({desktopState['port'],*(v['port'] for _,_,_,v in isolated)})==3,
                        'explicitProfilesHaveIndependentLoopbackPorts')
                for private,owned,privateStop,value in isolated:
                    # Case aliases activate the same profile and preserve its lock.
                    alias=Path(str(private).upper())
                    repeat=subprocess.run(command(alias,run/'isolated-unused-stop',
                        ('--ui','desktop','--desktop-scope','profile')),capture_output=True,timeout=10,
                        creationflags=subprocess.CREATE_NO_WINDOW)
                    checked(repeat.returncode==0 and owned.poll() is None and
                            json.loads((private/'runtime.json').read_text(encoding='utf-8'))['pid']==value['pid'],
                            'sameProfileCaseAliasActivatesExisting:'+private.name)
                    privateStop.touch();wait_shutdown(owned,private,8,report,'isolated-profile')
                    checked(owned.returncode==0,'isolatedDesktopStopsCleanly:'+private.name)
            checked(desktop.poll() is None and json.loads((desktopRoot/'runtime.json').read_text())['pid']==desktopState['pid'],
                    'ordinaryDesktopUnaffectedByIsolatedProfiles')
            desktopStop.touch();wait_shutdown(desktop,desktopRoot,8,report,'ordinary-desktop')
            checked(desktop.returncode==0,'desktopWindowStopsCleanly')
        for sock in sockets:sock.close()
        logs=b''.join(p.read_bytes() for p in (root/'logs').glob('*.jsonl'))
        checked(b'companion=' not in logs and b'csrf' not in logs and b'token' not in logs,'logsContainNoBootstrapMaterial')
        checked(b'recovered_unclean' in logs,'uncleanExitDetectedOnRestart')
        checked(len(logs)<10*1024*1024,'boundedLifecycleLog')
        report['passed']=True
    finally:
        for child,output,stop in children:
            if child.poll() is None:
                stop.touch()
                try:child.wait(timeout=5)
                except subprocess.TimeoutExpired:child.kill();child.wait(timeout=5)
            output.close()
        report['allOwnedProcessesStopped']=all(child.poll() is not None for child,_,_ in children)
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report))


if __name__=='__main__':main()
