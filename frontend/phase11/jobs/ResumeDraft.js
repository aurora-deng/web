// The model selects escaped LaTeX items. The document is assembled locally
// from the matching original facts, so model output stays outside the compiler.
const limit = (value, size) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, size);

export function evidenceLines(raw) {
  const seen = new Set();
  return String(raw ?? '').slice(0, 12000).split(/\r?\n/).map(line => limit(line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, ''), 280))
    .filter(line => { const key = line.toLocaleLowerCase(); if (!line || seen.has(key)) return false; seen.add(key); return true; })
    .slice(0, 30);
}

export function redactForModel(raw) {
  return String(raw ?? '').replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机号已移除]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[邮箱已移除]');
}

export function escapeLatex(raw) {
  const escapes = {'\\':'\\textbackslash{}', '{':'\\{', '}':'\\}', '#':'\\#', '$':'\\$',
    '%':'\\%', '&':'\\&', '_':'\\_', '~':'\\textasciitilde{}', '^':'\\textasciicircum{}'};
  return [...String(raw)].map(char => escapes[char] ?? char).join('');
}

function tokens(raw) {
  const text = limit(raw, 8000).toLocaleLowerCase();
  const latin = text.match(/(?:c\+\+|[a-z][a-z0-9+.#-]{1,24})/g) || [];
  const chinese = (text.match(/[\u4e00-\u9fff]{2,}/g) || []).flatMap(word =>
    [...word].slice(0, -1).map((_, index) => word.slice(index, index + 2)));
  return [...new Set([...latin, ...chinese].filter(word => word.length >= 2))].slice(0, 300);
}

export function rankEvidence(lines, jd) {
  const terms = tokens(jd);
  return lines.map((line, index) => ({index, score:terms.reduce((n, term) => n +
    (line.toLocaleLowerCase().includes(term) ? (term.length > 3 ? 2 : 1) : 0), 0)}))
    .sort((a, b) => b.score - a.score || a.index - b.index).map(item => item.index);
}

export function modelLatexItems(facts) {
  return facts.map((fact, index) => `\\item ${escapeLatex(redactForModel(fact))} % fact:${index + 1}`);
}

export function parseModelLatex(raw, items) {
  const text = String(raw ?? '').trim();
  const block = text.match(/^```(?:latex|tex)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```$/i);
  const [layoutLine, ...lines] = (block ? block[1] : text).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const layout = layoutLine?.match(/^\\ResumeLayout\{(standard|compact)\}\{(education-first|experience-first)\}$/);
  const allowed = new Map(items.map((item, index) => [item, index]));
  const order = lines.map(line => allowed.get(line));
  if (!layout || !order.length || order.length > 6 || order.includes(undefined) || new Set(order).size !== order.length) {
    throw new Error('模型返回的 LaTeX 与原始经历不一致、存在重复或格式无效');
  }
  return {order, layout:{compact:layout[1] === 'compact', experienceFirst:layout[2] === 'experience-first'}};
}

function readLocalLayout(raw) {
  const layout = {compact:false, experienceFirst:false};
  for (const instruction of limit(raw, 200).split(/[，、,；;。]/).map(value => value.trim()).filter(Boolean)) {
    if (/^(紧凑|排版紧凑|版面紧凑|使用紧凑排版)$/.test(instruction)) layout.compact = true;
    else if (/^(标准|标准排版|使用标准排版)$/.test(instruction)) layout.compact = false;
    else if (/^(项目优先|经历优先|把项目放前面|经历放在教育前面)$/.test(instruction)) layout.experienceFirst = true;
    else if (/^(教育优先|把教育放前面)$/.test(instruction)) layout.experienceFirst = false;
    else throw new Error('排版说明支持「紧凑」「标准排版」「项目优先」「教育优先」，可用逗号组合');
  }
  return layout;
}

export function makeResumeDraft(fields, modelOrder = null, modelLayout = null) {
  const name = limit(fields.name, 60), contact = limit(fields.contact, 160);
  const education = limit(fields.education, 220), target = limit(fields.target, 120);
  const summary = limit(fields.summary, 700), jd = limit(fields.jd, 8000);
  const evidence = evidenceLines(fields.evidence);
  if (!name || !evidence.length) throw new Error('请至少填写姓名和一条真实、可核对的经历事实');
  const order = modelOrder ?? rankEvidence(evidence, jd).slice(0, 6);
  if (!Array.isArray(order) || order.length < 1 || order.length > 6 ||
      order.some(index => !Number.isInteger(index) || index < 0 || index >= evidence.length) ||
      new Set(order).size !== order.length) throw new Error('经历序号无效，请重新生成');
  const layout = modelLayout ?? readLocalLayout(fields.layout);
  return {name, contact, education, target, summary, facts:order.map(index => evidence[index]), layout,
    selectedIndices:order, sourceCount:evidence.length};
}

export function renderLatex(draft) {
  const e = value => escapeLatex(value);
  const block = (title, content) => content ? `\\section*{${title}}\n${e(content)}\\par\n` : '';
  const experience = `\\section*{可核对的经历与项目事实}\n\\begin{itemize}\n${draft.facts.map(fact => `\\item ${e(fact)}`).join('\n')}\n\\end{itemize}\n`;
  const education = block('教育背景', draft.education);
  const summary = block('个人概述', draft.summary);
  const layout = draft.layout || {};
  return `\\documentclass[UTF8,a4paper,${layout.compact ? '10pt' : '11pt'}]{ctexart}
\\usepackage[margin=${layout.compact ? '1.65cm' : '2cm'}]{geometry}
\\usepackage{enumitem}
\\setlist[itemize]{leftmargin=1.5em,itemsep=${layout.compact ? '0.2em' : '0.4em'}}
\\pagestyle{empty}
\\begin{document}
\\begin{center}
{\\LARGE\\bfseries ${e(draft.name)}}\\par
${e(draft.contact)}\\par
\\end{center}
${block('求职方向', draft.target)}${layout.experienceFirst ? summary + experience + education : education + summary + experience}\\end{document}
`;
}
