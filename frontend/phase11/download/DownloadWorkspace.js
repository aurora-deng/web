import {companionSession} from '../shared/ClientBootstrap/ClientBootstrap.js?v=43914d5e2e64ea2c';
import {compareVersions,fetchRelease,verifiedPackage} from './ClientRelease.js?v=43914d5e2e64ea2c';
const title=document.querySelector('#download-title'),status=document.querySelector('#download-status');
const details=document.querySelector('#download-details'),download=document.querySelector('#download-package');
const retry=document.querySelector('#download-retry'),cancel=document.querySelector('#download-cancel');
let release,operation;
function text(value){status.textContent=value;}
async function load() {
  retry.disabled=true;download.hidden=true;details.replaceChildren();title.textContent='正在检查客户端状态…';
  const result=await Promise.allSettled([
    fetchRelease(fetch,location.origin,AbortSignal.timeout(1200)),companionSession()
  ]);
  release=result[0].status==='fulfilled'?result[0].value:null;
  const local=result[1].status==='fulfilled'?result[1].value:null;
  const connected=local?.available===true && local?.authenticated===true;
  title.textContent=connected?'本机客户端已连接':'桌面客户端';
  if(result[0].status==='rejected')text('暂时无法获取发布信息。你可以重试或继续使用网页版。');
  else if(!release)text(connected?'当前使用开发版客户端，尚无经过签名与验收的公开安装包。':'目前没有经过签名与验收的安装包。网页无法确认其他端口的安装状态，请手动打开已安装的客户端。');
  else {
    text(`最新版本 ${release.version} · ${(release.installer.sizeBytes/1024/1024).toFixed(1)} MB · SHA-256 ${release.installer.sha256.slice(0,8)} · ${release.releasedAt.slice(0,10)}`);
    if(connected && local.clientVersion)try {
      const older=compareVersions(local.clientVersion,release.version)<0;
      title.textContent=older?'客户端可升级':'本机客户端已就绪';
      if(compareVersions(local.clientVersion,release.minSupportedVersion)<0)text('当前版本低于最低支持版本。请先导出重要数据，再更新客户端。');
    }catch{text('已连接本机客户端，但无法比较版本，请核对发布说明。');}
    for(const note of release.notes){const item=document.createElement('li');item.textContent=note;details.append(item);}
    download.hidden=false;
  }
  retry.disabled=false;
}
download.addEventListener('click',async()=>{
  if(!release||operation)return;
  operation=new AbortController();download.disabled=true;retry.disabled=true;cancel.hidden=false;
  text('正在下载并在浏览器内校验 SHA-256…');
  try {
    const blob=await verifiedPackage(release.installer,fetch,operation.signal);
    const url=URL.createObjectURL(blob),anchor=document.createElement('a');
    anchor.href=url;anchor.download=release.installer.url.split('/').pop();anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    text('校验通过，已保存安装包。安装前请在文件属性中核对数字签名。');
  }catch(error){text(operation.signal.aborted?'下载已取消。':error.message);}
  finally{operation=null;download.disabled=false;retry.disabled=false;cancel.hidden=true;}
});
cancel.addEventListener('click',()=>operation?.abort());retry.addEventListener('click',load);
window.addEventListener('pagehide',()=>operation?.abort(),{once:true});
load();
