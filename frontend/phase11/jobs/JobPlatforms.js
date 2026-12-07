// Platform adapters own URL validation and backup translation. The workbench
// never assumes that another site uses BOSS selectors, IDs or status names.
import {summarizeBossBackup} from './JobResponseSummary.js?v=19378cc96c58ecd8';
const MAX_JOBS = 20000;
const text = (value, limit = 2000) => String(value ?? '').trim().slice(0, limit)
  .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机号已移除]')
  .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[邮箱已移除]');
const states = new Set(['ready', 'ready_review', 'review', 'excluded', 'contacted',
  'submitted', 'existing', 'pending', 'uncertain', 'jd_timeout', 'rejected', 'filtered', 'archived']);

export function createPlatformRegistry(adapters = []) {
  const entries = new Map();
  const registry = {
    register(adapter) {
      if (!adapter || !/^[a-z][a-z0-9-]*$/.test(adapter.id || '') ||
          typeof adapter.parseJobUrl !== 'function' || typeof adapter.importBackup !== 'function' ||
          entries.has(adapter.id)) throw new TypeError('无效或重复的求职平台适配器');
      entries.set(adapter.id, Object.freeze(adapter));
      return registry;
    },
    get(id) { return entries.get(id); },
    list() { return [...entries.values()]; },
    fromUrl(url) { return [...entries.values()].find(adapter => adapter.parseJobUrl(url)); },
  };
  for (const adapter of adapters) registry.register(adapter);
  return registry;
}

export const bossAdapter = Object.freeze({
  id: 'boss', label: 'BOSS 直聘', phase: 'available',
  capabilities: Object.freeze(['岗位采集', 'JD 评分', '分组队列', '人工确认沟通', '附件证据', '回复巡检']),
  parseJobUrl(raw) {
    try {
      const url = new URL(raw);
      const id = /^\/job_detail\/([A-Za-z0-9_~-]+)\.html$/.exec(url.pathname)?.[1];
      return url.protocol === 'https:' && url.hostname === 'www.zhipin.com' && !url.port &&
        !url.username && !url.password && id ? id : null;
    } catch { return null; }
  },
  importBackup(data) {
    if (!data || data.version !== 1 || !Array.isArray(data.jobs)) throw new Error('请选择脚本导出的 v1 完整备份 JSON');
    if (data.jobs.length > MAX_JOBS) throw new Error('岗位记录超过 20000 条，请分批处理');
    const jobs = [], seen = new Set(), sourceKeys = [];
    for (const source of data.jobs) {
      if (!source || typeof source !== 'object') continue;
      const url = text(source.url, 2048), id = this.parseJobUrl(url);
      const company = text(source.company, 120), title = text(source.title, 120);
      if (!company || !title) continue;
      const key = id ? `boss:${id}` : `boss:${company}|${title}|${text(source.city, 80)}`;
      if (typeof source.key === 'string' && source.key.length <= 512) sourceKeys.push([source.key, key]);
      if (seen.has(key)) continue;
      seen.add(key);
      const score = Number(source.assessment?.score);
      const tags = text(source.tags, 240).split(/[；;、|\n]+/u).map(part => part.trim()).filter(Boolean).slice(0, 4);
      jobs.push({platform: this.id, key, company, title, city: text(source.city, 80),
        salary: text(source.salary, 48),
        education: text(source.education, 48),
        experience: text(source.experience, 48) || tags.find(tag => /^(?:应届生|经验不限|应届\/在校|\d+(?:[-–至]\d+)?年(?:经验)?|\d+年以内)$/.test(tag)) || '',
        industry: text(source.industry, 64),
        tags,
        url: id ? `https://www.zhipin.com/job_detail/${id}.html` : '', description: text(source.description, 12000),
        status: states.has(source.status) ? source.status : 'uncertain',
        score: Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : null,
        updatedAt: text(source.updatedAt || source.contactedAt || source.collectedAt, 40)});
    }
    const queues = {};
    for (const [key, value] of Object.entries(data.workQueues || {})) {
      if (/^[a-z][a-z0-9]*$/i.test(key) && Array.isArray(value)) queues[key] = value.length;
    }
    // Reply content is inspected locally and immediately reduced to bounded flags/counts.
    // Never retain profile, raw replies, source keys, API secrets or the full backup.
    const summary = summarizeBossBackup(data, jobs, sourceKeys);
    return {platform: this.id, jobs, queues, summary};
  },
});

export const jobPlatforms = createPlatformRegistry([bossAdapter]);
