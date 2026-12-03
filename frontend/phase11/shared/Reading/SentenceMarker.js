import { extractReadableBlocks, readingSentences } from './ReadableContent.js?v=8d89f246b703d393';

const highlightName = 'nebula-reading-sentence';

export function readingFrames(scope) {
  return extractReadableBlocks(scope).flatMap(({ element, text }) => {
    const lines = readingSentences(text);
    const source = element.firstChild;
    if (element.childNodes.length !== 1 || source?.nodeType !== 3)
      return lines.map(line => ({ element, text:line }));

    // Keep offsets in UTF-16, the units expected by DOM Range.
    const normal = [];
    const starts = [];
    const ends = [];
    for (const match of source.data.matchAll(/[ \t]+|[^ \t]/g)) {
      normal.push(/^[ \t]/.test(match[0]) ? ' ' : match[0]);
      starts.push(match.index);
      ends.push(match.index + match[0].length);
    }
    const normalized = normal.join('');
    let after = 0;
    return lines.map(line => {
      const start = normalized.indexOf(line, after);
      if (start < 0) return { element, text: line };
      after = start + line.length;
      return { element, text: line, source, start: starts[start], end: ends[after - 1] };
    });
  });
}

export function createSentenceMarker() {
  let marker;
  let element;
  function clear() {
    const registry = globalThis.CSS?.highlights;
    if (marker && registry?.get(highlightName) === marker) registry.delete(highlightName);
    element?.removeAttribute('data-listening');
    marker = undefined;
    element = undefined;
  }
  function show(frame, { scroll = false } = {}) {
    clear();
    if (!frame?.element.isConnected) return;
    const registry = globalThis.CSS?.highlights;
    element = frame.element;
    if (registry && typeof globalThis.Highlight === 'function' && frame.source) {
      const range = element.ownerDocument.createRange();
      range.setStart(frame.source, frame.start);
      range.setEnd(frame.source, frame.end);
      marker = new Highlight(range);
      registry.set(highlightName, marker);
    } else element.setAttribute('data-listening', '');
    if (scroll) element.scrollIntoView({ block:'nearest' });
  }
  return { clear, show };
}
