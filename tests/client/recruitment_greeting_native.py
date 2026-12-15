"""Exercise the complete first-contact batch against loopback-only fake BOSS pages."""
import argparse,collections,http.server,json,pathlib,shutil,subprocess,tempfile,threading,urllib.parse
ROOT=pathlib.Path(__file__).resolve().parents[2]
JD='C++ Linux TCP HTTP 后端服务端开发，数据结构 STL RAII 多线程 epoll CMake Git MySQL Redis Docker 性能优化。实习岗位，本科在校生，每周五天，三个月以上。'
TITLE='C++ 后端开发实习生'
class Site(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        path=urllib.parse.urlsplit(self.path).path
        if path.startswith('/effect/'):
            self.server.effects[path.rsplit('/',1)[1]]+=1;body='ok'
        elif path=='/web/geek/notify-set':
            checked='' if self.server.mode=='off' else 'ui-switch-checked'
            body=f'<div class=nav-figure>synthetic signed in</div><h4><span class="ui-switch {checked}">synthetic read-only setting</span></h4>'
        elif path.startswith('/job_detail/'):
            job=path.rsplit('/',1)[1].split('.')[0]
            observed='false' if self.server.mode=='uncertain' else 'true'
            label='继续沟通' if job=='first' and self.server.mode=='existing' else '立即沟通'
            jd=JD+(' 不招实习生。' if job=='first' and self.server.mode=='changed' else '')
            body=f'''<div class=nav-figure>synthetic signed in</div><div class=job-banner><h1>{TITLE}</h1><p>本科 实习</p></div><div class=sider-company><div class=company-info><a>Synthetic {job}</a></div></div><div class=job-detail><div class=job-sec-text>{jd}</div></div><a class=op-btn-chat href="#">{label}</a><script>document.querySelector('.op-btn-chat').onclick=e=>{{e.preventDefault();fetch('/effect/{job}');if({observed})e.currentTarget.textContent='继续沟通';}};</script>'''
        else:body='<div class=nav-figure>synthetic signed in</div><p>Synthetic job list</p>'
        payload=('<!doctype html><meta charset=utf-8><style>body{font:18px sans-serif}a.op-btn-chat{display:block;background:cyan;margin:12px;padding:20px}</style>'+body).encode()
        self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
def main():
    p=argparse.ArgumentParser();p.add_argument('--binary',type=pathlib.Path,required=True);p.add_argument('--loader',type=pathlib.Path,required=True);p.add_argument('--extension',type=pathlib.Path,required=True);p.add_argument('--mode',choices=['on','off','uncertain','cancel','existing','changed'],default='on');args=p.parse_args()
    parent=ROOT/'build-client/function381-browser';parent.mkdir(parents=True,exist_ok=True);run=pathlib.Path(tempfile.mkdtemp(prefix='greeting-',dir=parent));ext=run/'extension';shutil.copytree(args.extension,ext)
    manifest=json.loads((ext/'manifest.json').read_text('utf-8'));matches=['http://127.0.0.1/*'];manifest['host_permissions']=matches;manifest['content_scripts'][0]['matches']=matches;manifest['web_accessible_resources'][0]['matches']=matches;(ext/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
    jobs=[{'key':'boss:'+id,'url':'https://www.zhipin.com/job_detail/'+id+'.html','title':TITLE,'company':'Synthetic '+id,'description':JD,'tags':'本科 实习','complete':True,'status':'ready'} for id in ['first','second']]
    seed={'version':1,'profile':{'scorePolicyVersion':3,'rolePolicyVersion':2,'minOverallScore':0,'resumeText':'C++ Linux TCP HTTP epoll STL RAII CMake Git MySQL Redis Docker','careerDirection':'C++ 后端实习','target':20},'jobs':jobs,'runner':None}
    bootstrap=ext/'bootstrap.js';text=bootstrap.read_text('utf-8');text=text.replace("await import(chrome.runtime.getURL('legacy.js'))","if(!GM_getValue('cpp-helper-v1',null))await GM_setValue('cpp-helper-v1',"+json.dumps(seed,ensure_ascii=True)+");await import(chrome.runtime.getURL('legacy.js'))");bootstrap.write_text(text,encoding='utf-8')
    legacy=ext/'legacy.js';text=legacy.read_text('utf-8');text=text.replace('url:E.safeUrl(location.href)','url:"https://www.zhipin.com/job_detail/"+id+".html"');legacy.write_text(text,encoding='utf-8')
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Site);server.mode=args.mode;server.effects=collections.Counter();thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        result=subprocess.run([str(args.binary.resolve()),str(args.loader.resolve()),str(run/'data'),'http://127.0.0.1:'+str(server.server_port),str(ext),str(run/'report.json'),args.mode],capture_output=True,timeout=70,creationflags=subprocess.CREATE_NO_WINDOW)
        report=json.loads((run/'report.json').read_text('utf-8'));counts=dict(server.effects);expected={} if args.mode=='off' else {'first':1,'second':1} if args.mode=='on' else {'second':1} if args.mode in ('existing','changed') else {'first':1};passed=result.returncode==0 and counts==expected
        if passed and args.mode=='existing':
            receipts=list((run/'data/r').rglob('*.bin'));passed=len(receipts)==1
        if passed and args.mode in ('existing','changed'):passed=report['batch']['results'][0]['state']=='skipped'
        print(json.dumps({'passed':passed,'mode':args.mode,'counts':counts,'artifact':str(run),'error':report.get('error'),'state':report.get('batch',{}).get('state'),'realGreetings':0,'externalNetwork':False}));return 0 if passed else 1
    finally:server.shutdown();server.server_close();thread.join(timeout=3)
if __name__=='__main__':raise SystemExit(main())
