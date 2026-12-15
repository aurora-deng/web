/* Preserve the original helper's task transitions and business decisions. */
function installOriginalAutomation() {
  const managed=globalThis.NebulaManagedRecruitment;
  const starters=new Set(['一键自动投递（从搜索开始）','一键投递已筛选岗位','开启回复巡检与自动发简历','自动复核候选JD','开始复核队列','开始打招呼队列','开始附件/进度巡检','确认所选并沟通','确认并开始','立即执行全量状态巡检','接管AI','检查到期会话']);
  managed.hooks.panelPolicy=label=>{
    if(label==='暂停')return 'pause';
    if(label==='继续')return read().pauseState?.savedRunner?.nebulaExecutionMode==='preview'?'':'automation';
    if(starters.has(label))return 'automation';
    if(label==='当前回复一键发附件'||label==='发送指定附件简历')return 'resume';
    if(label==='发送此回复')return 'message';
    if(label==='检查并启用账号招呼')return 'settings';
    return '';
  };
  managed.hooks.runAutomation=async mode=>{
    if(!managed.consumeAutomationPermit(mode))throw Error('本次一键启动请求无效，请重新点击。');
    if(mode==='validate'){gate();await saveProfileForm(false,true);return;}
    if(mode==='pause'){await hold('用户暂停一键任务，完整进度已保留。','manual');return;}
    const labels={start:'一键自动投递（从搜索开始）',filtered:'一键投递已筛选岗位',watch:'开启回复巡检与自动发简历'};
    await runPrimaryAction(labels[mode],async isCurrent=>{
      if(mode==='filtered'){
        if(!read().jobs.some(job=>canQueue(job,read())&&!rejectedCandidate(job,read().profile)))throw Error('没有符合条件且达到最低分的可投递岗位。');
        return applyReady(isCurrent);
      }
      if(mode==='watch')return begin('watch',[],true);
      await saveProfileForm();if(!isCurrent())return;
      if(mode==='start')await begin('search',E.queries(read().profile),true);
      else throw Error('不支持的一键启动模式');
    });
    managed.hooks.publishPreview('progress');
  };
}
