import { makeStoredZip } from './OverleafPackage.js?v=edf5e0c46f95b509';

const MAX_PAGES = 10;
const MAX_PNG_BYTES = 12 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;

function png(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (!blob || blob.size > MAX_PNG_BYTES) reject(Error('PNG 超出单页导出限制。'));
    else resolve(blob);
  }, 'image/png'));
}

export async function renderResumePages(file, {signal, onProgress}) {
  const pdf = await import('../vendor/pdfjs-6.5.438/pdf.min.js?v=edf5e0c46f95b509');
  pdf.GlobalWorkerOptions.workerSrc = '/phase11/vendor/pdfjs-6.5.438/pdf.worker.min.js?v=edf5e0c46f95b509';
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const root = '/phase11/vendor/pdfjs-6.5.438/';
  const task = pdf.getDocument({data, cMapUrl:root+'cmaps/', cMapPacked:true,
    standardFontDataUrl:root+'standard_fonts/', wasmUrl:root+'wasm/', iccUrl:root+'iccs/',
    enableXfa:false, isEvalSupported:false, stopAtErrors:true, maxImageSize:24000000});
  let painting, closing;
  function destroy() {
    painting?.cancel();
    closing ??= task.destroy().catch(() => {});
    return closing;
  }
  signal.addEventListener('abort', destroy, {once:true});
  const pages = [];
  try {
    const document = await task.promise;
    if (document.numPages < 1 || document.numPages > MAX_PAGES) throw Error('请选择 1 至 10 页的简历 PDF。');
    let total = 0;
    for (let number = 1; number <= document.numPages; ++number) {
      signal.throwIfAborted();
      onProgress(number, document.numPages);
      const page = await document.getPage(number);
      signal.throwIfAborted();
      const original = page.getViewport({scale:1});
      const scale = Math.min(3, 1800 / Math.max(original.width, original.height));
      if (!Number.isFinite(scale) || scale <= 0) throw Error('无法识别 PDF 页尺寸。');
      const viewport = page.getViewport({scale});
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      try {
        painting = page.render({canvas, canvasContext:canvas.getContext('2d'), viewport,
          annotationMode:pdf.AnnotationMode.DISABLE});
        await painting.promise;
        painting = null;
        signal.throwIfAborted();
        const blob = await png(canvas);
        total += blob.size;
        if (total > MAX_TOTAL_BYTES) throw Error('逐页 PNG 总大小超限。');
        pages.push(blob);
      } finally { canvas.width = canvas.height = 0; page.cleanup(); }
    }
    signal.throwIfAborted();
    return pages;
  } finally {
    signal.removeEventListener('abort', destroy);
    await destroy();
  }
}

export async function compiledResumeZip(file, pages) {
  const entries = [{name:'resume.pdf', data:new Uint8Array(await file.arrayBuffer())}];
  for (const [index, page] of pages.entries()) {
    entries.push({name:`resume-${String(index + 1).padStart(2, '0')}.png`, data:new Uint8Array(await page.arrayBuffer())});
  }
  return makeStoredZip(entries);
}
