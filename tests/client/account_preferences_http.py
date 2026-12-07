"""Allowlisted appearance preferences, using synthetic accounts on loopback only."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
from pathlib import Path
import secrets
from urllib.parse import urlsplit


def run(base):
    target=urlsplit(base)
    if target.scheme!='http' or target.hostname not in ('127.0.0.1','localhost','::1'):raise ValueError('isolated loopback required')
    checks=[]
    def checked(condition,name):
        if not condition:raise AssertionError(name)
        checks.append(name)
    def request(method,path,data=None,session=None):
        connection=http.client.HTTPConnection(target.hostname,target.port,timeout=10)
        headers={'Origin':base}
        if session:headers.update(Cookie=session[0],**{'X-CSRF-Token':session[1]})
        if data is not None:headers['Content-Type']='application/json'
        try:
            connection.request(method,path,body=json.dumps(data) if data is not None else None,headers=headers)
            response=connection.getresponse();content=response.read();cookie=response.getheader('Set-Cookie','').split(';',1)[0]
            return response.status,json.loads(content) if content else {},cookie
        finally:connection.close()
    def account():
        fields={'username':'prefs_'+secrets.token_hex(7),'password':secrets.token_urlsafe(24),'displayName':'Synthetic preferences'}
        if request('POST','/api/auth/register',fields)[0]!=201:raise AssertionError('registration')
        fields.update(deviceId=secrets.token_hex(32),deviceClass='pc',deviceLabel='Synthetic PC')
        status,data,cookie=request('POST','/api/auth/login',fields)
        if status!=200:raise AssertionError('login')
        return cookie,data['csrfToken']
    first,second=account(),account();path='/api/me/preferences'
    checked(request('GET',path)[0]==401,'preferencesRequireAccount')
    status,data,_=request('GET',path,session=first)
    checked(status==200 and data=={'revision':'0','theme':'dark','reducedMotion':False},'newAccountDefaults')
    status,data,_=request('PATCH',path,{'revision':'0','theme':'light','reducedMotion':'true'},first)
    checked(status==200 and data=={'revision':'1','theme':'light','reducedMotion':True},'saveAndReturnAppearance')
    checked(request('GET',path,session=second)[1]['revision']=='0','accountPreferencesAreIsolated')
    checked(request('PATCH',path,{'revision':'0','theme':'dark','reducedMotion':'false'},first)[0]==409,'staleRevisionCannotOverwrite')
    with ThreadPoolExecutor(max_workers=2) as pool:
        results=list(pool.map(lambda theme:request('PATCH',path,{'revision':'1','theme':theme,'reducedMotion':'false'},first)[0],['dark','light']))
    checked(sorted(results)==[200,409],'concurrentSavesHaveOneWinner')
    checked(request('GET',path,session=first)[1]['revision']=='2','savedRevisionSurvivesFreshRequest')
    checked(request('PATCH',path,{'revision':'2','theme':'dark','reducedMotion':'false','extra':'synthetic'},first)[0]==400,'onlyAppearanceFieldsAccepted')
    return {'passed':True,'checks':checks,'syntheticOnly':True}


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--base',required=True);parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args();report=run(args.base);args.output.write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report))
