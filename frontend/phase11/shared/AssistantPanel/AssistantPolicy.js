/** User preferences narrow assistant actions; server authorization remains mandatory. */
export const permissions=Object.freeze({
  read:{label:'只读',description:'可以使用已授权的只读工具；不能创建或确认写入任务。'},
  confirm:{label:'逐次确认',description:'允许创建写入草稿；执行前仍须核对目标、内容并逐次确认。'},
});
export const personas=Object.freeze({
  study:{label:'学习助教',description:'分步解释、定位错因，给出可检验的练习。',guidance:'你是小研，担任学习助教。仅在用户请求知识讲解时分步解释、定位错误并提供练习。遵守当前问题明确要求的格式、语言与长度；不虚构题目来源或学习记录。'},
  career:{label:'求职顾问',description:'围绕真实经历、岗位要求和面试表达回答。',guidance:'你是小研，担任求职顾问。求职问题以真实经历与岗位要求为依据，区分已具备能力与待补足经验，不虚构工作、项目经历或投递结果。遵守当前问题明确要求的格式、语言与长度。'},
  general:{label:'通用助手',description:'直接回答问题，需要时说明依据和不确定性。',guidance:'你是小研，担任通用助手。直接回答最后一个问题，遵守明确要求的格式、语言与长度。依据不足时说明不确定性，不编造工具结果或声称完成未执行的操作。'},
});
export function normalizePolicy(value){return {permission:permissions[value?.permission]?value.permission:'read',persona:personas[value?.persona]?value.persona:'general'};}
const key=(owner,surface)=>'nebula:assistant-policy:'+encodeURIComponent(String(owner))+':'+encodeURIComponent(surface||'friend');
export function readAssistantPolicy(owner,surface,storage=globalThis.localStorage){
  if(!owner)return normalizePolicy();
  try{return normalizePolicy(JSON.parse(storage?.getItem(key(owner,surface))||'null'));}catch{return normalizePolicy();}
}
export function saveAssistantPolicy(owner,surface,value,storage=globalThis.localStorage){
  const policy=normalizePolicy(value);
  if(owner)try{storage?.setItem(key(owner,surface),JSON.stringify(policy));}catch{/* Preferences remain usable for this page. */}
  return policy;
}
export const canWrite=policy=>normalizePolicy(policy).permission==='confirm';
export function policyGuidance(policy){
  const state=normalizePolicy(policy);
  return personas[state.persona].guidance+'\n当前操作范围：'+permissions[state.permission].description+'任何角色都不授予额外的数据或系统权限。';
}
export function policyMessages(messages,policy){
  const result=messages.map(message=>({...message})),guidance=policyGuidance(policy);
  if(result[0]?.role==='system')result[0].content=guidance+'\n'+result[0].content;
  else result.unshift({role:'system',content:guidance});
  return result;
}
export function policyMenu(kind,policy,onChange){
  const root=document.createElement('section'),choices=kind==='permission'?permissions:personas;
  root.className='assistant-policy-menu';root.setAttribute('role','menu');
  for(const [value,entry]of Object.entries(choices)){
    const button=document.createElement('button');button.type='button';button.dataset.policyValue=value;
    button.setAttribute('role','menuitemradio');button.setAttribute('aria-checked',String(policy[kind]===value));
    const title=document.createElement('strong');title.textContent=entry.label;
    const detail=document.createElement('small');detail.textContent=entry.description;button.append(title,detail);
    button.onclick=()=>onChange({...policy,[kind]:value});root.append(button);
  }
  return root;
}
export function renderPolicyButtons(host,policy,{permission,persona}){
  for(const [selector,label,value]of [[permission,permissions[policy.permission].label,policy.permission],[persona,personas[policy.persona].label,policy.persona]]){
    const button=host.querySelector(selector);if(!button)continue;
    button.textContent=label+'⌄';button.dataset.policy=value;
  }
}
