"""Run original startup/forms/scoring/locks/phase transitions; fake loopback website only."""
import argparse,collections,http.server,importlib.util,json,pathlib,shutil,subprocess,tempfile,threading
ROOT=pathlib.Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('greeting_site',ROOT/'tests/client/recruitment_greeting_native.py');site=importlib.util.module_from_spec(spec);spec.loader.exec_module(site)
def main():
 p=argparse.ArgumentParser();p.add_argument('--binary',type=pathlib.Path,required=True);p.add_argument('--loader',type=pathlib.Path,required=True);p.add_argument('--extension',type=pathlib.Path,required=True);p.add_argument('--mode',choices=['missing','full','low','search'],required=True);args=p.parse_args()
 run=pathlib.Path(tempfile.mkdtemp(prefix='full-start-',dir=ROOT/'build-client/function381-browser'));ext=run/'extension';shutil.copytree(args.extension,ext);manifest=json.loads((ext/'manifest.json').read_text('utf-8'));matches=['http://127.0.0.1/*'];manifest['host_permissions']=matches;manifest['content_scripts'][0]['matches']=matches;manifest['web_accessible_resources'][0]['matches']=matches;(ext/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
 jobs=[{'key':'boss:'+id,'url':'https://www.zhipin.com/job_detail/'+id+'.html','title':site.TITLE,'company':'Synthetic '+id,'description':site.JD+(' 不招实习生。' if id=='bad' else ''),'tags':'本科 实习','complete':True,'status':'ready'} for id in ['first','bad']]
 seed={'version':1,'profile':{'scorePolicyVersion':3,'rolePolicyVersion':2,'replyAutomationPolicyVersion':3,'dailyStatusSyncPolicyVersion':1,'resumeAttachmentPolicyVersion':1,'minOverallScore':100 if args.mode=='low' else 0,'resumeFile':'' if args.mode=='missing' else 'Synthetic.pdf','resumeText':'C++ Linux TCP HTTP epoll STL RAII CMake Git MySQL Redis Docker','careerDirection':'C++ 后端实习','target':20,'batchCandidateLimit':1,'aiReplyEnabled':False,'dailyStatusSyncEnabled':False,'autoContinueAfterPatrol':False},'jobs':[] if args.mode=='search' else jobs,'runner':None}
 bootstrap=ext/'bootstrap.js';text=bootstrap.read_text('utf-8').replace("await import(chrome.runtime.getURL('legacy.js'))","if(!GM_getValue('cpp-helper-v1',null))await GM_setValue('cpp-helper-v1',"+json.dumps(seed,ensure_ascii=True)+");await import(chrome.runtime.getURL('legacy.js'))");bootstrap.write_text(text,encoding='utf-8')
 legacy=ext/'legacy.js';text=legacy.read_text('utf-8').replace('url:E.safeUrl(location.href)','url:"https://www.zhipin.com/job_detail/"+id+".html"')
 # Network routing adapters only: leave every original task/business function intact.
 text=text.replace('location.assign(url);',"location.assign(new URL(url).pathname+new URL(url).search);")
 legacy.write_text(text,encoding='utf-8')
 class FullSite(site.Site):
  def do_GET(self):
   if self.path.startswith('/web/geek/jobs'):
    data=('<!doctype html><meta charset=utf-8><div class=nav-figure>synthetic signed in</div><ul><li class=job-card-box><a class=job-name href="https://www.zhipin.com/job_detail/first.html">'+site.TITLE+'</a><div class=company-name>Synthetic first</div><div class=job-info>本科 实习</div><div class=job-desc>'+site.JD+'</div></li></ul><p>没有更多了</p>').encode();self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data);return
   super().do_GET()
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),FullSite);server.mode='on';server.effects=collections.Counter();t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
 try:
  r=subprocess.run([str(args.binary.resolve()),str(args.loader.resolve()),str(run/'data'),'http://127.0.0.1:'+str(server.server_port),str(ext),str(run/'report.json'),args.mode],capture_output=True,timeout=85,creationflags=subprocess.CREATE_NO_WINDOW);d=json.loads((run/'report.json').read_text('utf-8'));counts=dict(server.effects);expected={'first':1} if args.mode in ('full','search') else {};passed=r.returncode==0 and counts==expected
  print(json.dumps({'passed':passed,'mode':args.mode,'checks':d['checks'],'error':d['error'],'catalog':d.get('lastCatalog'),'counts':counts,'artifact':str(run),'externalNetwork':False,'realSends':0}));return 0 if passed else 1
 finally:server.shutdown();server.server_close();t.join(timeout=3)
if __name__=='__main__':raise SystemExit(main())
