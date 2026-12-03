const exclusion = [
  '[aria-hidden=true]', '[data-read-skip]', '[hidden]', 'nav', 'header', 'footer', 'aside',
  'button', 'input', 'textarea', 'select', 'time', 'script', 'style', 'img', 'svg', 'iframe',
  '.author-card', '.author-card-entry', '.recommend', '.toolbar', '.actions', '.comments', '.comment',
  '[class^="comment-"]', '[class*=" comment-"]',
].join(',');

export function extractReadableBlocks(scope, { includeCode = false } = {}) {
  if (!scope?.matches('[data-read-scope="body"]') || scope.closest(exclusion)) return [];
  const visible = node => {
    const css = node.ownerDocument.defaultView?.getComputedStyle(node);
    return css?.display !== 'none' && css?.visibility !== 'hidden' && css?.visibility !== 'collapse';
  };
  if (!visible(scope) || !scope.getClientRects().length) return [];
  function textOf(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1 || node.matches(exclusion) || !visible(node)) return '';
    if (node.matches('br')) return '\n';
    if (node.matches('pre') && !includeCode) {
      const lines = node.textContent.trim().split('\n').length;
      return `代码块 ${lines} 行，已跳过。`;
    }
    const text = [...node.childNodes].map(textOf).join('');
    return node.matches('blockquote') && text.trim() ? '引用：' + text : text;
  }
  return [...scope.querySelectorAll('[data-read-block]')]
    .filter(node => node.closest('[data-read-scope]') === scope &&
      !node.closest(exclusion) && !node.parentElement.closest('[data-read-block]'))
    .map(node => {
      for (let ancestor = node; ancestor && ancestor !== scope; ancestor = ancestor.parentElement) {
        if (!visible(ancestor)) return null;
      }
      const text = textOf(node).replace(/[ \t]+/g, ' ').trim();
      return text ? { element:node, text } : null;
    }).filter(Boolean);
}

export function readingSentences(source, maximum = 60) {
  if (!Number.isInteger(maximum) || maximum < 1) throw new RangeError('句子长度需要为正整数。');
  const clean = String(source ?? '').replace(/\r\n?/g, '\n').trim();
  const sentences = clean.match(/[^。！？；…!?\n]+[。！？；…!?]*|[。！？；…!?]+/gu) || [];
  const result = [];
  for (const sentence of sentences) {
    let characters = [...sentence.trim()];
    while (characters.length > maximum) {
      const window = characters.slice(0, maximum);
      const boundary = window.findLastIndex(character => /[,，、：: ]/.test(character));
      const cut = boundary >= Math.floor(maximum / 2) ? boundary + 1 : maximum;
      result.push(characters.splice(0, cut).join('').trim());
    }
    if (characters.length) result.push(characters.join('').trim());
  }
  return result.filter(Boolean);
}
