"""Synthetic account-device contract against an explicitly isolated loopback server.

Creates test accounts only. Credentials and session values stay in memory and
never enter the result file. The caller must provision an empty disposable DB.
"""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
from pathlib import Path
import secrets
import socket
import struct
import time
from urllib.parse import urlsplit


def run(base):
    target=urlsplit(base)
    if target.scheme!='http' or target.hostname not in ('127.0.0.1','localhost','::1') or target.path not in ('','/'):
        raise ValueError('This synthetic contract requires an isolated loopback HTTP server')
    checks=[]
    def checked(condition,name):
        if not condition:raise AssertionError(name)
        checks.append(name)
    def request(method,path,data=None,session=None):
        headers={'Origin':base.rstrip('/')}
        if data is not None:headers['Content-Type']='application/json'
        if session:headers.update({'Cookie':session[0],'X-CSRF-Token':session[1]})
        connection=http.client.HTTPConnection(target.hostname,target.port,timeout=10)
        try:
            connection.request(method,path,body=json.dumps(data) if data is not None else None,headers=headers)
            response=connection.getresponse();body=response.read();cookie=response.getheader('Set-Cookie','').split(';',1)[0]
            return response.status,json.loads(body) if body else {},cookie
        finally:connection.close()
    def websocket(session):
        stream=socket.create_connection((target.hostname,target.port),timeout=3)
        nonce=base64.b64encode(secrets.token_bytes(16)).decode()
        headers=f'GET /ws HTTP/1.1\r\nHost: {target.netloc}\r\nOrigin: {base}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {nonce}\r\nCookie: {session[0]}\r\n\r\n'
        stream.sendall(headers.encode());data=b''
        try:
            while b'\r\n\r\n' not in data:
                part=stream.recv(4096)
                if not part or len(data)>16384:raise AssertionError('websocket header missing')
                data+=part
            header,pending=data.split(b'\r\n\r\n',1)
            return int(header.split(b' ',2)[1]),stream,pending
        except BaseException:stream.close();raise
    def closed(stream,pending):
        deadline=time.monotonic()+3;data=pending
        while time.monotonic()<deadline:
            while len(data)>=2:
                opcode=data[0]&15;length=data[1]&127;start=2
                if length==126:
                    if len(data)<4:break
                    length=struct.unpack('!H',data[2:4])[0];start=4
                elif length==127:
                    if len(data)<10:break
                    length=struct.unpack('!Q',data[2:10])[0];start=10
                if opcode==8:return True
                if length>16384:raise AssertionError('unexpected synthetic frame size')
                if len(data)<start+length:break
                data=data[start+length:]
            try:part=stream.recv(4096)
            except socket.timeout:return False
            if not part:return True
            data+=part
        return False
    password=secrets.token_urlsafe(24)
    username='device_'+secrets.token_hex(7)
    status,_,_=request('POST','/api/auth/register',{'username':username,'password':password,'displayName':'Synthetic device contract'})
    checked(status==201,'syntheticRegistration')
    identities={name:secrets.token_hex(32) for name in ('pc1','pc2','pc3','mobile1','mobile2','mobile3','mobile4','race1','race2','race3')}
    def login(name):
        kind='mobile' if name.startswith('mobile') else 'pc'
        status,data,cookie=request('POST','/api/auth/login',{'username':username,'password':password,
            'deviceId':identities[name],'deviceClass':kind,'deviceLabel':'Synthetic '+name})
        if status!=200:raise AssertionError('syntheticLogin:'+str(status))
        return cookie,data['csrfToken']
    first=login('pc1');time.sleep(.02);second=login('pc2');time.sleep(.02)
    checked(request('POST','/api/me/devices/activity',{},first)[0]==200,'actualActivityAccepted')
    before=request('GET','/api/me/devices',session=first)[1]['devices']
    firstTime=next(d['lastActivity'] for d in before if d['id']==identities['pc1'])
    request('GET','/api/me',session=first)
    after=request('GET','/api/me/devices',session=first)[1]['devices']
    checked(next(d['lastActivity'] for d in after if d['id']==identities['pc1'])==firstTime,'heartbeatDoesNotRefreshUserActivity')
    firstStatus,firstSocket,firstPending=websocket(first)
    secondStatus,secondSocket,secondPending=websocket(second)
    try:
        checked(firstStatus==101 and secondStatus==101,'activeDeviceWebSocketsConnect')
        third=login('pc3')
        checked(closed(secondSocket,secondPending),'evictedDeviceWebSocketCloses')
        checked(closed(firstSocket,firstPending),'accountScopedInvalidationClosesExistingConnections')
    finally:firstSocket.close();secondSocket.close()
    status,data,_=request('GET','/api/me',session=second)
    checked(status==401 and data.get('message')=='device_replaced','pcThirdEvictsLeastActivePc')
    checked(request('GET','/api/me',session=first)[0]==200,'recentlyUsedPcRetained')
    status,stream,_=websocket(first)
    try:checked(status==101,'retainedDeviceCanReconnectWebSocket')
    finally:stream.close()
    status,stream,_=websocket(second)
    try:checked(status in (401,403),'evictedDeviceCannotReconnectWebSocket')
    finally:stream.close()
    mobile=[login('mobile'+str(i)) for i in range(1,5)]
    checked(request('GET','/api/me',session=mobile[0])[0]==401,'mobileFourthEvictsLeastActiveMobile')
    checked(request('GET','/api/me',session=third)[0]==200,'mobileReplacementDoesNotEvictPc')
    same=login('pc3')
    checked(request('GET','/api/me',session=third)[0]==200,'multipleSessionsOnOneDeviceDoNotConsumeSlots')
    rows=request('GET','/api/me/devices',session=same)[1]['devices']
    checked(sum(d['connected'] for d in rows)==5,'fiveConnectedDevices')
    checked(request('DELETE','/api/me/devices/'+identities['pc1'],session=same)[0]==200,'explicitDeviceSignoutAccepted')
    status,data,_=request('GET','/api/me',session=first)
    checked(status==401 and data.get('message')=='device_signed_out','explicitDeviceSignoutReason')
    with ThreadPoolExecutor(max_workers=3) as pool:list(pool.map(login,['race1','race2','race3']))
    # Use a retained mobile session: concurrent PC admissions may evict all old PCs.
    rows=request('GET','/api/me/devices',session=mobile[-1])[1]['devices']
    checked(sum(d['connected'] and d['kind']=='pc' for d in rows)==2,'concurrentAdmissionsRespectPcQuota')
    checked(sum(d['connected'] for d in rows)==5,'concurrentAdmissionsRespectTotalQuota')
    checked(request('GET','/api/client/releases/latest?platform=windows&arch=x64')[0]==404,'emptyReleaseCatalogDoesNotAdvertiseUnsignedPackage')
    return {'passed':True,'checks':checks,'syntheticOnly':True}


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--base',required=True);parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args();report=run(args.base)
    args.output.write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report))
