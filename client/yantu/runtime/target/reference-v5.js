(() => {
    'use strict';
    const groups = [
        ['今天与规划',[['overview','今日总览'],['schools','目标院校'],['timeline','时间周期表'],['planning','学习计划'],['exams','考试日历']]],
        ['资料与知识',[['resources','学习资料'],['papers','真题试卷'],['mindmaps','思维导图'],['capture','收集箱'],['knowledge','知识点'],['boards','关联白板'],['search','全文检索']]],
        ['练习与复习',[['mistakes','错题集'],['studyReview','复习卡'],['practice','组卷与练习'],['exam-sessions','选填题模拟']]],
        ['分析与辅导',[['scores','成绩追踪'],['review','每日复盘'],['weekly','学习周报'],['subjectTools','科目工具'],['assistant','小研助手'],['assistant-workspace','资料辅导与草稿']]],
        ['陪伴与数据',[['mood','心情墙'],['notifications','提醒通知'],['connection','设备与数据']]],
    ];
    const notices = {
        schools:'ⓘ 院校库是整理过的参考资料，不等于实时、完整的官方招生信息。请核对适用年度、来源与核验日期；个人补充需复核。',
        review:'ⓘ 每日复盘记录你自己的心得与评分；学习周报按计时、任务、复习和错题反馈计算，不是能力评价。',
        weekly:'ⓘ 按记录行为计算：数字来自计时、任务、复习作答与错题反馈。没有记录的行为不会被推算，也不能据此判断你是否努力。',
        subjectTools:'ⓘ 六类记录共用来源链接、原文位置与精确引用。代码只作为文本保存，不在这里运行；公式放在对应记录里。',
        notifications:'ⓘ 已配置 · 授权状态见设备设置 · 退出后不保证送达。请用延迟测试核实后台接收情况，发送失败会保留记录。',
        connection:'ⓘ 账号工作区与独立本机模式能力不同。内嵌资料仍按本人权限访问，不会因接入变成公共内容。',
        practice:'ⓘ 在线练习仅支持关联原试卷的选择题、填空题。简答与解答题请下载原卷打印。看解析不会自动计为做对；关掉题组不会把未反馈的题算成已完成。',
        'exam-sessions':'ⓘ 在线模拟仅承接原试卷选填题，其他题目请下载原卷打印。未作答不自动记 0；入库前需核对成绩与来源快照。',
        search:'ⓘ 检索只覆盖已索引、本人可读的文本；未索引和没有文字层的附件不会假装命中。',
        mindmaps:'ⓘ 此处保存与查找已有导图；原件保持原样。编辑节点与连线请打开关联白板。',
        assistant:'ⓘ 三个入口分别是：研途助手（带学习记录）、消息里的小研好友、资料辅导（限定资料范围生成草稿）。',
    };
    function note(view,text) {
        const host=document.getElementById('view-'+view);if(!host||host.querySelector(':scope > .v5-study-notice'))return;
        const node=document.createElement('aside');node.className='v5-study-notice';node.textContent=text;host.prepend(node);
    }
    let announcedView;
    function decorate() {
        const view=document.querySelector('.view.active')?.id.slice(5)||'overview';
        document.body.dataset.referenceView=view;
        if(document.body.classList.contains('v5-hosted')&&parent!==window&&announcedView!==view){
            announcedView=view;parent.postMessage({type:'nebula-study-ready',view},location.origin);
        }
        if(view==='assistant')void mountXiaoYan();
        const navigation=document.querySelector('.sidebar nav');
        if(navigation) {
            for(const [title,entries] of groups) {
                let section=navigation.querySelector('[data-v5-group="'+title+'"]');
                if(!section){section=document.createElement('section');section.dataset.v5Group=title;const heading=document.createElement('h2');heading.textContent=title;section.append(heading);navigation.append(section);}
                for(const [id,label] of entries) {
                    const button=navigation.querySelector('.nav-item[data-view="'+id+'"]');if(!button)continue;
                    let caption=button.querySelector('[data-v5-caption]');
                    if(!caption){for(const node of [...button.childNodes])if(node.nodeType===Node.TEXT_NODE)node.remove();caption=document.createElement('span');caption.dataset.v5Caption='';button.append(caption);}
                    caption.textContent=label;if(button.parentElement!==section)section.append(button);
                }
            }
        }
        for(const [id,text] of Object.entries(notices))note(id,text);
        const report=document.getElementById('weeklyReport');
        const weekly=document.getElementById('view-weekly')?.querySelector('.workspace-content');
        if(report&&weekly&&report.parentElement!==weekly)weekly.append(report);
    }
    async function mountXiaoYan(){
        if(!window.YantuEnvironment?.hosted||parent===window)return;
        const view=document.getElementById('view-assistant');if(!view||view.dataset.xiaoyanState)return;
        view.dataset.xiaoyanState='loading';
        const panel=document.createElement('div');panel.className='v5-study-xiaoyan';
        let legacy=[],legacyToggle;
        try{
            const response=await fetch('/phase11/asset-manifest.json',{cache:'no-cache',credentials:'same-origin'});
            if(!response.ok)throw Error('小研资源版本暂不可读');
            const manifest=await response.json();if(!/^[a-f0-9]{16}$/.test(manifest.version))throw Error('无效的小研资源版本');
            const {AssistantPanel}=await import('/phase11/shared/AssistantPanel/AssistantPanel.js?v='+manifest.version);
            legacy=[...view.children].filter(child=>!child.classList.contains('v5-study-notice')).map(child=>[child,child.hidden]);
            for(const [child]of legacy)child.hidden=true;
            legacyToggle=document.createElement('button');legacyToggle.type='button';legacyToggle.textContent='查看原研途助手历史';legacyToggle.className='v5-legacy-assistant';let showLegacy=false;
            legacyToggle.onclick=()=>{showLegacy=!showLegacy;panel.hidden=showLegacy;for(const [child,wasHidden]of legacy)child.hidden=showLegacy?wasHidden:true;legacyToggle.textContent=showLegacy?'返回新版小研':'查看原研途助手历史';};view.append(legacyToggle);
            view.append(panel);const assistant=new AssistantPanel(panel,{surface:'study'});await assistant.start();
            view.dataset.xiaoyanState='ready';
            addEventListener('pagehide',()=>assistant.dispose(),{once:true});
        }catch{
            panel.remove();legacyToggle?.remove();for(const [child,wasHidden]of legacy)child.hidden=wasHidden;
            view.dataset.xiaoyanState='failed';
            const retry=document.createElement('button');retry.type='button';retry.textContent='重试新版小研（原历史与草稿保留）';
            retry.onclick=()=>{retry.remove();delete view.dataset.xiaoyanState;void mountXiaoYan();};view.prepend(retry);
        }
    }
    function init() {
        document.body.classList.add('v5-study');
        document.body.classList.toggle('v5-hosted',Boolean(window.YantuEnvironment?.hosted&&parent!==window));
        if(window.Workspace&&!document.getElementById('view-weekly'))Workspace.view('weekly','学习周报','chart-column',()=>{});
        decorate();
        // Observe view activation and newly registered modules, never edit forms or drafts.
        const main=document.getElementById('mainContent');let queued=false;
        const observer=new MutationObserver(records=>{
            if(!records.some(record=>record.type==='childList'&&[...record.addedNodes].some(n=>n.nodeType===1&&n.matches?.('.view'))||record.type==='attributes'&&record.target.matches?.('.view')))return;
            if(!queued){queued=true;queueMicrotask(()=>{queued=false;decorate();});}
        });
        if(main)observer.observe(main,{childList:true,subtree:true,attributes:true,attributeFilter:['class']});
        addEventListener('workspace-ready',decorate);addEventListener('workbench-ready',decorate);
        addEventListener('pagehide',()=>observer.disconnect(),{once:true});
    }
    if(document.readyState==='loading')addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
