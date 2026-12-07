(() => {
    'use strict';
    const normalize=value=>String(value||'').trim().toLowerCase().replace(/[\s_-]/g,'');
    const types={single:new Set(['单选','单选题','单项选择','单项选择题','选择题','single','singlechoice','choice','mcq']),multiple:new Set(['多选','多选题','多项选择','多项选择题','multiple','multiplechoice']),fill:new Set(['填空','填空题','fill','fillin','cloze'])};
    function kind(item) {
        const type=normalize(item?.questionType||item?.sourceSnapshot?.questionType);
        return Object.keys(types).find(key=>types[key].has(type))||'';
    }
    function paperId(item,state,visited=new Set()) {
        if(!item||visited.has(item)||visited.size>8)return '';
        visited.add(item);
        for(const id of [item.sourcePaperId,item.paperId,item.sourceSnapshot?.sourcePaperId,item.sourceSnapshot?.paperId])
            if(id&&(state.papers||[]).some(paper=>paper.id===id))return id;
        for(const ref of item.sourceRefs||[]) {
            const source=(state[ref.collection]||[]).find(row=>row.id===ref.id);
            const id=paperId(source,state,visited);if(id)return id;
        }
        if(item.sourceId)for(const col of ['mistakes','questionBank']) {
            const source=(state[col]||[]).find(row=>row.id===item.sourceId);
            const id=paperId(source,state,visited);if(id)return id;
        }
        return paperId(item.sourceSnapshot,state,visited);
    }
    const eligible=(item,state)=>Boolean(kind(item)&&paperId(item,state));
    function answerControls(form,item,state) {
        form.querySelector('[data-v5-answer]')?.remove();
        const field=form.elements.answer;if(!field)return;
        const label=field.closest('label');if(label)label.hidden=true;
        const host=document.createElement('div');host.dataset.v5Answer='';host.className='v5-question-options';
        if(!eligible(item,state)) {
            host.textContent='此历史题目保留作答快照。在线仅支持关联原试卷的选填题；请下载或打印原卷完成这道题。';
            form.prepend(host);return false;
        }
        const type=kind(item),options=item.options||item.sourceSnapshot?.options||[];
        if(type!=='fill'&&options.length) {
            const selected=new Set(String(item.answer||'').split(','));
            options.forEach((text,index)=>{
                const row=document.createElement('label'),input=document.createElement('input'),caption=document.createElement('span');
                input.type=type==='multiple'?'checkbox':'radio';input.name='v5choice';input.value=String.fromCharCode(65+index);input.checked=selected.has(input.value);
                caption.textContent=text;row.append(input,caption);host.append(row);
                input.onchange=()=>{field.value=[...host.querySelectorAll('input:checked')].map(n=>n.value).join(',');field.dispatchEvent(new Event('input',{bubbles:true}));};
            });
        } else {
            const row=document.createElement('label'),input=document.createElement('input');
            row.textContent=type==='fill'?'填空答案（多空用分号分隔）':'选择答案（选项请对照原卷）';
            input.type='text';input.maxLength=type==='fill'?2000:20;input.value=item.answer||'';
            if(type!=='fill')input.pattern='[A-Ta-t ,，;；]+';
            input.setAttribute('aria-label',type==='fill'?'填空答案':'选择答案');
            input.oninput=()=>{field.value=input.value;field.dispatchEvent(new Event('input',{bubbles:true}));};row.append(input);host.append(row);
        }
        form.prepend(host);return true;
    }
    window.QuestionPracticePolicy=Object.freeze({kind,paperId,eligible,answerControls});
})();
