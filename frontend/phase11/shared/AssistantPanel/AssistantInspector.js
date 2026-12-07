const node=(tag,text,className)=>{const value=document.createElement(tag);if(text!==undefined)value.textContent=text;if(className)value.className=className;return value;};

/** A shared inspector for the friend, study and full-page XiaoYan surfaces. */
export function mountAssistantInspector(host,{models,choose,configure,memories,removeMemory,skills,chooseSkill,context}={}) {
  if(host.closest('.assistant-drawer'))return {refresh(){},dispose(){}};
  host.classList.add('assistant-with-inspector');
  const aside=node('aside',undefined,'assistant-inspector');aside.setAttribute('aria-label','本次对话的模型与记忆');
  const history=host.querySelector('[data-web-thread-list],[data-thread-list]');
  let historyNav,historyToggle;
  if(history){
    historyNav=node('nav',undefined,'assistant-history');historyNav.setAttribute('aria-label','小研历史对话');
    const create=node('button','＋ 新对话');create.type='button';create.onclick=()=>host.querySelector('[data-web-new],[data-thread-new]')?.click();
    historyNav.append(node('h3','历史对话'),create,history);host.append(historyNav);host.classList.add('assistant-with-history');
    historyToggle=node('button','历史对话','assistant-history-toggle');historyToggle.type='button';historyToggle.onclick=()=>host.classList.toggle('assistant-history-open');host.append(historyToggle);
  }
  const toggle=node('button','模型与记忆','assistant-inspector-toggle');toggle.type='button';toggle.setAttribute('aria-expanded','false');
  toggle.onclick=()=>{const open=host.classList.toggle('assistant-inspector-open');toggle.setAttribute('aria-expanded',String(open));};
  const heading=node('h3','模型选择'),list=node('div',undefined,'assistant-inspector-models');
  const scope=node('p','尚未读取本次对话范围','assistant-inspector-scope');
  const memoryTitle=node('h3','已保存的记忆'),memoryList=node('div');
  const skillList=node('div',undefined,'assistant-inspector-skills');
  const notice=node('p','记忆由你管理；删除后不再用于后续回答。模型额度与速度仅在服务提供数据时显示。','assistant-inspector-note');
  aside.append(heading,list,node('h3','技能选择'),skillList,node('h3','本次对话'),scope,memoryTitle,memoryList,notice);host.append(toggle,aside);
  const resize=new ResizeObserver(()=>host.classList.toggle('assistant-inspector-compact',host.clientWidth<1000));resize.observe(host);
  let serial=0,disposed=false;
  async function refresh(){
    const revision=++serial;
    list.replaceChildren();
    const entries=models?.()||[];
    for(const [provider,title] of [['server','服务器模型'],['ollama','本机 Ollama'],['custom','自定义 API']]){
      const section=node('section');section.append(node('h4',title));
      const choices=entries.filter(item=>item.provider===provider);
      for(const item of choices){
        const button=node('button',undefined,'assistant-inspector-model');button.type='button';button.setAttribute('aria-pressed',String(Boolean(item.selected)));
        button.append(node('strong',item.label),node('small',item.detail||(item.available===false?'暂不可用':'额度与实测速度未提供')));
        button.disabled=item.available===false;
        button.onclick=()=>Promise.resolve(choose?.(item)).then(refresh).catch(error=>{scope.textContent=error.message;});section.append(button);
      }
      if(!choices.length)section.append(node('p',provider==='server'?'当前没有可用的服务器模型':'未选择或未检测；不会自动安装'));
      if(provider!=='server'){const button=node('button','配置'+title);button.type='button';button.onclick=()=>configure?.(provider);section.append(button);}
      list.append(section);
    }
    scope.textContent=context?.()||'当前会话文字；资料需另外选择与授权。';
    try{
      const availableSkills=await skills?.();if(disposed||serial!==revision)return;
      skillList.replaceChildren();
      for(const skill of availableSkills||[]){
        const row=node('label'),check=node('input');check.type='checkbox';check.checked=skill.selected===true;
        check.disabled=!(skill.installed===true&&skill.authorized===true&&skill.enabled===true);
        const phase=skill.installed===false?'未安装':skill.authorized===false?'待授权':skill.enabled===false?'未启用':check.disabled?'状态未提供':'可挂载';
        row.append(check,node('span',skill.name||skill.displayName||skill.id),node('small',phase));
        check.onchange=()=>Promise.resolve(chooseSkill?.(skill,check.checked)).then(refresh).catch(error=>{scope.textContent=error.message;});skillList.append(row);
      }
      if(!availableSkills?.length)skillList.append(node('p','当前入口未提供技能安装与授权状态。'));
      const saved=await memories?.();if(disposed||serial!==revision)return;
      memoryList.replaceChildren();
      for(const memory of saved||[]){
        const row=node('article',undefined,'assistant-inspector-memory');row.append(node('p',memory.text),node('small',memory.confirmed===true?'✓ 已确认':'已保存 · 确认来源未记录'));
        const remove=node('button','删除');remove.type='button';remove.onclick=async()=>{remove.disabled=true;try{await removeMemory?.(memory);await refresh();}catch(error){scope.textContent=error.message;remove.disabled=false;}};row.append(remove);memoryList.append(row);
      }
      if(!saved?.length)memoryList.append(node('p','暂无可展示的已保存记忆。'));
    }catch{if(serial===revision)memoryList.replaceChildren(node('p','记忆暂不可读，请稍后重试。'));}
  }
  return {refresh,dispose(){disposed=true;serial++;resize.disconnect();aside.remove();toggle.remove();historyToggle?.remove();historyNav?.remove();host.classList.remove('assistant-with-inspector','assistant-with-history','assistant-inspector-compact');}};
}
