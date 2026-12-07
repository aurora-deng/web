/** Adapt only the two supplied job views; retain the existing records and actions. */
export function mountJobReference(){
  const overview=document.querySelector('[aria-labelledby=overview-title]'),list=document.getElementById('jobs-list'),dialog=document.getElementById('job-detail');
  if(!overview||!list||!dialog)return;
  const platform=document.querySelector('[aria-labelledby=platforms-title]'),originalParent=dialog.parentElement;
  const columns=document.createElement('div');columns.className='v5-job-columns';list.before(columns);columns.append(list);
  const empty=document.createElement('aside');empty.className='v5-job-inspector-empty';empty.textContent='选择岗位查看原始 JD、真实匹配线索与投递操作。没有导入记录时，可先展开岗位来源与导入备份。';columns.append(empty);
  const imports=document.createElement('details');imports.className='v5-job-import';const summary=document.createElement('summary');summary.textContent='岗位来源与导入备份';imports.append(summary);platform.before(imports);
  const showModal=dialog.showModal.bind(dialog);let provided;
  function update(){
    provided=['recommend','submitted'].includes(new URLSearchParams(location.search).get('tab')||'recommend');
    document.body.dataset.jobReference=provided?'provided':'';
    columns.classList.toggle('v5-job-columns-active',provided);
    imports.hidden=!provided;
    if(provided){if(platform.parentElement!==imports)imports.append(platform);columns.append(dialog);}
    else{if(platform.parentElement===imports)imports.after(platform);originalParent.append(dialog);}
    empty.hidden=!provided||dialog.open;
  }
  dialog.showModal=()=>{if(!provided)return showModal();empty.hidden=true;if(!dialog.open)dialog.show();};
  dialog.addEventListener('close',()=>{empty.hidden=!provided;});
  addEventListener('popstate',update);addEventListener('nebula:secondary-state',update);update();
}
