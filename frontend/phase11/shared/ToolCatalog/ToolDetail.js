const element=(tag,text)=>{const item=document.createElement(tag);if(text!==undefined)item.textContent=text;return item;};

/** Shared detail shell. Mounting a tool never executes it. */
export async function mountToolDetail(root,spec,{catalog,signal,onResult}={}){
  const heading=element('header');
  const channel={local:'本机工具',mcp:'MCP 工具',server:'服务端工具'}[spec.channel];
  heading.append(element('h2',spec.label),element('small',channel+' · '+(spec.effect==='read'?'只读':'须确认')));
  const status=element('p',spec.description||spec.reason||'请填写参数并核对，再明确执行。');
  const host=element('div');root.replaceChildren(heading,status,host);
  for(const dependency of spec.requires)if(!dependency.available)root.insertBefore(element('p',dependency.reason||'依赖未就绪。'),host);
  if(signal?.aborted)return;
  if(spec.available===false){
    host.append(element('p','此入口保留供你查看，当前不会启动或执行任何程序。'));
    if(spec.channel!=='server'||catalog.access){const link=element('a',spec.channel==='server'?'查看控制台权限':'连接桌面客户端');link.href=spec.channel==='server'?'/phase11/agent-control/':'/download';host.append(link);}return;
  }
  if(spec.channel==='local'){
    const {showLocalTool}=await import('../../tools/LocalTools/LocalTools.js?v=aaa21dfee9a5e099');
    if(!signal?.aborted)showLocalTool(host,catalog.native,spec);
  }else if(spec.channel==='mcp'){
    const reload=element('button','刷新工具状态');reload.type='button';reload.className='ds-button';root.insertBefore(reload,host);
    const {mountMcpWorkspace}=await import('../../settings/McpWorkspace/McpWorkspace.js?v=aaa21dfee9a5e099');
    if(!signal?.aborted)await mountMcpWorkspace(host,reload,{signal,onResult,serverId:spec.server,toolId:spec.tool,api:catalog.native});
  }else if(spec.channel==='server'){
    const {mountServerTool}=await import('../../tools/ServerTool/ServerTool.js?v=aaa21dfee9a5e099');
    if(!signal?.aborted)mountServerTool(host,spec,{access:catalog.access,signal});
  }
}
