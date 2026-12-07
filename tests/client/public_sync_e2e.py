"""Fresh synthetic actors on an approved restored copy; no real records captured."""
import shutil
import argparse
import json
from pathlib import Path
import queue
import secrets
import subprocess
import sys
import threading

from desktop_server_e2e import ROOT, Session
from restored_copy_models_e2e import approved_receipt


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary',type=Path,required=True)
    parser.add_argument('--connection',type=Path,required=True)
    parser.add_argument('--allow-restored-copy',action='store_true')
    args=parser.parse_args(); receipt=json.loads(args.connection.read_text(encoding='utf-8'))
    if not args.allow_restored_copy or not approved_receipt(receipt):parser.error('Explicit restored-copy approval required')
    output=ROOT/'build-client/public-sync'/('run-'+secrets.token_hex(4));output.mkdir(parents=True)
    clients=[];report={'passed':False,'originalDatabaseWritten':False,'realAccountsUsed':False,'capturesOriginalContent':False,'checks':[]}
    def checked(value,name):
        if not value:raise RuntimeError(name)
        report['checks'].append(name)
    def client(name):
        folder=output/name;folder.mkdir();stop=folder/'stop.request'
        cmd=[str(args.binary.resolve()),'--server','localhost','--tls-port','18090','--connect-host','127.0.0.1',
             '--certificate-sha256',receipt['publicCertificateSha256'],'--frontend',str(ROOT/'frontend/phase11'),
             '--data-dir',str(folder/'private'),'--python',sys.executable,'--stop-file',str(stop)]
        p=subprocess.Popen(cmd,cwd=ROOT,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                           encoding='utf-8',creationflags=subprocess.CREATE_NO_WINDOW);clients.append((p,stop))
        lines=queue.Queue()
        def read():
            for line in p.stdout:
                if line.startswith('http://localhost:'):lines.put(line.strip())
        threading.Thread(target=read,daemon=True).start()
        base,token=lines.get(timeout=20).split('/phase11/#companion=');s=Session(base)
        s.call('POST','/api/local/session/bootstrap',{'token':token});info=s.call('GET','/api/local/session/info');s.local_csrf=info['csrfToken']
        username='sync_'+secrets.token_hex(6);password=secrets.token_urlsafe(24)
        s.call('POST','/api/auth/register',{'username':username,'password':password,'displayName':'合成公共同步 '+name},201)
        auth=s.call('POST','/api/auth/login',{'username':username,'password':password,'deviceId':info['deviceId'],'deviceClass':'pc','deviceLabel':'合成同步 '+name})
        s.csrf=auth['csrfToken'];s.account=str(auth['user']['id'])
        return s
    try:
        a,b,outsider=client('a'),client('b'),client('outsider')
        checked(all(s.call('GET','/health/version').get('schemaVerifiedAtStartup') for s in (a,b,outsider)),'all_native_clients_use_verified_server_copy')
        conversation=a.call('POST','/api/conversations',{'kind':'group','title':'合成跨端同步','memberIds':b.account},201)
        conversation=str(conversation.get('conversation',conversation)['id'])
        outsider.call('GET',f'/api/conversations/{conversation}/messages',expected=403)
        checked(True,'nonmember_cannot_read_private_conversation')
        checked(a.call('GET','/api/friends')==[],'fresh_account_has_no_human_contacts')
        def browser_input(s):return {'base':s.base,'account':s.account,'cookies':[{'name':c.name,'value':c.value,'url':s.base,'httpOnly':True,'sameSite':'Strict'} for c in s.jar]}
        payload={'a':browser_input(a),'b':browser_input(b),'conversation':conversation,'output':str(output)}
        result=subprocess.run([shutil.which('node') or 'node',str(ROOT/'tests/client/public_sync_browser.cjs')],input=json.dumps(payload),
                              text=True,encoding='utf-8',stdout=subprocess.PIPE,stderr=subprocess.PIPE,cwd=ROOT,timeout=240,
                              creationflags=subprocess.CREATE_NO_WINDOW)
        report['browser']=json.loads((output/'browser-report.json').read_text(encoding='utf-8'))
        checked(result.returncode==0 and report['browser'].get('passed'),'actual_two_surface_public_and_chat_sync')
        report['passed']=True
    except Exception as failure:report['failure']=str(failure) if isinstance(failure,RuntimeError) else type(failure).__name__
    finally:
        for p,stop in clients:
            stop.touch()
            try:p.wait(timeout=15)
            except subprocess.TimeoutExpired:p.terminate();p.wait(timeout=8)
        report['cleanShutdown']=all(p.returncode==0 for p,_ in clients)
        report['passed']=report['passed'] and report['cleanShutdown']
        (output/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
        (ROOT/'build-client/public-sync/latest.json').write_text(json.dumps({'report':str((output/'report.json').relative_to(ROOT)),**report},ensure_ascii=False,indent=2),encoding='utf-8')
        print(json.dumps({k:v for k,v in report.items() if k!='browser'},ensure_ascii=False))
    return 0 if report['passed'] else 1
if __name__=='__main__':raise SystemExit(main())
