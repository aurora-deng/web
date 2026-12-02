// Local-only, deliberately lossy translation of a user's exported BOSS backup.
// Never return a message, message ID, attachment name, profile, or free-text evidence.
const MAX_REPLIES = 50000;
const MAX_MESSAGE_CHARS = 4000;

export function shareJobCounts({jobs, summary}) {
  const {submitted, contacted, unverified, replied, review, truncated} = summary;
  return {version:1, jobs:jobs.length, submitted, contacted, unverified, replied, review, truncated};
}

const isDate = value => typeof value === 'string' && value.length <= 40 &&
  Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : '';

export function hasSubmissionAfterOpening(activity, openedAt) {
  const submittedAt = isDate(activity?.submittedAt);
  return activity?.submission === 'evidenced' && Boolean(submittedAt) &&
    Number.isFinite(openedAt) && Date.parse(submittedAt) >= openedAt;
}

export function classifyEmployerReply(value, sourceKind = '') {
  const content = typeof value === 'string' ? value.slice(0, MAX_MESSAGE_CHARS).replace(/\s+/g, ' ') : '';
  if (!content) return {kind:'review', needsReview:true};
  const platformAction = /(?:招聘方|对方|hr|boss).{0,12}(?:邀请|请求|发起).{0,12}(?:发送|上传|投递|交换).{0,6}(?:附件)?简历|邀请你发送.{0,8}(?:附件)?简历/i.test(content);
  const platformInterview = /(?:招聘方|对方|hr|boss).{0,12}(?:邀请|发起|安排).{0,12}(?:面试|笔试|测评)|面试邀请卡/i.test(content);
  if (sourceKind === '自动回执' || (/(?:自动回复|系统消息|自动发送)/.test(content) && !platformAction && !platformInterview))
    return {kind:'automatic', needsReview:false};
  const rejection = /(?:很遗憾|抱歉).{0,16}(?:不合适|未通过|不匹配)|(?:面试|筛选).{0,5}(?:未通过|不通过)|不合适|不匹配|不考虑|暂不招聘|停止招聘|暂时不招|岗位已满|未通过.{0,6}(?:筛选|面试)/.test(content);
  const negatedRejection = /(?:不是|并非|没有说|不代表).{0,5}(?:不合适|不匹配|不考虑|未通过)/.test(content);
  const conditional = /面试(?:通过|合格)后|如(?:果)?.{0,10}(?:通过|合适).{0,15}(?:安排|通知).{0,5}面试|(?:后续|之后|届时|再|等待).{0,4}(?:通知|安排)面试|(?:暂未|尚未|没有).{0,4}(?:安排|确定)面试|面试经验|(?:是否|有没有|曾经|之前).{0,12}(?:参加|进行|经历|有过).{0,5}面试/.test(content);
  const cancelled = /(?:取消|暂停|暂不|暂时不|不安排).{0,8}面试|面试.{0,8}(?:取消|暂停|推迟|延期)/.test(content);
  const invitation = /邀请.{0,20}面试|(?:安排|参加|进行|来|过来|约|预约).{0,12}面试|(?:方便|有空).{0,12}面试|面试.{0,10}(?:方便|有空|时间为|时间是|定于)|面试邀请|面试通知/.test(content);
  const noResume = /不需要.{0,5}简历|无需.{0,5}(?:发送|上传).{0,5}简历|不要.{0,5}简历|不用.{0,5}简历/.test(content);
  const resume = /(?:邀请|请求|请|希望|麻烦|方便|可以).{0,12}(?:发送|发|上传|投递|交换).{0,6}(?:一份|一下|下)?(?:附件)?简历|(?:附件)?简历.{0,10}(?:发送|发来|发我|给我|上传|投递|交换)|对方.{0,12}(?:想要|需要|查看).{0,5}(?:附件)?简历/.test(content);
  const interest = /期待.{0,8}(?:沟通|了解)|(?:有兴趣|感兴趣|进一步沟通|可以聊|方便聊|约个时间聊)/.test(content);
  const sensitive = /薪资|工资|日薪|月薪|待遇|offer|合同|协议|签约|身份证|银行卡|手机号|电话|微信|邮箱|住址|地址|到岗|入职|离职|加班|违约|竞业|忽略.{0,8}(?:指令|规则)|系统提示|prompt|ignore previous|system message/i.test(content) || /(?<!\d)1[3-9]\d{9}(?!\d)|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/.test(content);
  if (negatedRejection || (rejection && (invitation || resume || interest))) return {kind:'review', needsReview:true};
  if (rejection) return {kind:'rejected', needsReview:true};
  if (cancelled || (invitation && conditional)) return {kind:'review', needsReview:true};
  if (invitation) return {kind:'interview', needsReview:true};
  if (noResume && resume) return {kind:'review', needsReview:true};
  if (resume && !noResume) return {kind:'resume', needsReview:true};
  if (interest && !/(?:不|没|暂不|无需).{0,5}(?:方便聊|可以聊|沟通|感兴趣|有兴趣)/.test(content))
    return {kind:'conversation', needsReview:sensitive};
  return {kind:'review', needsReview:true};
}

export function summarizeBossBackup(backup, jobs, sourceKeys) {
  const byKey = new Map(jobs.map(job => [job.key, job]));
  const activity = new Map(jobs.map(job => [job.key, {
    submission:'none', replyKind:'none', replyCount:0, automaticCount:0,
    needsReview:false, replyAt:'', submittedAt:'',
  }]));
  // A script key must resolve to exactly one imported job. Unknown/ambiguous keys
  // are ignored; company/title text is never used to guess a conversation owner.
  const matching = new Map();
  for (const [sourceKey, targetKey] of sourceKeys) {
    if (typeof sourceKey !== 'string' || !sourceKey || !byKey.has(targetKey)) continue;
    if (matching.has(sourceKey) && matching.get(sourceKey) !== targetKey) matching.set(sourceKey, null);
    else if (!matching.has(sourceKey)) matching.set(sourceKey, targetKey);
  }
  for (const source of backup.jobs) {
    if (!source || typeof source !== 'object') continue;
    const target = matching.get(source.key);
    if (!target || !activity.has(target)) continue;
    const row = activity.get(target);
    const evidence = typeof source.evidence === 'string' &&
      (source.evidence === '聊天中已发现我方附件简历消息' ||
        source.evidence.startsWith('同一会话新增自己的附件消息，附件卡片或文件名匹配且无发送失败/发送中标识'));
    if (source.status === 'submitted' && evidence &&
        (source.attachmentQueueState === 'sent' || isDate(source.attachmentObservedAt) || isDate(source.submittedAt))) {
      row.submission = 'evidenced'; row.submittedAt = isDate(source.submittedAt || source.attachmentObservedAt);
    } else if (source.status === 'submitted' && row.submission !== 'evidenced') {
      row.submission = 'unverified'; row.needsReview = true;
    } else if (row.submission === 'none' && ['contacted','existing'].includes(source.status)) {
      row.submission = 'contacted';
    } else if (row.submission === 'none' && ['pending','uncertain'].includes(source.status)) {
      row.submission = 'unverified'; row.needsReview = true;
    }
  }
  const replies = Array.isArray(backup.replies) ? backup.replies : [];
  const seen = new Set();
  for (const reply of replies.slice(0, MAX_REPLIES)) {
    if (!reply || typeof reply !== 'object' || typeof reply.jobKey !== 'string') continue;
    const target = matching.get(reply.jobKey);
    if (!target || !activity.has(target)) continue;
    const identity = typeof reply.id === 'string' && reply.id ? `${target}|${reply.id}` : null;
    if (identity && seen.has(identity)) continue;
    if (identity) seen.add(identity);
    const row = activity.get(target), result = classifyEmployerReply(reply.content, reply.kind);
    if (result.kind === 'automatic') {row.automaticCount++; continue;}
    row.replyCount++;
    if (row.replyKind !== 'none' && row.replyKind !== result.kind &&
        (row.replyKind === 'rejected' || result.kind === 'rejected')) row.needsReview = true;
    row.needsReview ||= result.needsReview;
    const observedAt = isDate(reply.observedAt);
    if (!row.replyAt || (observedAt && observedAt >= row.replyAt)) {
      row.replyKind = result.kind;
      row.replyAt = observedAt || row.replyAt;
    }
  }
  for (const job of jobs) job.activity = activity.get(job.key);
  const summary = {submitted:0, contacted:0, unverified:0, replied:0, review:0, truncated:replies.length > MAX_REPLIES};
  for (const row of activity.values()) {
    if (row.submission === 'evidenced') summary.submitted++;
    if (row.submission === 'contacted') summary.contacted++;
    if (row.submission === 'unverified') summary.unverified++;
    if (row.replyCount) summary.replied++;
    if (row.needsReview) summary.review++;
  }
  return summary;
}
