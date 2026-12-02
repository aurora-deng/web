// Explainable, local-only JD signals. A keyword in a résumé is never proof of skill.
const SIGNALS = [
  ['C++', /c\s*\+\s*\+|\bcpp\b/i, '实现一个可测试的小项目，解释内存、并发和构建取舍。'],
  ['Linux', /\blinux\b|\bunix\b/i, '练习进程、文件、网络和日志定位，并保留可复现记录。'],
  ['Python', /\bpython\b/i, '用脚本完成一个可复现的小任务，补充测试与依赖说明。'],
  ['Java', /\bjava\b/i, '完成一个有接口和测试的小服务，记录设计取舍。'],
  ['Go', /\bgolang\b|\bgo\b/i, '练习并发和错误处理，做一个带测试的服务。'],
  ['SQL', /\bsql\b|mysql|postgres/i, '练习数据建模、查询计划和事务边界。'],
  ['Redis', /\bredis\b/i, '梳理缓存一致性、过期策略与故障回退。'],
  ['Docker', /\bdocker\b|容器化/i, '把小项目容器化，验证构建与启动步骤可复现。'],
  ['Kubernetes', /kubernetes|\bk8s\b/i, '先掌握部署、服务发现和健康检查的最小示例。'],
  ['ROS 2', /\bros\s*2\b|\bros2\b/i, '实现一个话题或服务示例，并记录消息时序。'],
  ['PyTorch', /pytorch|\btorch\b/i, '做一次可复现训练，记录数据划分、指标与种子。'],
  ['ONNX', /\bonnx\b/i, '导出一个简单模型并核对输入输出与推理结果。'],
  ['算法', /算法|algorithm/i, '按岗位题型练习并复盘复杂度、边界和错误样例。'],
  ['计算机网络', /计算机网络|网络编程|tcp\/ip/i, '复盘 TCP、HTTP 和常见网络故障的定位过程。'],
  ['并发', /并发|多线程|concurrency/i, '用测试展示同步、竞态与异常退出的处理。'],
  ['分布式系统', /分布式|distributed system/i, '梳理重试、幂等、超时与一致性的具体案例。'],
  ['测试', /单元测试|自动化测试|\btest\b/i, '为一个真实模块补齐边界测试和可重复运行说明。'],
];

const CLAUSES = /[，,。；;\n\r]+/;
const NEGATIVE = /(?:不要求|不需要|无需|无须|不必|不用|不强制)(?:[^，,。；;\n\r]{0,6})$/;
const NEGATIVE_AFTER = /^.{0,5}(?:不要求|不需要|无需|无须|不必|不用|不强制)/;
const OPTIONAL = /(?:加分|优先|更佳|有则更好|非必须)/;
const REQUIRED = /(?:必须|要求|熟练|精通|掌握|具备|熟悉)/;

function signalState(jd, pattern) {
  const observations = [];
  for (const clause of jd.split(CLAUSES)) {
    const hit = pattern.exec(clause);
    if (!hit) continue;
    const before = clause.slice(Math.max(0, hit.index - 18), hit.index);
    const after = clause.slice(hit.index + hit[0].length, hit.index + hit[0].length + 14);
    if (NEGATIVE.test(before) || NEGATIVE_AFTER.test(after)) observations.push('negated');
    else if (OPTIONAL.test(before) || OPTIONAL.test(after)) observations.push('optional');
    else if (REQUIRED.test(before) || /^.{0,5}(?:必须|要求)/.test(after)) observations.push('required');
    else observations.push('mentioned');
  }
  if (!observations.length) return null;
  if (new Set(observations).size > 1 && observations.includes('negated')) return 'unclear';
  if (observations.includes('required')) return 'required';
  if (observations.includes('optional')) return 'optional';
  if (observations.includes('mentioned')) return 'mentioned';
  return observations[0];
}

export function buildJobLearningPlan(jdInput, experienceInput = '') {
  const jd = String(jdInput ?? '').slice(0, 8000), experience = String(experienceInput ?? '').slice(0, 4000);
  if (!jd.trim()) return {signals:[], priority:[], note:'岗位没有可分析的 JD，请先核对原岗位。'};
  const signals = SIGNALS.flatMap(([name, pattern, exercise]) => {
    const state = signalState(jd, pattern);
    return state ? [{name, state, mentionedInExperience:pattern.test(experience), exercise}] : [];
  });
  const priority = signals.filter(row => ['required','mentioned'].includes(row.state) && !row.mentionedInExperience)
    .sort((a,b) => (a.state === 'required' ? 0 : 1) - (b.state === 'required' ? 0 : 1))
    .slice(0, 5);
  return {signals, priority, note:'仅按词表生成学习线索；经历文本提到技能不等于已掌握，JD 未提到也不等于不重要。'};
}
