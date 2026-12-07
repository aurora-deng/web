import {LocalAssistantApi} from '../LocalAssistantApi/LocalAssistantApi.js?v=19378cc96c58ecd8';
import {declaredLocalTools,declaredMcpTools} from './DeclaredTools.js?v=19378cc96c58ecd8';
import {declaredServerTools} from './RegisteredServerTools.js?v=19378cc96c58ecd8';

const groups=new Set(['study','career','data','system']);
const name=/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
export const toolHref=key=>'/tools/detail?tool='+encodeURIComponent(key);
export const catalogDestinations=items=>items.map(item=>[item.label,toolHref(item.key)]);
const inputs=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{type:'object',properties:{}};

/** Registry metadata only. Reading this directory never discovers a service or invokes a tool. */
export function combineToolCatalog({local,mcp,server}={}){
  const result=new Map();
  function add(channel,id,spec){
    const key=channel+':'+id;
    if(result.has(key))throw new Error('工具目录含重复编号，请刷新后核对登记。');
    result.set(key,Object.freeze({...spec,key,id,channel,group:groups.has(spec.group)?spec.group:'system',
      label:String(spec.label||id).slice(0,200),inputs:inputs(spec.inputs),requires:spec.requires||[]}));
  }
  for(const item of local?.tools||[]){
    if(!name.test(item.id)||!['read','write'].includes(item.effect))continue;
    add('local',item.id,{...item,available:item.available!==false});
  }
  for(const service of mcp?.servers||[]){
    if(!name.test(service.id))continue;
    const tools=service.connected?service.tools:service.declaredTools;
    for(const item of tools||[]){
      if(!name.test(item.name)||!['read','write'].includes(item.effect))continue;
      const available=mcp.available===true&&service.connected===true&&item.available!==false;
      const reason=item.unavailableReason||(!mcp.available?'需连接 Windows 桌面客户端，再读取此服务的参数与依赖状态':!service.connected?'需先连接并读取此服务的工具定义':'');
      add('mcp',service.id+'/'+item.name,{label:item.title||service.label+' · '+item.name,
        group:service.group,effect:item.effect,description:item.description||'',server:service.id,tool:item.name,
        inputs:item.inputSchema,available,reason,authorized:item.authorized===true,
        requires:[{id:service.id,available,reason}],source:service.label});
    }
  }
  for(const item of server?.skills||[]){
    if(!name.test(item.name)||!['read','proposal','external'].includes(item.effect))continue;
    const available=item.availability==='configured';
    add('server',item.name,{label:item.label||item.name,group:item.group,
      effect:item.effect==='read'?'read':'write',serverEffect:item.effect,version:item.version,
      description:item.description||item.name,inputs:item.parameters,available,
      requires:[{id:'controlled-server',available,reason:available?'':'当前账号尚未连接此控制台能力，请核对控制台权限与对应运行组件'}]});
  }
  return [...result.values()];
}

async function siteGet(path,{signal}={}){
  const response=await fetch('/api/private/agent-control/'+path,{credentials:'same-origin',cache:'no-store',signal});
  if(!response.ok)throw Object.assign(new Error('服务端工具目录未开放或暂不可用'),{status:response.status});
  return response.json();
}

export async function loadToolCatalog({signal,native=new LocalAssistantApi(),getServer=siteGet}={}){
  const deadline=AbortSignal.timeout(6000);
  const combined=signal?AbortSignal.any([signal,deadline]):deadline;
  const snapshots={local:declaredLocalTools(),mcp:declaredMcpTools(),server:declaredServerTools()},errors=[];let access;
  const results=await Promise.allSettled([
    (async()=>{
      if(!(await native.start()).available)return;
      // Both calls only read registrations. They never start an external program.
      const [local,mcp]=await Promise.all([native.request('/tools/capabilities',{signal:combined}),native.request('/mcp',{signal:combined})]);
      snapshots.local=local;snapshots.mcp=mcp;
    })(),
    (async()=>{access=await getServer('access',{signal:combined});snapshots.server=await getServer('catalog',{signal:combined});})(),
  ]);
  signal?.throwIfAborted();
  results.forEach((value,index)=>{if(value.status==='rejected')errors.push(index===0?'本机工具目录未连接，可检查桌面客户端。':'服务端工具未开放或暂不可用，其他工具仍可浏览。');});
  return {items:combineToolCatalog(snapshots),errors,native,access};
}
