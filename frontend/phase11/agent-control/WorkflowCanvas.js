"use strict";

// A small, dependency-free workflow editor. Drafts are stored locally until
// the durable workflow endpoint is available. Its output follows the
// WorkflowGraph/DagExecutor shape used by the backend.
(function () {
  const NODE_TYPES = [
    { type: "browser.open", label: "打开浏览器", effect: "read", color: "cyan", defaults: { url: "https://www.zhipin.com/" } },
    { type: "browser.login_status", label: "检查登录", effect: "read", color: "cyan", defaults: {} },
    { type: "boss.collect_jobs", label: "读取岗位", effect: "read", color: "blue", defaults: { limit: 20, keywords: [] } },
    { type: "boss.parse_jd", label: "解析岗位要求", effect: "read", color: "blue", defaults: { jobId: "" } },
    { type: "resume.match", label: "匹配简历", effect: "read", color: "purple", defaults: { resumeId: "", jobId: "" } },
    { type: "boss.draft_message", label: "生成沟通草稿", effect: "proposal", color: "purple", defaults: { jobId: "", resumeId: "" } },
    { type: "human.confirm", label: "人工确认", effect: "external", color: "yellow", defaults: { reason: "确认岗位、简历和消息" } },
    { type: "boss.submit_application", label: "投递申请", effect: "external", color: "red", defaults: { jobId: "", resumeId: "", message: "" } },
    { type: "boss.verify_receipt", label: "核验回执", effect: "read", color: "green", defaults: { jobId: "" } },
    { type: "observe.record", label: "记录调用轨迹", effect: "read", color: "green", defaults: { operation: "boss.workflow" } },
    { type: "agent.skill", label: "调用只读技能", effect: "read", color: "blue", defaults: { skillId: "fleet.fleet.overview", parameters: { entity: "tasks", limit: 16 } } },
    { type: "embody.coordinate", label: "具身协作模拟", effect: "read", color: "purple", defaults: { frameState: "unknown", approved: false } },
  ];
  const byType = new Map(NODE_TYPES.map((item) => [item.type, item]));
  const STORAGE = "nebula.agent-control.workflow.v1";
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const parameterBytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
  const nodeId = (type, index) => type.replace(/[^a-z0-9]+/gi, "-") + "-" + index;

  function starter() {
    const types = ["browser.open", "browser.login_status", "boss.collect_jobs", "boss.parse_jd", "resume.match", "boss.draft_message", "human.confirm", "boss.submit_application", "boss.verify_receipt", "observe.record"];
    const nodes = types.map((type, index) => ({ id: nodeId(type, index + 1), type, label: byType.get(type).label, x: 32 + (index % 3) * 220, y: 28 + Math.floor(index / 3) * 138, parameters: clone(byType.get(type).defaults) }));
    return { schemaVersion: 1, name: "boss.application.v1", revision: "draft-1", nodes, edges: nodes.slice(1).map((item, index) => ({ from: nodes[index].id, to: item.id })) };
  }

  function sanitize(definition) {
    if (!definition || !Array.isArray(definition.nodes) || !Array.isArray(definition.edges)) throw new Error("草稿缺少节点或连线");
    if (definition.schemaVersion !== undefined && definition.schemaVersion !== 1) throw new Error("草稿版本尚不支持，原内容仍保留");
    const sourceNodes = definition.nodes, sourceEdges = definition.edges;
    if (sourceNodes.length > 64 || sourceEdges.length > 128) throw new Error("草稿最多支持 64 个节点和 128 条连线");
    const ids = new Set();
    const nodes = sourceNodes.map((node) => {
      const spec = byType.get(node?.type);
      if (!spec) throw new Error("草稿含有尚不支持的节点类型");
      if (typeof node?.id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(node.id) || ids.has(node.id)) throw new Error("节点标识无效或重复");
      ids.add(node.id);
      const parameters = node.parameters === undefined ? clone(spec.defaults) : node.parameters;
      if (!parameters || typeof parameters !== "object" || Array.isArray(parameters) || parameterBytes(parameters) > 16384) throw new Error("节点参数须为不超过 16 KB 的 JSON 对象");
      return {
        id: node.id,
        type: spec.type,
        label: String(node?.label || spec.label).slice(0, 80),
        x: Number.isFinite(node?.x) ? Math.max(0, Math.min(1600, node.x)) : 32,
        y: Number.isFinite(node?.y) ? Math.max(0, Math.min(1200, node.y)) : 32,
        parameters: clone(parameters),
      };
    });
    const pairs = new Set(), adjacency = new Map(nodes.map(node => [node.id, []]));
    const edges = sourceEdges.map(edge => {
      if (!ids.has(edge?.from) || !ids.has(edge?.to) || edge.from === edge.to) throw new Error("连线指向不存在的节点或自身");
      const pair = edge.from + ":" + edge.to;
      if (pairs.has(pair)) throw new Error("草稿含有重复连线");
      pairs.add(pair);adjacency.get(edge.from).push(edge.to);return { from: edge.from, to: edge.to };
    });
    const visiting = new Set(), visited = new Set();
    function visit(id) {
      if (visiting.has(id)) throw new Error("连线形成了循环，请改为单向流程");
      if (visited.has(id)) return;
      visiting.add(id);adjacency.get(id).forEach(visit);visiting.delete(id);visited.add(id);
    }
    nodes.forEach(node => visit(node.id));
    return { schemaVersion: 1, name: String(definition?.name || "boss.application.v1").slice(0, 96), revision: String(definition?.revision || "draft-1").slice(0, 64), nodes, edges };
  }

  function mount(root, { owner, onChange = () => {} } = {}) {
    if (!root) throw new Error("workflow canvas root is required");
    if(typeof owner!=="string"||!/^[1-9][0-9]{0,19}$/.test(owner))throw new Error("workflow account is required");
    const storageKey=STORAGE+":"+owner;
    let definition, originalDraft = "", loadProblem = "";
    try { originalDraft = localStorage.getItem(storageKey) || ""; definition = originalDraft ? sanitize(JSON.parse(originalDraft)) : starter(); }
    catch { definition = starter(); loadProblem = "原草稿无法读取，已保留原内容；可先复制留存，再重置模板"; }
    let selected = definition.nodes[0]?.id || "";
    let linking = false;
    let drag = null;
    const cards = new Map();let edgeLayer;
    root.innerHTML = "";
    root.classList.add("workflow-editor");
    const toolbar = document.createElement("div"); toolbar.className = "workflow-toolbar";
    const palette = document.createElement("select"); palette.className = "workflow-node-picker"; palette.append(new Option("添加节点…", ""));
    NODE_TYPES.forEach((spec) => palette.append(new Option(spec.label + " · " + spec.type, spec.type)));
    const add = document.createElement("button"); add.type = "button"; add.className = "secondary"; add.textContent = "添加";
    const link = document.createElement("button"); link.type = "button"; link.className = "secondary"; link.textContent = "连接节点";
    const reset = document.createElement("button"); reset.type = "button"; reset.className = "secondary"; reset.textContent = "重置为模板";
    const exportButton = document.createElement("button"); exportButton.type = "button"; exportButton.className = "secondary"; exportButton.textContent = "复制定义";
    const status = document.createElement("span"); status.className = "workflow-status"; status.textContent = "本机草稿";
    toolbar.append(palette, add, link, reset, exportButton, status);
    const body = document.createElement("div"); body.className = "workflow-editor-body";
    const canvas = document.createElement("div"); canvas.className = "workflow-canvas"; canvas.setAttribute("role", "application"); canvas.setAttribute("aria-label", "工作流节点画布");
    const inspector = document.createElement("aside"); inspector.className = "workflow-inspector";
    body.append(canvas, inspector); root.append(toolbar, body);

    function emit() {
      // Keep live node identities: input handlers and pointer capture reference them.
      if (loadProblem) { status.textContent = loadProblem; return; }
      let saved=true;try{localStorage.setItem(storageKey, JSON.stringify(definition));}catch{saved=false;}
      status.textContent = definition.nodes.length + " 个节点 · " + definition.edges.length + " 条连线 · "+(saved?"本机草稿":"无法保存，请复制定义留存");
      onChange(clone(definition));
    }
    function selectNode(id) { selected = id;cards.forEach((card,key)=>card.classList.toggle("selected",key===id));renderInspector(); }
    function addNode() {
      const spec = byType.get(palette.value); if (!spec) return;
      if (definition.nodes.length >= 64) { status.textContent = "已达到 64 个节点上限，请先删除不需要的节点";return; }
      let index = definition.nodes.length + 1;
      while (definition.nodes.some(node => node.id === nodeId(spec.type,index))) ++index;
      const node = { id: nodeId(spec.type, index), type: spec.type, label: spec.label, x: 40 + (index % 4) * 210, y: Math.min(1200,40 + Math.floor(index / 4) * 128), parameters: clone(spec.defaults) };
      definition.nodes.push(node); selected = node.id; palette.value = ""; emit(); render();
    }
    function toggleLink() { linking = !linking; link.classList.toggle("active", linking); link.textContent = linking ? "选择目标节点" : "连接节点"; }
    function connectTo(id) {
      if (!linking || !selected || selected === id) return;
      if (!definition.edges.some((edge) => edge.from === selected && edge.to === id)) {
        const edges = [...definition.edges,{ from: selected, to: id }];
        try { sanitize({...definition,edges}); } catch(error) { status.textContent=error.message;return; }
        definition.edges=edges;
      }
      linking = false; link.classList.remove("active"); link.textContent = "连接节点"; emit(); render();
    }
    function renderInspector() {
      inspector.replaceChildren();
      const node = definition.nodes.find((item) => item.id === selected);
      if (!node) { inspector.textContent = "选择节点查看参数"; return; }
      const spec = byType.get(node.type); const title = document.createElement("h3"); title.textContent = spec.label;
      const meta = document.createElement("p"); meta.className = "workflow-muted"; meta.textContent = node.type + " · " + spec.effect;
      const label = document.createElement("label"); label.textContent = "节点名称"; const name = document.createElement("input"); name.value = node.label; name.maxLength = 80; name.addEventListener("input", () => { node.label = name.value;cards.get(node.id).querySelector("strong").textContent=node.label;emit(); }); label.append(name);
      const paramLabel = document.createElement("label"); paramLabel.textContent = "参数 JSON"; const params = document.createElement("textarea"); params.rows = 11; params.value = JSON.stringify(node.parameters, null, 2);
      const paramError=document.createElement("p");paramError.className="workflow-field-error";paramError.setAttribute("role","status");
      params.addEventListener("change", () => { try { const value = JSON.parse(params.value);if (!value || typeof value !== "object" || Array.isArray(value) || parameterBytes(value)>16384) throw new Error();node.parameters = value;params.removeAttribute("aria-invalid");paramError.textContent="";emit(); } catch { params.setAttribute("aria-invalid","true");paramError.textContent="参数格式无效，请填写不超过 16 KB 的 JSON 对象；原参数仍保留"; } }); paramLabel.append(params,paramError);
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "danger"; remove.textContent = "删除节点"; remove.addEventListener("click", () => { definition.nodes = definition.nodes.filter((item) => item.id !== node.id); definition.edges = definition.edges.filter((edge) => edge.from !== node.id && edge.to !== node.id); selected = definition.nodes[0]?.id || ""; emit(); render(); });
      inspector.append(title, meta, label, paramLabel, remove);
    }
    function updateEdges() {
      definition.edges.forEach((edge,index)=>{const from=definition.nodes.find(node=>node.id===edge.from),to=definition.nodes.find(node=>node.id===edge.to),a=cards.get(edge.from),b=cards.get(edge.to),line=edgeLayer.children[index];if(!from||!to||!line)return;
        line.setAttribute("x1",from.x+(a?.offsetWidth||176));line.setAttribute("y1",from.y+(a?.offsetHeight||76)/2);line.setAttribute("x2",to.x);line.setAttribute("y2",to.y+(b?.offsetHeight||76)/2);
      });
      edgeLayer.style.width=Math.max(900,...definition.nodes.map(node=>node.x+240))+"px";edgeLayer.style.height=Math.max(640,...definition.nodes.map(node=>node.y+160))+"px";
    }
    function render() {
      canvas.replaceChildren();cards.clear();
      edgeLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg"); edgeLayer.classList.add("workflow-edges");
      definition.edges.forEach(() => { const line = document.createElementNS("http://www.w3.org/2000/svg", "line");line.classList.add("workflow-edge");edgeLayer.append(line); });
      canvas.append(edgeLayer);
      definition.nodes.forEach((node) => {
        const spec = byType.get(node.type); const card = document.createElement("article"); card.className = "workflow-node workflow-node-" + spec.color + (node.id === selected ? " selected" : ""); card.style.left = node.x + "px"; card.style.top = node.y + "px"; card.tabIndex = 0; card.dataset.nodeId = node.id;
        card.innerHTML = "<strong></strong><small></small><span class=workflow-node-grip>⠿</span>"; card.querySelector("strong").textContent = node.label; card.querySelector("small").textContent = node.type;
        card.addEventListener("click", (event) => { event.stopPropagation(); if (linking) connectTo(node.id); else selectNode(node.id); });
        card.addEventListener("pointerdown", (event) => { if (linking || event.button!==0 || event.isPrimary===false) return;selectNode(node.id);drag = { node, pointerId:event.pointerId,x: event.clientX, y: event.clientY };card.setPointerCapture(event.pointerId); });
        card.addEventListener("pointermove", (event) => { if (!drag || drag.node !== node || drag.pointerId!==event.pointerId) return;node.x = Math.max(8,Math.min(1600,node.x + event.clientX - drag.x));node.y = Math.max(8,Math.min(1200,node.y + event.clientY - drag.y));drag.x = event.clientX;drag.y = event.clientY;card.style.left = node.x + "px";card.style.top = node.y + "px";updateEdges(); });
        const finishDrag=()=>{if(drag?.node===node){drag=null;emit();}};
        card.addEventListener("pointerup",finishDrag);card.addEventListener("pointercancel",finishDrag);card.addEventListener("lostpointercapture",finishDrag);
        cards.set(node.id,card);canvas.append(card);
      });
      updateEdges();renderInspector();canvas.inert=Boolean(loadProblem);inspector.inert=Boolean(loadProblem);add.disabled=Boolean(loadProblem);link.disabled=Boolean(loadProblem);
    }
    canvas.addEventListener("click", () => { if (linking) toggleLink(); });
    add.addEventListener("click", addNode); link.addEventListener("click", toggleLink);
    reset.addEventListener("click", () => { if(!confirm("重置会替换当前账号的本机工作流草稿。需要留存时，请先复制定义。确定重置？"))return;loadProblem="";originalDraft="";definition = starter(); selected = definition.nodes[0]?.id || ""; emit(); render(); });
    exportButton.addEventListener("click", async () => { try { await navigator.clipboard.writeText(loadProblem&&originalDraft?originalDraft:JSON.stringify(definition, null, 2)); status.textContent = "定义已复制"; } catch { status.textContent = "剪贴板暂不可用"; } });
    emit(); render();
    return { getDefinition: () => clone(definition), setNodeState(id,state) { if(!['running','success','failed','cancelled','awaiting_confirmation'].includes(state))return;const card=cards.get(id);if(card){card.dataset.executionState=state;card.setAttribute('aria-description',state);} }, setDefinition(value) { if(loadProblem)return false;let next;try{next=sanitize(value);}catch(error){status.textContent=error.message;return false;}definition=next;selected = definition.nodes[0]?.id || "";emit();render();return true; } };
  }
  globalThis.NebulaWorkflowCanvas = { mount, nodeTypes: NODE_TYPES.map(clone) };
})();
