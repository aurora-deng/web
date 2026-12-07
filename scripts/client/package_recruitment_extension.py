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
    content=content.replace("先看匹配条件，再开始收集。已内置你确认过的简历技能。","可采集、筛选并保存本机草稿；发送、AI、附件与导出功能将在后续阶段接入客户端。")
    button_boundary="else if(PAUSE_LOCKED_ACTIONS.has(label))el.dataset.pauseLocked='true';return el;};"
    if content.count(button_boundary)!=1:raise RuntimeError('Legacy button boundary changed; package requires review')
    content=content.replace(button_boundary,"else if(PAUSE_LOCKED_ACTIONS.has(label))el.dataset.pauseLocked='true';if(/投递|发简历|发附件|发送|AI|解析|导出|备份/.test(label)){el.disabled=true;el.title='本功能正在迁移到 NEBULA 客户端，当前阶段尚未开放';}return el;};")
    content=content.replace("type:'password','aria-label':'AI API Key'","type:'password',disabled:true,'aria-label':'AI API Key'")
    output=output.resolve()
    allowed=(ROOT/'build-client').resolve()
    if not output.is_relative_to(allowed):raise ValueError('Package must stay in the project build-client directory')
    if any(part.is_symlink() or getattr(part,'is_junction',lambda:False)() for part in (output,*output.parents) if part.exists()):raise ValueError('Package cannot use a symbolic link or junction')
    output.mkdir(parents=True,exist_ok=True)
    resources=ROOT/'client/companion/RecruitmentExtension'
    for name in ('manifest.json','bootstrap.js'):shutil.copyfile(resources/name,output/name)
    (output/'legacy.js').write_text(content,encoding='utf-8')
    record={'source':'frontend/phase11/jobs/boss-helper.user.js','sourceVersion':'3.23.1',
            'sourceSha256':hashlib.sha256(original.encode()).hexdigest(),'mode':'read-only',
            'guardedActions':['send_message','send_resume','account_setting','contact','site_confirmation'],
            'files':{name:hashlib.sha256((output/name).read_bytes()).hexdigest() for name in ('manifest.json','bootstrap.js','legacy.js')}}
    (output/'package.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8')
    return record


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--output',type=Path,required=True)
    result=package(parser.parse_args().output)
    print(json.dumps({'packaged':True,'version':result['sourceVersion'],'mode':result['mode'],'downloads':False}))
