// Relay credentials live only in this page, scoped to the signed-in account.
const turnAddress = /^turns:([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)(?::([0-9]{1,5}))?(?:[?]transport=tcp)?$/i;

export function mountRelaySettings($, getOwner) {
  const panel=$('#chat-call-relay-settings');
  if (!panel) return { configuration:()=>({iceServers:[]}), clear:()=>{} };
  const address=panel.querySelector('[data-relay-address]');
  const username=panel.querySelector('[data-relay-user]');
  const credential=panel.querySelector('[data-relay-credential]');
  const status=panel.querySelector('[role=status]');
  let saved=null;

  function clear() {
    saved=null;
    address.value=username.value=credential.value='';
    status.textContent='当前使用直连。';
  }

  panel.querySelector('[data-relay-clear]').onclick=clear;
  panel.querySelector('[data-relay-save]').onclick=()=>{
    const match=turnAddress.exec(address.value.trim());
    const owner=String(getOwner() || '');
    if (!owner || !match || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535)) ||
        !username.value.trim() || !credential.value) {
      status.textContent='请填写有效的 turns 地址、用户名和凭据。';
      return;
    }
    saved={owner,server:{urls:address.value.trim(),username:username.value.trim(),credential:credential.value}};
    credential.value='';
    status.textContent='当前页面的后续通话将使用这台中继。';
  };

  address.closest('dialog').addEventListener('close',()=>{credential.value='';});
  return {
    clear,
    configuration() {
      if (!saved || saved.owner!==String(getOwner() || '')) return {iceServers:[]};
      return {iceServers:[saved.server],iceTransportPolicy:'relay'};
    },
  };
}
