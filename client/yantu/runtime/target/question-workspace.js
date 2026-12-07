(() => {
    const W = Workspace, {el, esc, button} = W;
    const capture = 'study.question_capture', paper = 'study.history_paper';
    const hasLocalSkills = () => Boolean(W.capabilities()?.questionSkills);
    const invoke = (skill, action, args, long = false) => hasLocalSkills()
        ? PrepLocal.jsonRequest('/api/workspace/question-skill', {skill, action, args}, {long})
        : PrepLocal.jsonRequest('/api/workspace/question-panel', {
            action: (skill === capture ? 'import-' : 'paper-') + action, args,
        });
    const subjectOptions = selected => '<option value="">选择现有科目</option>' +
        (state.subjects || []).map(row => '<option value="' + esc(row.id) + '"' +
            (row.id === selected ? ' selected' : '') + '>' + esc(row.name) + '</option>').join('');
    const topicOption = (selected = []) => W.topicOptions(selected);
    const selectedValues = select => [...select.selectedOptions].map(item => item.value).filter(Boolean);
    const fresh = () => crypto.randomUUID();
    const field = (root, name) => root.querySelector('[name="' + name + '"]');
    const textDraftFields = {title:300, content:40000, questionType:100, solution:20000,sourcePaperId:100};

    function suggestedQuestions(raw) {
        const value=raw.trim();
        if (!value) return [];
        const lines=value.split(/\r?\n/);
        const starts=[];
        lines.forEach((line,index)=>{
            const match=/^\s*(?:第\s*(\d{1,3})\s*题[：:]?|[（(]\s*(\d{1,3})\s*[）)]|(\d{1,3})[ \t]*[、.．·](?![ \t]*\d))/.exec(line);
            if(match) starts.push([index,Number(match[1]||match[2]||match[3])]);
        });
        if(starts.length<2 || starts.length>50 || starts.slice(1).some((entry,index)=>entry[1]!==starts[index][1]+1))
            return [value];
        const positions=[0,...starts.slice(1).map(entry=>entry[0]),lines.length];
        return positions.slice(0,-1).map((position,index)=>lines.slice(position,positions[index+1]).join('\n').trim());
    }

    function requestHostedOcr(photo) {
        return new Promise((resolve,reject)=>{
            const id=fresh(), controller=new AbortController();
            const timer=setTimeout(()=>{controller.abort();reject(new Error('本机识字连接超时。'));},47000);
            addEventListener('message',event=>{
                if(event.source!==parent || event.origin!==location.origin ||
                    event.data?.type!=='nebula-study-ocr-result' || event.data.id!==id)return;
                clearTimeout(timer);
                controller.abort();
                if(event.data.error)reject(new Error(event.data.error));
                else resolve(suggestedQuestions(event.data.text));
            },{signal:controller.signal});
            parent.postMessage({type:'nebula-study-ocr-request',id,photo},location.origin);
        });
    }

    function portableQuestion(row) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('题干文件格式无效');
        const values = {};
        for (const [name, limit] of Object.entries(textDraftFields)) {
            const value = row[name] ?? '';
            if (typeof value !== 'string' || value.length > limit) throw new Error('题干文件包含无效字段');
            values[name] = value;
        }
        if (!values.content.trim()) throw new Error('每道题都需要填写题干');
        const options = row.options ?? [];
        if (!Array.isArray(options) || options.length > 20 || options.some(value => typeof value !== 'string' || value.length > 2000)) {
            throw new Error('题干文件中的选项格式无效');
        }
        return {...values, options};
    }

    async function sync() {
        await PrepLocal.flush();
        if (PrepLocal.hasPending()) throw new Error('学习资料仍在同步，请稍后重试');
    }

    function task(control, status, fn, canEnable = () => true) {
        if (control.disabled) return;
        control.disabled = true;
        Promise.resolve().then(fn).catch(error => { status.textContent = error.message; })
            .finally(() => { control.disabled = !canEnable(); });
    }

    function mount(section) {
        const localPhoto = hasLocalSkills();
        const hostedFrame=YantuEnvironment.hosted && parent!==window;
        let hostedOcr=false;
        const processedPhotos=new WeakSet();
        const actions = section.querySelector('.workspace-actions');
        const bankPanel = document.createElement('section');
        bankPanel.className = 'workspace-list';
        bankPanel.innerHTML = '<h3>组卷题库</h3><label>搜索题库<input id="questionBankFilter" type="search" placeholder="题干或标题"></label><div id="questionBankRows"></div>';
        section.querySelector('.workspace-content').prepend(bankPanel);
        const importDialog = W.dialog('questionImportDialog', '导入题目与归档',
            '<div class="question-input-tools"><section><label>' + (localPhoto ? '选择本机照片' : '选择原图对照（仅浏览器预览）') +
            '<input id="questionPhoto" type="file" accept="image/png,image/jpeg,image/webp"></label>' +
            '<button type="button" class="btn btn-ghost" id="questionReadPhoto"' + (localPhoto ? '' : ' hidden disabled') + '>本地识字</button>' +
            '</section><section><label>粘贴题干<textarea id="questionPaste" rows="4" maxlength="120000"></textarea></label>' +
            '<button type="button" class="btn btn-ghost" id="questionUsePaste">加入文字题干</button>' +
            '<label>导入已校对题干文件<input id="questionDraftFile" type="file" accept=".json,application/json"></label></section></div>' +
            '<details><summary>从错题本或历史题组选择</summary><div id="questionHistorySources"></div>' +
            '<button type="button" class="btn btn-ghost" id="questionUseSources">添加勾选题目</button></details>' +
            '<div class="question-review"><aside id="questionPhotoAside" hidden><img id="questionPhotoPreview" alt="待校对的原图"></aside><div id="questionDraftRows"></div></div>' +
            '<p role="status" id="questionImportStatus"></p><ul id="questionImportPreview"></ul>' +
            '<div class="dialog-actions"><button class="btn btn-ghost" type="button" id="questionImportCancel">返回</button>' +
            '<button class="btn btn-ghost" type="button" id="questionExportDraft">导出校对草稿</button>' +
            '<button class="btn btn-ghost" type="button" id="questionImportCheck">预览归档</button>' +
            '<button class="btn btn-primary" type="button" id="questionImportConfirm" disabled>确认保存</button></div>');
        const paperDialog = W.dialog('questionPaperDialog', '按历史自动组卷',
            '<form id="questionPaperForm"><label>科目<select name="subjectId" required></select></label>' +
            '<label>题组名称<input name="title" maxlength="300" value="自动组卷"></label>' +
            '<label>题量<input name="count" type="number" min="1" max="100" value="10" required></label>' +
            '<label>题型<select name="questionType"><option value="">全部题型</option></select></label>' +
            '<label>知识点<select name="topic"></select></label><p role="status" id="questionPaperStatus"></p><ol id="questionPaperPreview"></ol>' +
            '<div class="dialog-actions"><button class="btn btn-ghost" type="button" id="questionPaperCancel">返回</button>' +
            '<button class="btn btn-ghost" type="submit" id="questionPaperCheck">预览组卷</button>' +
            '<button class="btn btn-primary" type="button" id="questionPaperConfirm" disabled>确认保存题组</button></div></form>');
        importDialog.classList.add('question-workspace');
        if(hostedFrame) {
            addEventListener('message',event=>{
                if(event.source!==parent || event.origin!==location.origin ||
                    event.data?.type!=='nebula-study-ocr-capability')return;
                hostedOcr=event.data.available===true;
                el('questionReadPhoto').hidden=el('questionReadPhoto').disabled=!hostedOcr;
                if(hostedOcr) el('questionPhoto').parentElement.firstChild.textContent='选择照片并在 Windows 本机识字';
            });
            parent.postMessage({type:'nebula-study-ocr-capability-request'},location.origin);
        }
        paperDialog.classList.add('question-workspace');
        const importStatus = el('questionImportStatus'), paperStatus = el('questionPaperStatus');
        const paperForm = el('questionPaperForm'), sourceRows = new Map();
        let rows = [], photo = null, previewURL = '', editMode = false, openId = 0;
        let pendingImport, pendingPaper;
        const importOK = el('questionImportConfirm'), paperOK = el('questionPaperConfirm');

        function invalidateImport() {
            pendingImport = null;
            importOK.disabled = true;
            el('questionImportPreview').replaceChildren();
        }
        function invalidatePaper() {
            pendingPaper = null;
            paperOK.disabled = true;
            el('questionPaperPreview').replaceChildren();
        }
        function rowData() {
            return [...el('questionDraftRows').children].map((card, index) => ({
                ...(rows[index].source ? {source: rows[index].source} : {}),
                ...(rows[index].bankId ? {bankId: rows[index].bankId} : {}),
                usePhoto: Boolean(rows[index].usePhoto),
                title: field(card, 'title').value, content: field(card, 'content').value,
                options: field(card, 'options').value.split(/\r?\n/).map(item => item.trim()).filter(Boolean),
                solution: field(card, 'solution').value, subjectId: field(card, 'subjectId').value,
                questionType: field(card, 'questionType').value, knowledgeIds: selectedValues(field(card, 'knowledgeIds')),
                sourcePaperId: field(card, 'sourcePaperId').value,
                targets: [...card.querySelectorAll('input[name="targets"]:checked')].map(input => input.value),
            }));
        }
        function renderRows() {
            const host = el('questionDraftRows');
            el('questionPhoto').disabled = rows.some(row => row.usePhoto);
            host.replaceChildren();
            rows.forEach((value, index) => {
                const card = document.createElement('fieldset');
                card.innerHTML = '<legend>第 ' + (index + 1) + ' 题</legend>' +
                    '<label>标题<input name="title" maxlength="300"></label><label>题干<textarea name="content" rows="4" maxlength="40000"></textarea></label>' +
                    '<label>选项，每行一个<textarea name="options" rows="2"></textarea></label><label>答案或解析，可留空<textarea name="solution" rows="2" maxlength="20000"></textarea></label>' +
                    '<div class="question-input-tools"><label>科目<select name="subjectId">' + subjectOptions(value.subjectId) + '</select></label>' +
                    '<label>题型<input name="questionType" maxlength="100"></label><label>知识点<select name="knowledgeIds" multiple size="3">' +
                    topicOption(value.knowledgeIds || []) + '</select></label></div>' +
                    '<label>关联原试卷（在线练习必需）<select name="sourcePaperId"><option value="">未关联 · 仅归档与打印</option>'+ (state.papers||[]).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.title)+'</option>').join('')+'</select></label>'+
                    '<div class="workspace-actions">' + [['mistakes','存错题本'],['notes','挂到所选知识点'],['questionBank','加入题库']].map(([key, label]) =>
                        '<label class="workflow-checkbox"><input type="checkbox" name="targets" value="' + key + '"' +
                        ((value.targets || ['questionBank']).includes(key) ? ' checked' : '') + (editMode && key !== 'questionBank' ? ' disabled' : '') + '>' + label + '</label>').join('') + '</div>';
                for (const key of ['title','content','solution','questionType']) field(card, key).value = value[key] || '';
                field(card,'sourcePaperId').value=QuestionPracticePolicy.paperId(value,state);
                field(card, 'options').value = (value.options || []).join('\n');
                if (!editMode && !value.source) {
                    const controls = document.createElement('div');
                    controls.className = 'workspace-actions';
                    controls.append(button('从光标拆题', 'scissors', () => {
                        const input = field(card, 'content'), cut = input.selectionStart, parts = [input.value.slice(0, cut), input.value.slice(cut)];
                        if (parts.some(part => !part.trim())) { importStatus.textContent = '把光标放在两道题的分界处'; return; }
                        rows = rowData();
                        if (rows.length >= 50) { importStatus.textContent = '每批最多 50 道题'; return; }
                        rows.splice(index, 1, {...rows[index], content:parts[0]}, {...rows[index], title:'', content:parts[1], options:[], solution:''});
                        invalidateImport(); renderRows();
                    }));
                    if (index + 1 < rows.length && !rows[index + 1].source &&
                        Boolean(value.usePhoto) === Boolean(rows[index + 1].usePhoto)) controls.append(button('与下一题合并', 'link', () => {
                        rows = rowData();
                        rows[index].content += '\n' + rows[index + 1].content;
                        rows[index].options.push(...rows[index + 1].options);
                        rows.splice(index + 1, 1);
                        invalidateImport(); renderRows();
                    }));
                    card.append(controls);
                }
                if (!editMode) card.append(button('从草稿移除', 'minus', () => {
                    rows = rowData(); rows.splice(index, 1); invalidateImport(); renderRows();
                }));
                card.oninput = invalidateImport;
                host.append(card);
            });
        }
        function addRows(next) {
            rows = rowData();
            if (rows.length + next.length > 50) throw new Error('每批最多 50 道题');
            rows.push(...next);
            invalidateImport(); renderRows();
        }
        function renderSources() {
            sourceRows.clear();
            const container = el('questionHistorySources');
            container.replaceChildren();
            function add(item, source, title) {
                const key = String(sourceRows.size);
                const input = document.createElement('input');
                input.type = 'checkbox'; input.value = key;
                const label = document.createElement('label');
                label.className = 'workflow-checkbox'; label.append(input, document.createTextNode(title));
                sourceRows.set(key, {...item, source});
                container.append(label);
            }
            for (const row of state.mistakes || []) add(row, {collection:'mistakes', id:row.id}, '错题 · ' + (row.title || '未命名'));
            for (const group of state.questionSets || []) for (const item of group.items || []) {
                add(item, {collection:'questionSets', id:group.id, itemId:item.id}, (group.title || '历史题组') + ' · ' + (item.title || '未命名'));
            }
            if (!sourceRows.size) container.textContent = '暂无已有错题或历史题组';
        }
        function clearOriginalPreview() {
            if (previewURL) URL.revokeObjectURL(previewURL);
            previewURL = '';
            el('questionPhotoPreview').removeAttribute('src');
            el('questionPhotoAside').hidden = true;
        }
        function openImport(entry) {
            openId++;
            editMode = Boolean(entry);
            rows = entry ? [{...entry, bankId:entry.id, targets:['questionBank']}] : [];
            photo = null;
            el('questionPhoto').value = ''; el('questionPaste').value = ''; el('questionDraftFile').value = '';
            clearOriginalPreview();
            importDialog.querySelector('.question-input-tools').hidden = editMode;
            importDialog.querySelector('details').hidden = editMode;
            importStatus.textContent = editMode ? '修改只用于之后的组卷。'
                : localPhoto || hostedOcr ? '在电脑本机识字。遇到公式或图形，请对照原图校对。'
                : '可导入 Windows 本地研途的校对草稿，并在此选择原图对照。原图只在当前浏览器显示，确认后归档校对文字。';
            invalidateImport(); renderSources(); renderRows(); importDialog.showModal();
            const original = entry?.files?.find(file => file.id.startsWith('question-photo-'));
            if (original) {
                const id = openId;
                getFile(original.id).then(blob => {
                    if (!blob || id !== openId) return;
                    previewURL = URL.createObjectURL(blob);
                    el('questionPhotoPreview').src = previewURL;
                    el('questionPhotoAside').hidden = false;
                }).catch(() => { if (id === openId) importStatus.textContent = '暂时无法读取题目原图'; });
            }
        }
        function renderBank() {
            const host = el('questionBankRows'), query = el('questionBankFilter').value.toLocaleLowerCase().trim();
            host.replaceChildren();
            const matches = (state.questionBank || []).filter(item => !query ||
                [item.title, item.content].some(text => text.toLocaleLowerCase().includes(query)));
            for (const item of matches.slice(0, 80)) {
                const row = document.createElement('div');
                row.className = 'practice-record-row';
                const name = document.createElement('span');
                name.textContent = item.title + ' · ' + ((state.subjects || []).find(subject => subject.id === item.subjectId)?.name || '科目已移除');
                row.append(name, button('校对题目', 'pen', () => openImport(item)));
                if (YantuEnvironment.hosted) {
                    const matlab=document.createElement('a');
                    matlab.href='/tools/matlab';
                    matlab.target='_blank';
                    matlab.rel='noopener';
                    matlab.textContent='打开 MATLAB 工具';
                    row.append(matlab);
                }
                host.append(row);
            }
            if (!matches.length) host.textContent = localPhoto ? '暂无匹配题目，可从照片、文字、错题或历史题组导入。'
                : '暂无匹配题目，可从文字、错题或历史题组导入。';
            else if (matches.length > 80) host.append(document.createTextNode('仅显示前 80 题，可缩小搜索范围。'));
        }

        actions.append(button('导入题目', 'plus', () => openImport(), 'btn-primary'),
                       button('自动组卷', 'wand-magic-sparkles', openPaper, 'btn-primary'));
        el('questionBankFilter').oninput = renderBank;
        addEventListener('workspace-change', renderBank);
        addEventListener('workspace-open-record', event => {
            if (event.detail.collection !== 'questionBank' || importDialog.open) return;
            W.navigate('practice');
            openImport(event.detail.record);
        });
        renderBank();
        el('questionImportCancel').onclick = () => importDialog.close();
        importDialog.onclose = () => {
            if (importDialog.open) return;
            openId++;
            clearOriginalPreview();
            photo = null; rows = []; invalidateImport(); renderRows();
        };
        el('questionPhoto').onchange = () => {
            clearOriginalPreview();
            photo = null; invalidateImport();
            const picker = el('questionPhoto'), image = el('questionPhotoPreview'), file = picker.files[0];
            if (file && (file.size > 6 * 1024 * 1024 ||
                !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
                picker.value = '';
                importStatus.textContent = '请选择不超过 6 MiB 的 PNG、JPEG 或 WebP 原图。';
                return;
            }
            previewURL = file ? URL.createObjectURL(file) : '';
            if (previewURL) image.src = previewURL;
            el('questionPhotoAside').hidden = !file;
        };
        el('questionReadPhoto').onclick = event => task(event.currentTarget, importStatus, async () => {
            const file = el('questionPhoto').files[0], id = openId;
            if (!file || file.size > 6 * 1024 * 1024) throw new Error('选择不超过 6 MiB 的照片');
            if (rows.some(row => row.usePhoto) || processedPhotos.has(file)) throw new Error('已识别这张照片，可直接在下方校对');
            importStatus.textContent = '正在本机识字…';
            if (!localPhoto && hostedOcr) {
                const parts=await requestHostedOcr(file);
                if(id!==openId || file!==el('questionPhoto').files[0])return;
                addRows(parts.length?parts.map(content=>({content})): [{}]);
                if(parts.length)processedPhotos.add(file);
                importStatus.textContent=parts.length?'请核对识别题干和选项。确认归档时只保存校对文字，原图留在本机。'
                    :'没有识别到清晰文字，可对照原图手动填写。';
                return;
            }
            const encoded = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result).split(',')[1]);
                reader.onerror = reject;
                reader.readAsDataURL(file);
            });
            const payload = {data:encoded};
            const result = await invoke(capture, 'ocr', {photo:payload}, true);
            if (id !== openId || file !== el('questionPhoto').files[0]) return;
            photo = {hash:result.photoHash, payload};
            if (result.parts.length) addRows(result.parts.map(content => ({content, usePhoto:true})));
            else addRows([{usePhoto:true}]);
            importStatus.textContent = result.warning || (result.parts.length ? '识别结果已加入草稿，请逐题校对。' : '没有识别到清晰文字，可手动填写。');
        });
        el('questionUsePaste').onclick = () => {
            const input = el('questionPaste');
            if (!input.value.trim()) return;
            try { addRows([{content:input.value}]); input.value = ''; }
            catch (error) { importStatus.textContent = error.message; }
        };
        el('questionExportDraft').onclick = () => {
            try {
                const questions = rowData().map(portableQuestion);
                if (!questions.length) throw new Error('请先加入题干并完成校对');
                const blob = new Blob([JSON.stringify({format:'yantu-question-draft-v1', questions})], {type:'application/json'});
                if (blob.size > 6 * 1024 * 1024) throw new Error('草稿超过 6 MiB，请分批导出');
                const url = URL.createObjectURL(blob), link = document.createElement('a');
                link.href = url; link.download = 'yantu-question-draft.json'; link.click();
                setTimeout(() => URL.revokeObjectURL(url), 60000);
                importStatus.textContent = '已导出校对文字。导入后请按当前工作区重新选择科目和知识点。';
            } catch (error) { importStatus.textContent = error.message; }
        };
        el('questionDraftFile').onchange = async event => {
            const picker = event.currentTarget, file = picker.files[0], id = openId;
            picker.value = '';
            if (!file) return;
            try {
                if (file.size > 6 * 1024 * 1024) throw new Error('草稿文件不能超过 6 MiB');
                const value = JSON.parse(await file.text());
                if (value?.format !== 'yantu-question-draft-v1' || !Array.isArray(value.questions)
                    || value.questions.length < 1 || value.questions.length > 50) throw new Error('无法识别此题干草稿');
                if (id !== openId || editMode) return;
                addRows(value.questions.map(portableQuestion));
                importStatus.textContent = '校对草稿已加入。请选择当前工作区的科目和归档位置。';
            } catch (error) {
                if (id === openId) importStatus.textContent = error instanceof SyntaxError ? '题干草稿不是有效 JSON' : error.message;
            }
        };
        el('questionUseSources').onclick = () => {
            const picked = [...el('questionHistorySources').querySelectorAll('input:checked')];
            try {
                addRows(picked.map(input => {
                    const row = sourceRows.get(input.value);
                    const subject = (state.subjects || []).find(entry => entry.id === (row.subjectId || row.sourceSnapshot?.subjectId)) ||
                        (state.subjects || []).find(entry => (row.path || row.subject || row.sourceSnapshot?.path || '').includes(entry.name));
                    return {...row, ...(subject ? {subjectId:subject.id} : {}), targets:['questionBank']};
                }));
                picked.forEach(input => { input.checked = false; });
            } catch (error) { importStatus.textContent = error.message; }
        };
        el('questionImportCheck').onclick = event => task(event.currentTarget, importStatus, async () => {
            invalidateImport(); await sync();
            const draft = {items:rowData(), ...(photo ? {photoHash:photo.hash} : {})};
            if (localPhoto && el('questionPhoto').files[0] && !photo) throw new Error('请先点击本地识字以核对原图，或移除照片');
            const id = openId, result = await invoke(capture, 'preview', draft);
            if (openId !== id || JSON.stringify(draft.items) !== JSON.stringify(rowData()) || draft.photoHash !== photo?.hash) return;
            pendingImport = {draft, digest:result.digest, requestId:fresh()};
            const labels = {notes:'知识笔记', mistakes:'错题本', questionBank:'题库'};
            for (const item of result.rows) {
                const node = document.createElement('li');
                node.textContent = item.title + ' → ' + item.targets.map(name => labels[name]).join('、') +
                    (item.reused ? '（已在题库，复用）' : '') +
                    (item.similarTitles.length ? '。可能相似：' + item.similarTitles.join('、') + '。请校对后决定是否保留这道题。' : '');
                el('questionImportPreview').append(node);
            }
            importStatus.textContent = result.changes + ' 条记录将写入，确认后保存。';
            importOK.disabled = false;
        });
        importOK.onclick = event => task(event.currentTarget, importStatus, async () => {
            if (!pendingImport) return;
            const id = openId, request = {...pendingImport, confirmation:'CONFIRM_QUESTION_IMPORT',
                ...(photo ? {photo:photo.payload} : {})};
            await sync();
            if (openId !== id || pendingImport?.requestId !== request.requestId) return;
            PrepLocal.accept(await invoke(capture, 'confirm', request, Boolean(photo)));
            if (id === openId) importDialog.close();
            renderBank(); PrepLocal.toast('题目已归档');
        }, () => importDialog.open && Boolean(pendingImport));

        function paperDraft() {
            const f = paperForm.elements;
            return {subjectId:f.subjectId.value, title:f.title.value, count:Number(f.count.value),
                    questionType:f.questionType.value, topic:f.topic.value};
        }
        async function paperDefaults() {
            invalidatePaper();
            const subjectId = paperForm.elements.subjectId.value;
            if (!subjectId) return;
            await sync();
            const answer = await invoke(paper, 'defaults', {subjectId});
            if (paperForm.elements.subjectId.value !== subjectId || !paperDialog.open) return;
            const f = paperForm.elements;
            f.count.value = answer.count; f.topic.value = answer.topic;
            f.questionType.replaceChildren(new Option('全部题型', ''));
            const types = new Set([...answer.questionTypes, ...(answer.questionType ? [answer.questionType] : [])]);
            for (const type of types) f.questionType.append(new Option(type, type));
            f.questionType.value = answer.questionType;
            paperStatus.textContent = answer.basedOn ? '已沿用「' + answer.basedOn + '」的组卷条件。' : '没有同科目历史，默认 10 题。';
        }
        function openPaper() {
            paperForm.reset();
            paperForm.elements.subjectId.innerHTML = subjectOptions('');
            paperForm.elements.topic.innerHTML = '<option value="">全部知识点</option>' + topicOption();
            paperForm.elements.questionType.replaceChildren(new Option('全部题型', ''));
            paperStatus.textContent = '优先避开近 30 天和最近 3 套同科目的题。';
            invalidatePaper(); paperDialog.showModal();
        }
        paperForm.oninput = invalidatePaper;
        paperForm.elements.subjectId.onchange = () => paperDefaults().catch(error => { paperStatus.textContent = error.message; });
        el('questionPaperCancel').onclick = () => paperDialog.close();
        paperDialog.onclose = () => { if (!paperDialog.open) invalidatePaper(); };
        paperForm.onsubmit = event => {
            event.preventDefault();
            task(el('questionPaperCheck'), paperStatus, async () => {
                invalidatePaper(); await sync();
                const draft = paperDraft(), result = await invoke(paper, 'preview', draft);
                if (!paperDialog.open || JSON.stringify(draft) !== JSON.stringify(paperDraft())) return;
                const repeats = new Map(result.recentFill.map(row => [row.bankId, row]));
                for (const item of result.items) {
                    const li = document.createElement('li'), recent = repeats.get(item.bankId);
                    li.textContent = item.title + (recent ? ' · 近期补题，上次使用 ' +
                        (recent.lastUsed ? new Date(recent.lastUsed).toLocaleDateString() : '日期未知') : '');
                    el('questionPaperPreview').append(li);
                }
                paperStatus.textContent = '匹配 ' + result.items.length + ' / ' + draft.count +
                    ' 题，近期补题 ' + result.recentFill.length + ' 道。' +
                    (result.missing ? ' 仍缺 ' + result.missing + ' 道，可按实际题量保存。' : '');
                pendingPaper = result.items.length ? {draft, digest:result.digest, requestId:fresh()} : null;
                paperOK.disabled = !result.items.length;
            });
        };
        paperOK.onclick = event => task(event.currentTarget, paperStatus, async () => {
            if (!pendingPaper) return;
            const request = {...pendingPaper, confirmation:'CONFIRM_QUESTION_PAPER'};
            await sync();
            if (pendingPaper?.requestId !== request.requestId) return;
            PrepLocal.accept(await invoke(paper, 'confirm', request));
            paperDialog.close(); PrepLocal.toast('自动题组已保存');
        }, () => paperDialog.open && Boolean(pendingPaper));
    }
    window.YantuQuestions = {mount};
})();
