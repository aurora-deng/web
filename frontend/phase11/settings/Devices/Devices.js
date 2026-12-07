import {deviceIdentity} from '../../shared/DeviceIdentity/DeviceIdentity.js?v=b027d982e87f8a43';

/** Account-scoped device management. Never reads hardware or browser profiles. */
export function mountDevices(host,api) {
  if(!host)return;
  const heading=document.createElement('h3');heading.textContent='登录设备';
  const note=document.createElement('p');note.textContent='设备名额用满后，同类最久未操作的设备会下线。本机草稿与私人数据会保留。';
  const reload=document.createElement('button');reload.type='button';reload.className='ds-button';reload.textContent='刷新设备';
  const status=document.createElement('p');status.setAttribute('role','status');
  const list=document.createElement('ul');list.className='settings-directory';
  host.replaceChildren(heading,note,reload,status,list);
  let busy=false;
  async function load() {
    if(busy)return;busy=true;reload.disabled=true;status.textContent='正在读取设备…';
    try {
      const [data,identity]=await Promise.all([api.request('/api/me/devices'),deviceIdentity()]);
      const items=Array.isArray(data.devices)?data.devices:[];
      list.replaceChildren();
      for(const device of items) {
        const row=document.createElement('li');
        const name=document.createElement('strong');name.textContent=device.label+(device.id===identity.deviceId?' · 当前设备':'');
        const detail=document.createElement('p');
        detail.textContent=`${device.kind==='pc'?'电脑':'手机或平板'} · ${device.connected?'已连接':'未连接'} · 最近操作 ${new Date(device.lastActivity).toLocaleString()}`;
        const end=document.createElement('button');end.type='button';end.className='ds-button ds-danger';end.textContent='下线';
        end.onclick=async()=>{
          if(!confirm(`将“${device.label}”下线？该设备需重新登录，本机数据会保留。`))return;
          end.disabled=true;
          try{await api.request(`/api/me/devices/${encodeURIComponent(device.id)}`,{method:'DELETE'});await load();}
          catch(error){status.textContent=error.message;end.disabled=false;}
        };
        row.append(name,detail,end);list.append(row);
      }
      status.textContent=items.length?`共 ${items.length} 台已登记设备。`:'当前没有登记设备。';
    }catch(error){status.textContent=`设备列表暂不可用：${error.message}`;}
    finally{busy=false;reload.disabled=false;}
  }
  reload.onclick=load;load();
}
