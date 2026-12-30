/* Real Edge and bundled PDF.js with a two-page synthetic source. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {launch, until} = require('../../project/edge_loopback.cjs');

function fixturePdf() {
  const stream = label => {
    const data = `BT /F1 28 Tf 40 170 Td (${label}) Tj ET`;
    return `<< /Length ${data.length} >>\nstream\n${data}\nendstream`;
  };
  const page = contents => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 240] /Resources << /Font << /F1 5 0 R >> >> /Contents ${contents} 0 R >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    page(6), page(7), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', stream('Fixture page one'), stream('Fixture page two'),
  ];
  let data = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f \n'];
  objects.forEach((value, index) => {
    offsets.push(String(data.length).padStart(10,'0') + ' 00000 n \n');
    data += `${index + 1} 0 obj\n${value}\nendobj\n`;
  });
  const xref = data.length;
  return Buffer.from(`${data}xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

function zipEntries(blob) {
  const entries = new Map();
  let position = 0;
  while (blob.readUInt32LE(position) === 0x04034b50) {
    const length = blob.readUInt32LE(position + 18);
    const namesize = blob.readUInt16LE(position + 26), start = position + 30;
    const name = blob.subarray(start, start + namesize).toString();
    const content = start + namesize + blob.readUInt16LE(position + 28);
    entries.set(name, blob.subarray(content, content + length));
    position = content + length;
  }
  assert.equal(blob.readUInt32LE(position), 0x02014b50);
  return entries;
}

async function main() {
  const project = path.resolve(__dirname, '../../..');
  const root = path.join(project, 'frontend');
  const output = path.join(project, 'build-model-output-check');
  await fs.mkdir(output,{recursive:true});
  const run = await fs.mkdtemp(path.join(output, 'edge-resume-pdf-'));
  const fixture = path.join(run, 'fixture.pdf'), download = path.join(run, 'downloads');
  const externalFixture = process.argv[2];
  const pdf = externalFixture ? await fs.readFile(externalFixture) : fixturePdf();
  await fs.writeFile(fixture,pdf);
  await fs.mkdir(download);
  const writes = [], requested = new Set();
  const types = {'.html':'text/html;charset=utf-8','.js':'text/javascript;charset=utf-8','.css':'text/css;charset=utf-8',
    '.json':'application/json','.png':'image/png','.wasm':'application/wasm','.ttf':'font/ttf'};
  const service = http.createServer(async (req,res) => {
    try {
      const {pathname} = new URL(req.url,'http://127.0.0.1');
      const json = (body,status=200) => res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(body));
      if (req.method !== 'GET' && req.method !== 'HEAD') { writes.push(pathname); return json({},400); }
      if (pathname === '/fixture.pdf') return res.writeHead(200,{'Content-Type':'application/pdf'}).end(pdf);
      if (pathname === '/api/me') return json({user:{id:123,displayName:'Fixture Account'},csrfToken:'fixture'});
      if (pathname === '/api/ai/private/models') { requested.add(pathname); return json([]); }
      if (!pathname.startsWith('/phase11/')) return json({},404);
      const asset = path.resolve(root,'.'+pathname+(pathname.endsWith('/')?'index.html':''));
      if (!asset.startsWith(path.join(root,'phase11')+path.sep)) return json({},404);
      const bytes = await fs.readFile(asset);
      requested.add(pathname);
      res.writeHead(200,{'Content-Type':types[path.extname(asset)] || 'application/octet-stream',
        'Content-Security-Policy':"object-src 'none'; base-uri 'self'; connect-src 'self' blob:"}).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => service.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await launch(path.join(run,'profile'),'http://127.0.0.1:'+service.address().port+'/phase11/jobs/',{privateMode:false});
    await browser.command('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:download});
    await until(() => requested.has('/api/ai/private/models'),'job workspace initialized');
    const {root:document} = await browser.command('DOM.getDocument');
    const {nodeId} = await browser.command('DOM.querySelector',{nodeId:document.nodeId,selector:'#resume-pdf-input'});
    await browser.command('DOM.setFileInputFiles',{nodeId,files:[fixture]});
    await until(() => browser.evaluate('!document.querySelector("#resume-pdf-result").hidden'),'offline PDF loaded');
    await browser.evaluate('document.querySelector("#resume-pdf-render").click()');
    await until(async () => {
      const state = await browser.evaluate(`({ready:!document.querySelector('#resume-pdf-bundle').disabled,
        status:document.querySelector('#resume-pdf-status').textContent, failed:!document.querySelector('#resume-pdf-render').disabled})`);
      if (!state.ready && state.failed) throw Error(state.status);
      return state.ready;
    },'offline PNG render');
    assert.equal(await browser.evaluate('document.querySelectorAll("#resume-pdf-pages figure").length'),2);
    await browser.evaluate('document.querySelector("#resume-pdf-bundle").click()');
    const archive = path.join(download,'nebula-resume-compiled.zip');
    await until(async () => (await fs.stat(archive).catch(() => null))?.size > 0,'complete PDF and PNG archive');
    const entries = zipEntries(await fs.readFile(archive));
    assert.deepEqual([...entries.keys()],['resume.pdf','resume-01.png','resume-02.png']);
    assert.deepEqual(entries.get('resume.pdf'),pdf);
    for (const [filename,content] of entries) if (filename.endsWith('.png')) {
      assert.equal(content.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
      const width=content.readUInt32BE(16), height=content.readUInt32BE(20);
      if (externalFixture) assert(width > 1 && height > 1 && Math.max(width,height) <= 1801);
      else { assert.equal(width,900); assert.equal(height,720); }
    }
    assert.notDeepEqual(entries.get('resume-01.png'), entries.get('resume-02.png'));
    assert(requested.has('/phase11/vendor/pdfjs-6.5.438/pdf.worker.min.js'));
    assert.deepEqual(writes,[]);
    await browser.evaluate('document.querySelector("#resume-pdf-clear").click()');
    assert.equal(await browser.evaluate('document.querySelectorAll("#resume-pdf-pages img").length'),0);
    await browser.evaluate(`(async () => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([await (await fetch('/fixture.pdf')).blob()], 'downloaded.pdf', {type:'application/pdf'}));
      document.querySelector('.resume-return').dispatchEvent(new DragEvent('drop', {
        dataTransfer:transfer, bubbles:true, cancelable:true
      }));
    })()`);
    await until(() => browser.evaluate(`!document.querySelector("#resume-pdf-result").hidden &&
      document.querySelector("#resume-pdf-status").textContent.includes("downloaded.pdf")`), 'downloaded PDF imported by drop');
    const report = path.join(run,'resume-browser.json');
    await fs.writeFile(report,JSON.stringify({passed:true,source:externalFixture?'Edge, real PDF.js, supplied synthetic PDF':'Edge, real PDF.js, synthetic local PDF',pages:2,
      originalPreserved:true,previewAndZip:true,dragAndDrop:true,serverWrites:writes.length},null,2));
    console.log(report);
  } catch (error) {
    const status = await browser?.evaluate('document.querySelector("#resume-pdf-status")?.textContent').catch(() => undefined);
    console.error(JSON.stringify({status, exceptions:browser?.exceptions}));
    throw error;
  } finally { await browser?.close(); service.closeAllConnections(); service.close(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
