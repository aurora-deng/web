"""Package the existing project script; no downloads, manager installation or profiles."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil

ROOT=Path(__file__).resolve().parents[2]


def package(output):
    source=ROOT/'frontend/phase11/jobs/boss-helper.user.js'
    original=source.read_text(encoding='utf-8')
    changes={
        'if(stay.length===1){stay[0].click();':
            'if(stay.length===1){globalThis.NebulaManagedRecruitment.beforeAction("site_confirmation");stay[0].click();',
        'async function sendChatTextOnce(message,options={}) {':
            'async function sendChatTextOnce(message,options={}) {\n    globalThis.NebulaManagedRecruitment.beforeAction("send_message");',
        'async function sendResumeOnce(options={}) {':
            'async function sendResumeOnce(options={}) {\n    globalThis.NebulaManagedRecruitment.beforeAction("send_resume");',
        'async function checkAccountGreeting(r) {':
            'async function checkAccountGreeting(r) {\n    globalThis.NebulaManagedRecruitment.beforeAction("account_setting");',
        '// Persist before impact. A reload/crash must never retry an ambiguous send.':
            'globalThis.NebulaManagedRecruitment.beforeAction("contact");\n          // Persist before impact. A reload/crash must never retry an ambiguous send.',
    }
    # UserScript manager directives do not belong to a packaged Chrome extension.
    content=original.split('// ==/UserScript==',1)[1] if original.startswith('// ==UserScript==') else original
    for before,after in changes.items():
        if content.count(before)!=1:raise RuntimeError('Legacy write boundary changed; package requires review')
        content=content.replace(before,after)
    content=content.replace("text:'C++ 实习助手 · 脚本猫版'","text:'招聘助手 · NEBULA托管版'")
    for before,after in {
        "function saveProfileForm() {":"function saveProfileForm(previewOnly=false,validateOnly=false) {",
        "if(!p.resumeFile)throw Error('请填写BOSS附件的完整文件名或关键词。');":"if(!previewOnly&&!p.resumeFile)throw Error('请填写BOSS附件的完整文件名或关键词。');",
        "if(aiKey){GM_setValue(AI_SECRET,aiKey);":"if(aiKey&&!validateOnly){GM_setValue(AI_SECRET,aiKey);",
        "p.extraQueries=E.resumeQueries(p);panel.querySelector('#cpp-queries')":"p.extraQueries=E.resumeQueries(p);if(!validateOnly)panel.querySelector('#cpp-queries')",
        "    clearTimeout(draftTimer);draftTimer=null;\n    return mutate(d=>{if(d.runner)":"    if(validateOnly)return Promise.resolve();\n    clearTimeout(draftTimer);draftTimer=null;\n    return mutate(d=>{if(d.runner)",
        "const latest=read(),result=fn(latest);if(options.reconcile!==false)":"const latest=read(),result=fn(latest);pruneRejectedCandidates(latest);if(options.reconcile!==false)",
        "  function rememberState(d,job) {":"  function rememberState(d,job) {\n    if(d.candidateFilterExclusions?.token===(d.runner?.token||'manual')&&d.candidateFilterExclusions.keys.includes(job.key||E.key(job)))return null;",
        "    const byKey=new Map(d.jobs.filter(j=>j.key).map(j=>[j.key,j]));":"    pruneRejectedCandidates(d);\n    const byKey=new Map(d.jobs.filter(j=>j.key).map(j=>[j.key,j]));",
        "[...db.jobs].filter(j=>(progress===":"[...db.jobs].filter(j=>!j.candidateFiltered&&(progress===",
        "人工最高优先级：跳过自动筛选与分数线":"人工优先：通过资格与最低分后优先处理",
        "async function maybeStartDailyStatusSync(force=false,now=Date.now()) {":"async function maybeStartDailyStatusSync(force=false,now=Date.now()) { if(!globalThis.NebulaManagedRecruitment.automationAllowed())return false;",
        "async function maybeStartAiPatrol() {":"async function maybeStartAiPatrol() { if(!globalThis.NebulaManagedRecruitment.automationAllowed())return false;",
        "async function begin(mode,queue,pipeline=false,options={}) {":"async function begin(mode,queue,pipeline=false,options={}) {\n    if(!['search','review'].includes(mode))globalThis.NebulaManagedRecruitment.beforeAction('legacy_automation');",
        "    const snapshot=read(),candidate=snapshot.runner;if(snapshot.pauseState?.active||!candidate||candidate.owner!==tabId)return {_idle:true,state:snapshot};":"    const snapshot=read(),candidate=snapshot.runner;if(!globalThis.NebulaManagedRecruitment.runnerAllowed(candidate)||snapshot.pauseState?.active||!candidate||candidate.owner!==tabId)return {_idle:true,state:snapshot};",
        "owner:tabId,page:pageId,heartbeat:Date.now()":"nebulaBrowserSession:globalThis.NebulaManagedRecruitment.browserSession(),nebulaExecutionMode:options.origin==='nebula_preview'?'preview':globalThis.NebulaManagedRecruitment.executionMode(),owner:tabId,page:pageId,heartbeat:Date.now()",
        "d.runner={...saved,owner:tabId,page:null":"d.runner={...saved,nebulaBrowserSession:globalThis.NebulaManagedRecruitment.browserSession(),nebulaExecutionMode:globalThis.NebulaManagedRecruitment.executionMode(),owner:tabId,page:null",
        "async function resumeHeldTask() {":"async function resumeHeldTask() {\n    if(!globalThis.NebulaManagedRecruitment.browserSession())throw Error('浏览器任务通道尚未就绪，请稍后手动继续。');",
        "if(!r||r.token!==token||r.owner!==tabId||r.day!==E.day())":"if(!globalThis.NebulaManagedRecruitment.runnerAllowed(r)||!r||r.token!==token||r.owner!==tabId||r.day!==E.day())",
        "async function navigate(url,options={}) {":"async function navigate(url,options={}) {\n    const navigationToken=read().runner?.token;if(!navigationToken||!globalThis.NebulaManagedRecruitment.runnerAllowed(read().runner))return;",
        "location.assign(url);":"if(read().runner?.token===navigationToken&&globalThis.NebulaManagedRecruitment.runnerAllowed(read().runner))location.assign(url);",
        "async function cleanupExpired(force=false) {":"async function cleanupExpired(force=false) {if(!force&&!globalThis.NebulaManagedRecruitment.browserSession())return 0;",
        "async function syncLiveState(force=false) {":"async function syncLiveState(force=false) {\n    if(!force&&!globalThis.NebulaManagedRecruitment.browserSession())return false;",
        "}else if(r.pipeline&&r.mode==='review'){":"}else if(r.pipeline&&r.mode==='review'){\n      if(r.nebulaExecutionMode!=='automation'){await stop('只读预览完成；一键自动投递请使用原插件的一键启动。');globalThis.NebulaManagedRecruitment.hooks.publishPreview();return;}",
        "async function hold(message='用户已强制暂停。',source='manual') {":"async function hold(message='用户已强制暂停。',source='manual') {\n    await globalThis.NebulaManagedRecruitment.revokeAutomation();",
        "if(document.body)setup();else ensureMounted();":"if(document.body){setup();installRecruitmentWorkbench();}else ensureMounted();",
    }.items():
        if content.count(before)!=1:raise RuntimeError('Legacy preview boundary changed; package requires review')
        content=content.replace(before,after)
    begin_guard="if(!['search','review'].includes(mode))globalThis.NebulaManagedRecruitment.beforeAction('legacy_automation');"
    content=content.replace(begin_guard,begin_guard+"\n    if(!globalThis.NebulaManagedRecruitment.browserSession())throw Error('浏览器任务通道尚未就绪，请稍后手动启动。');")
    hook='\n'.join((ROOT/'client/companion/RecruitmentExtension'/name).read_text(encoding='utf-8') for name in ('greeting.js','confirmed.js','qualification.js','automation.js','workbench.js'))
    content=content.replace('  function ensureMounted() {',hook+'\n  function ensureMounted() {')
    button_action="const button=(label,fn)=>{const el=node('button',{type:'button',text:label,onclick:QUEUE_START_ACTIONS.has(label)?()=>runPrimaryAction(label,fn):fn});"
    if content.count(button_action)!=1:raise RuntimeError('Original button action boundary changed; package requires review')
    content=content.replace(button_action,"const button=(label,fn)=>{const el=node('button',{type:'button',text:label});el.addEventListener('click',event=>Promise.resolve().then(()=>globalThis.NebulaManagedRecruitment.runPanelAction(label,event,()=>QUEUE_START_ACTIONS.has(label)?runPrimaryAction(label,fn):fn())).catch(e=>{notice(e.message);}));")
    output=output.resolve()
    allowed=(ROOT/'build-client').resolve()
    if not output.is_relative_to(allowed):raise ValueError('Package must stay in the project build-client directory')
    if any(part.is_symlink() or getattr(part,'is_junction',lambda:False)() for part in (output,*output.parents) if part.exists()):raise ValueError('Package cannot use a symbolic link or junction')
    output.mkdir(parents=True,exist_ok=True)
    resources=ROOT/'client/companion/RecruitmentExtension'
    for name in ('manifest.json','bootstrap.js','native-channel.html','native-channel.js','catalog.js'):shutil.copyfile(resources/name,output/name)
    (output/'legacy.js').write_text(content,encoding='utf-8')
    record={'source':'frontend/phase11/jobs/boss-helper.user.js','sourceVersion':'3.23.1','extensionVersion':json.loads((resources/'manifest.json').read_text(encoding='utf-8'))['version'],
            'sourceSha256':hashlib.sha256(original.encode()).hexdigest(),'mode':'original-pipeline',
            'guardedActions':['send_message','send_resume','account_setting','contact','site_confirmation','legacy_automation'],
            'files':{name:hashlib.sha256((output/name).read_bytes()).hexdigest() for name in ('manifest.json','bootstrap.js','legacy.js','native-channel.html','native-channel.js','catalog.js')}}
    (output/'package.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8')
    return record


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--output',type=Path,required=True)
    result=package(parser.parse_args().output)
    print(json.dumps({'packaged':True,'version':result['extensionVersion'],'mode':result['mode'],'downloads':False}))
