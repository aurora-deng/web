import {BusinessApi} from '../shared/BusinessApi/BusinessApi.js?v=e1e72cb8b0c27f60';
import {LocalAssistantApi} from '../shared/LocalAssistantApi/LocalAssistantApi.js?v=e1e72cb8b0c27f60';
import {mountNavigation} from '../shared/AppNavigation/AppNavigation.js?v=e1e72cb8b0c27f60';
import {accountEntry} from '../shared/AccountSession/AccountSession.js?v=e1e72cb8b0c27f60';
import {tasksApi} from './TasksApi/TasksApi.js?v=e1e72cb8b0c27f60';
import {localToolLabels} from '../tools/LocalTools/LocalToolLabels.js?v=e1e72cb8b0c27f60';
import {applicationReceiptState,jobHistoryStorageKey,jobWorkspaceHistory} from '../jobs/JobWorkspaceHistory.js?v=e1e72cb8b0c27f60';
import {jobPlatforms} from '../jobs/JobPlatforms.js?v=e1e72cb8b0c27f60';

const api=new BusinessApi();
mountNavigation('tools',{api});
const byId=id=>document.getElementById(id);
const more=byId('task-more');
const publishStatus=byId('task-publish-status');
const localStatus=byId('task-local-status');
const localRefresh=byId('task-local-refresh');
const applicationStatus=byId('task-application-status');
const states={published:'已发布',hidden:'已隐藏',deleted:'已撤下',pending:'待确认',retryable:'待复核或重试',
  executing:'正在执行',queued:'已排队',running:'正在执行',failed:'执行失败',uncertain:'待核对',cancelled:'已取消',completed:'已完成'};
let cursor='0';
let localPoll, localInFlight;
let mcpRows=[], proposalRows=[];

const receiptDetail=document.createElement('aside');receiptDetail.className='v5-task-detail';receiptDetail.setAttribute('aria-label','选中任务的实际回执');
receiptDetail.textContent='选择一条任务记录，查看它的状态、时间与实际回执。';
const receiptColumns=document.createElement('div');receiptColumns.className='v5-task-columns';
const receiptLists=document.createElement('div');receiptLists.className='v5-task-lists';
const receiptRoot=document.querySelector('.tasks-workspace');
for(const section of [...receiptRoot.querySelectorAll(':scope>section')])receiptLists.append(section);
receiptColumns.append(receiptLists,receiptDetail);receiptRoot.append(receiptColumns);
let selectedReceipt='';
function row({label,state,stateLabel,link,time}) {
  const item=document.createElement('li');
  item.className='task-receipt-row';
  item.dataset.state=state;item.tabIndex=0;item.setAttribute('role','button');
  const key=label+'|'+(link||'')+'|'+(time||'');
  const select=()=>{
    selectedReceipt=key;document.querySelectorAll('.task-receipt-row').forEach(row=>row.classList.remove('v5-selected'));item.classList.add('v5-selected');
    const title=document.createElement('h2');title.textContent=label;const detail=document.createElement('p');detail.textContent=stateLabel||states[state]||'状态待核对';
    receiptDetail.replaceChildren(title,detail);
    if(time){const stamp=document.createElement('p');stamp.textContent='记录时间：'+new Date(time).toLocaleString('zh-CN');receiptDetail.append(stamp);}
    if(link){const open=document.createElement('a');open.href=link;open.textContent='打开实际回执与产物';receiptDetail.append(open);}
    else{const note=document.createElement('p');note.textContent='这条记录尚未提供可打开的产物。';receiptDetail.append(note);}
  };
  item.addEventListener('click',select);item.addEventListener('keydown',event=>{if(event.target===item&&(event.key==='Enter'||event.key===' ')){event.preventDefault();select();}});
  if(selectedReceipt===key)queueMicrotask(select);

  const heading=document.createElement('strong');
  heading.textContent=label;
  const status=document.createElement('span');
  status.textContent=stateLabel || states[state] || '状态待核对';
  item.append(heading,status);
  if (time && Number.isFinite(new Date(time).getTime())) {
    const date=document.createElement('time');
    date.dateTime=new Date(time).toISOString();
    date.textContent=new Date(time).toLocaleString('zh-CN');
    item.append(date);
  }
  if (link) {
    const open=document.createElement('a');
    open.href=link;
    open.textContent='查看回执';
    item.append(open);
  }
  return item;
}

function loadApplications(account) {
  const workspace=jobWorkspaceHistory(()=>account,jobPlatforms);
  const list=byId('task-application-receipts');
  const receipts=workspace.receipts();
  list.replaceChildren(...receipts.map(record=>{
    const receipt=applicationReceiptState(record);
    const query=new URLSearchParams({tab:'submitted',application:record.key});
    return row({label:[record.title,record.company].filter(Boolean).join(' · ') || 'BOSS 投递',
      state:receipt.state,stateLabel:receipt.label,time:record.submittedAt || record.reviewedAt || record.openedAt,
      link:'/career?' + query});
  }));
  applicationStatus.textContent=receipts.length ? '记录来自这台电脑上的求职工作区及用户导入的备份。' :
    '这台电脑上还没有从求职页发起的投递记录。';
}

async function loadPublished() {
  more.disabled=true;
  try {
    const page=await api.request(tasksApi.getTasksReceipts({}, {before:cursor}));
    byId('task-publish-receipts').append(...page.items.map(item => row({
      label:'故事发布',state:item.state,time:item.createdAt,
      link:item.state==='published' ? '/community/post/' + encodeURIComponent(item.id) : '',
    })));
    if (!page.items.length && cursor==='0') publishStatus.textContent='还没有发布记录。';
    else publishStatus.textContent='';
    cursor=page.nextCursor;
    more.hidden=cursor==='0';
  } catch(error) {
    publishStatus.textContent=error.message;
    more.hidden=false;
  } finally { more.disabled=false; }
}

async function loadLocal() {
  const client=new LocalAssistantApi();
  if (!(await client.start()).available || client.account!==String(api.user.id)) {
    mcpRows=[];
    proposalRows=[];
    byId('task-local-receipts').replaceChildren();
    localStatus.textContent='可从已登录的本机 NEBULA 入口查看此账号的工具操作。';
    return;
  }
  const [records,mcp]=await Promise.allSettled([
    client.request('/tools/proposals',{signal:AbortSignal.timeout(8000)}),
    client.request('/mcp/tasks',{signal:AbortSignal.timeout(8000)})
      .catch(error=>error.status===404?{items:[]}:Promise.reject(error)),
  ]);
  if ([records,mcp].some(result=>result.status==='rejected'&&[401,403,409].includes(result.reason?.status))) {
    mcpRows=[];
    proposalRows=[];
    byId('task-local-receipts').replaceChildren();
    localStatus.textContent='本机账号会话已变化，请重新打开本机入口。';
    return;
  }
  if (mcp.status==='fulfilled') {
    mcpRows=mcp.value.items.map(item=>({label:'MCP · ' + item.tool,state:item.state,time:item.createdAt,
      stateLabel:item.state==='queued' ? '已排队 · 已等待 '+Math.max(0,Math.floor((Date.now()-item.createdAt)/1000))+' 秒' : '',
      link:'/settings/mcp?task=' + encodeURIComponent(item.id)}));
  }
  if (records.status==='fulfilled') {
    proposalRows=records.value.filter(item=>Object.hasOwn(localToolLabels,item.tool)).map(item=>({
      label:localToolLabels[item.tool],state:item.state,link:'/tools/' + item.tool + '#receipt-' + encodeURIComponent(item.id),
    }));
  }
  byId('task-local-receipts').replaceChildren(...mcpRows.map(row), ...proposalRows.map(row));
  const incomplete=[records,mcp].some(result=>result.status==='rejected');
  localStatus.textContent=incomplete ? '部分工具回执暂未刷新，可手动重试。' :
    mcpRows.length || proposalRows.length ? '' : '还没有本机工具操作。';
  if (mcpRows.some(item=>item.state==='queued'||item.state==='running')) {
    localPoll=setTimeout(refreshLocal,incomplete?6000:2500);
  }
}

function refreshLocal() {
  if (localInFlight) return localInFlight;
  clearTimeout(localPoll);
  localRefresh.disabled=true;
  localInFlight=loadLocal().catch(error=>{localStatus.textContent=error.message;})
    .finally(()=>{localInFlight=null;localRefresh.disabled=false;});
  return localInFlight;
}

more.onclick=()=>loadPublished();
api.restore().then(user=>{
  window.addEventListener('nebula:user',event=>{if(String(event.detail?.id||'')!==String(user.id)) location.reload();});
  const historyKey=jobHistoryStorageKey(user.id);
  const refreshApplications=()=>{
    try { loadApplications(user.id); }
    catch(error) { applicationStatus.textContent=error.message; }
  };
  window.addEventListener('storage',event=>{if(event.key===historyKey || event.key===null) refreshApplications();});
  window.addEventListener('pageshow',event=>{if(event.persisted) refreshApplications();});
  window.addEventListener('online',refreshLocal);
  localRefresh.hidden=false;
  localRefresh.onclick=refreshLocal;
  refreshApplications();
  return Promise.all([
    loadPublished(),
    refreshLocal(),
  ]);
}).catch(error=>{
  publishStatus.textContent=error.message;
  localStatus.textContent='登录后查看本机工具记录。';
  applicationStatus.textContent='登录后查看本机投递记录。';
  const link=byId('task-login');
  link.href=accountEntry('/tasks');
  link.hidden=false;
});
