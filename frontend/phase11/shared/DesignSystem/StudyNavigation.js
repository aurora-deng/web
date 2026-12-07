export const studyGroups = [
  ['今天与规划', [['overview','今日总览','home'],['schools','目标院校','study'],['timeline','时间周期表','grid'],['planning','学习计划','calendar'],['exams','考试日历','calendar']]],
  ['资料与知识', [['resources','学习资料','book'],['papers','真题试卷','file'],['mindmaps','思维导图','grid'],['capture','收集箱','download'],['knowledge','知识点','bookmark'],['boards','关联白板','grid'],['search','全文检索','search']]],
  ['练习与复习', [['mistakes','错题集','file'],['studyReview','复习卡','cards'],['practice','组卷与练习','cards'],['exam-sessions','选填题模拟','clock']]],
  ['分析与辅导', [['scores','成绩追踪','grid'],['review','每日复盘','file'],['weekly','学习周报','grid'],['subjectTools','科目工具','tools'],['assistant','小研助手','sparkles'],['assistant-workspace','资料辅导与草稿','file']]],
  ['陪伴与数据', [['mood','心情墙','heart'],['notifications','提醒通知','bell'],['connection','设备与数据','settings']]],
];
export const studyViews = studyGroups.flatMap(([,items]) => items.map(([id,title]) => [id,title]));
