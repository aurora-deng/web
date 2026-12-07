export const MAX_PACKAGE_BYTES = 60 * 1024 * 1024;
const version = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})(-dev)?$/;
export function compareVersions(a, b) {
  if (!version.test(a) || !version.test(b)) throw new Error('客户端版本格式无效');
  const left = a.split(/[.-]/), right = b.split(/[.-]/);
  for (let i=0; i<3; i++) if (+left[i] !== +right[i]) return Math.sign(+left[i] - +right[i]);
  return Number(!a.endsWith('-dev')) - Number(!b.endsWith('-dev'));
}
function artifact(value, origin, extension) {
  if (!value || !Number.isSafeInteger(value.sizeBytes) || value.sizeBytes < 1 || value.sizeBytes > MAX_PACKAGE_BYTES ||
      !/^[a-f0-9]{64}$/.test(value.sha256)) throw new Error('安装包大小或摘要无效');
  if (typeof value.url !== 'string' || !new RegExp(`^/downloads/[a-zA-Z0-9._-]+\\.${extension}$`).test(value.url))
    throw new Error('安装包必须来自本站下载目录');
  const url = new URL(value.url, origin);
  if (url.origin !== origin || url.pathname !== value.url) throw new Error('安装包地址无效');
  return {url:value.url, sizeBytes:value.sizeBytes, sha256:value.sha256};
}
export function validateRelease(value, origin) {
  if (!value || !version.test(value.version) || value.version.endsWith('-dev') || value.channel !== 'stable' ||
      !version.test(value.minSupportedVersion) || compareVersions(value.minSupportedVersion, value.version)>0 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value.releasedAt) || !Number.isFinite(Date.parse(value.releasedAt)))
    throw new Error('发布清单格式无效');
  const signature = value.installer?.signature;
  if (!signature || typeof signature.subject !== 'string' || !signature.subject.trim() || signature.subject.length>160 ||
      !/^[a-fA-F0-9]{40,64}$/.test(signature.thumbprint) || signature.timestamped !== true)
    throw new Error('发布清单缺少签名登记');
  if (!Array.isArray(value.notes) || value.notes.length>10 || value.notes.some(x=>typeof x!=='string'||x.length>240))
    throw new Error('更新说明无效');
  return {version:value.version, minSupportedVersion:value.minSupportedVersion, releasedAt:value.releasedAt,
    notes:value.notes, installer:artifact(value.installer,origin,'msi'),
    portable:value.portable ? artifact(value.portable,origin,'zip') : null};
}
export async function fetchRelease(fetcher=fetch, origin=location.origin, signal) {
  const response = await fetcher('/api/client/releases/latest?platform=windows&arch=x64',
    {credentials:'same-origin', cache:'no-store', redirect:'error', signal});
  if (response.status===404) return null;
  if (!response.ok) throw new Error('暂时无法读取发布信息，请稍后重试');
  const text = await response.text();
  if (text.length>16384) throw new Error('发布清单过大');
  return validateRelease(JSON.parse(text),origin);
}
/** Hash locally before creating a saveable file. No package is executed. */
export async function verifiedPackage(packageInfo, fetcher=fetch, signal, cryptoApi=crypto) {
  const response = await fetcher(packageInfo.url,{credentials:'omit',cache:'no-store',redirect:'error',signal});
  if (!response.ok || !response.body) throw new Error('安装包下载失败');
  const reader = response.body.getReader(), parts=[];let total=0;
  try {
    while (true) {
      const {done,value} = await reader.read();if(done)break;
      total+=value.byteLength;
      if (total>packageInfo.sizeBytes || total>MAX_PACKAGE_BYTES) throw new Error('安装包大小与清单不一致');
      parts.push(value);
    }
    if (total!==packageInfo.sizeBytes) throw new Error('安装包下载不完整');
    const bytes=new Uint8Array(total);let offset=0;
    for (const part of parts) {bytes.set(part,offset);offset+=part.byteLength;}
    const digest=new Uint8Array(await cryptoApi.subtle.digest('SHA-256',bytes));
    const hex=Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('');
    if (hex!==packageInfo.sha256) throw new Error('安装包校验失败，请重试或联系管理员');
    return new Blob([bytes],{type:'application/octet-stream'});
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
}
