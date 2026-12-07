import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {compareVersions,validateRelease,fetchRelease,verifiedPackage,MAX_PACKAGE_BYTES} from '../../../frontend/phase11/download/ClientRelease.js';
function manifest() {
  return {version:'1.4.0',channel:'stable',minSupportedVersion:'1.2.0',releasedAt:'2026-12-04T00:00:00Z',notes:['版本资源已更新'],
    installer:{url:'/downloads/nebula-companion-1.4.0-x64.msi',sizeBytes:4,sha256:'a'.repeat(64),
      signature:{subject:'Synthetic publisher',thumbprint:'b'.repeat(40),timestamped:true}}};
}
test('release versions sort numerically with a development build below stable',()=>{
  assert.ok(compareVersions('1.10.0','1.9.9')>0);
  assert.ok(compareVersions('0.1.0-dev','0.1.0')<0);
  assert.throws(()=>compareVersions('1.2.3more','1.2.3'));
});
test('only bounded packages in the same-site downloads directory are accepted',()=>{
  const item=manifest();assert.equal(validateRelease(item,'https://example.test').version,'1.4.0');
  for(const url of ['https://files.example.test/package.msi','/downloads/../package.msi','/downloads/package.msi?redirect=1'])
    assert.throws(()=>validateRelease({...item,installer:{...item.installer,url}},'https://example.test'));
  assert.throws(()=>validateRelease({...item,installer:{...item.installer,signature:null}},'https://example.test'));
  assert.throws(()=>validateRelease({...item,installer:{...item.installer,sizeBytes:MAX_PACKAGE_BYTES+1}},'https://example.test'));
});
test('unpublished and offline remain distinct; discovery uses the current origin only',async()=>{
  const result=await fetchRelease(async(url,options)=>{
    assert.equal(url,'/api/client/releases/latest?platform=windows&arch=x64');
    assert.equal(options.redirect,'error');assert.equal(options.credentials,'same-origin');
    return new Response(null,{status:404});
  },'https://example.test');
  assert.equal(result,null);
  await assert.rejects(fetchRelease(async()=>new Response(null,{status:503}),'https://example.test'));
});
test('the saveable package is created only after exact size and SHA-256 verification',async()=>{
  const bytes=new TextEncoder().encode('test');
  const hash=Buffer.from(await webcrypto.subtle.digest('SHA-256',bytes)).toString('hex');
  const entry={url:'/downloads/fixture.msi',sizeBytes:4,sha256:hash};
  const fetcher=async(url,options)=>{assert.equal(url,entry.url);assert.equal(options.credentials,'omit');return new Response(bytes);};
  assert.equal((await verifiedPackage(entry,fetcher,undefined,webcrypto)).size,4);
  await assert.rejects(verifiedPackage({...entry,sha256:'0'.repeat(64)},fetcher,undefined,webcrypto),/校验失败/);
  await assert.rejects(verifiedPackage({...entry,sizeBytes:3},fetcher,undefined,webcrypto),/大小/);
  await assert.rejects(verifiedPackage({...entry,sizeBytes:5},fetcher,undefined,webcrypto),/不完整/);
});
