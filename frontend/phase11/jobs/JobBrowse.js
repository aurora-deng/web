export function salaryRange(value) {
  const clean = String(value || '').trim().replace(/[－–—]/g, '-').replaceAll('／', '/');
  const match = /^(\d+(?:\.\d+)?)\s*(?:[-~至]\s*(\d+(?:\.\d+)?))?\s*(k|千?元\s*\/\s*(?:天|日|月|小时|时))(?:\s*[·×x]\s*\d+薪)?$/iu.exec(clean);
  if (!match) return null;
  const [,, upper, suffix] = match;
  const unit = /[天日]$/.test(suffix) ? 'day' : /时$/.test(suffix) ? 'hour' : 'month';
  const multiplier = /^(?:k|千)/i.test(suffix) ? 1000 : 1;
  const low = Number(match[1]) * multiplier, high = Number(upper || match[1]) * multiplier;
  return Number.isFinite(low) && Number.isFinite(high) && low > 0 && high >= low ? { unit, low, high } : null;
}

export function matchingJobs(jobs, options) {
  const { term = '', submission, reply, city, experience, industry, salaryUnit, order } = options;
  const ranges = new Map();
  const matchesSalary = job => {
    if (!salaryUnit) return true;
    const range = salaryRange(job.salary);
    if (range?.unit !== salaryUnit) return false;
    ranges.set(job, range);
    return true;
  };
  const filtered = jobs.filter(job =>
    [job.company, job.title, job.city].some(value => value.toLocaleLowerCase().includes(term)) &&
    (!city || job.city === city) &&
    (!experience || job.experience === experience) &&
    (!industry || job.industry === industry) &&
    matchesSalary(job) &&
    (!submission || job.activity?.submission === submission) &&
    (!reply || (reply === 'manual_review' ? job.activity?.needsReview :
      reply === 'automatic' ? job.activity?.automaticCount > 0 && !job.activity?.replyCount :
      job.activity?.replyKind === reply)));
  if (order === 'recent')
    return filtered.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  if (order === 'salary' && salaryUnit)
    return filtered.sort((a, b) => ranges.get(b).low - ranges.get(a).low);
  if (order === 'match')
    return filtered.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return filtered;
}
