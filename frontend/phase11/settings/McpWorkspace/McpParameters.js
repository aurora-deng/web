function field(container, name, labelText, type, value, constraints = {}) {
  const label = document.createElement('label');
  label.textContent = labelText;
  const input = document.createElement('input');
  input.name = name;
  input.type = type;
  Object.assign(input, constraints);
  if (type === 'checkbox') input.checked = value;
  else input.value = value;
  label.append(input);
  container.append(label);
  return input;
}

function matlabForm(form, initial) {
  const coefficients = field(form, 'coefficients', '多项式系数（最高次在前，用逗号分隔）', 'text',
    initial?.coefficients?.join(', ') ?? '1, -3, 2', { required: true, maxLength: 200 });
  const endpoint = { required: true, step: 'any', min: -1_000_000, max: 1_000_000 };
  const minimum = field(form, 'x_min', '取样起点', 'number', initial?.x_min ?? -5, endpoint);
  const maximum = field(form, 'x_max', '取样终点', 'number', initial?.x_max ?? 5, endpoint);
  const samples = field(form, 'samples', '取样点数', 'number', initial?.samples ?? 101,
    { required: true, min: 2, max: 501 });
  const plot = field(form, 'plot', '生成 PNG 图像', 'checkbox', initial?.plot ?? true);
  return () => {
    const numbers = coefficients.value.split(/[,，]/).map(value => value.trim());
    if (numbers.length < 2 || numbers.length > 8 ||
        numbers.some(value => !value || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > 1_000_000)) {
      throw new Error('请填写 2 至 8 个绝对值不超过 100 万的数字系数。');
    }
    if (Number(numbers[0]) === 0 || minimum.valueAsNumber >= maximum.valueAsNumber) {
      throw new Error('首项系数须非零，取样终点须大于起点。');
    }
    if (maximum.valueAsNumber - minimum.valueAsNumber > 10_000) {
      throw new Error('取样区间长度不能超过 10000。');
    }
    return {
      coefficients: numbers.map(Number),
      x_min: minimum.valueAsNumber,
      x_max: maximum.valueAsNumber,
      samples: samples.valueAsNumber,
      plot: plot.checked,
    };
  };
}

function publicPageForm(form, initial) {
  const url = field(form, 'url', '公开页面 HTTPS 地址', 'url', initial?.url ?? '',
    { required: true, maxLength: 2048 });
  const host = field(form, 'approvedHost', '获准的精确域名', 'text', initial?.approvedHost ?? '',
    { required: true, maxLength: 253 });
  const approved = field(form, 'acknowledged', '已核对站点条款和使用许可', 'checkbox',
    initial?.acknowledged ?? false, { required: true });
  const scrapling = field(form, 'scrapling', '使用已配置的 Scrapling 解析', 'checkbox',
    initial?.engine === 'scrapling');
  return () => {
    const address = new URL(url.value);
    if (address.protocol !== 'https:' || address.hostname !== host.value.trim().toLowerCase()) {
      throw new Error('填写 HTTPS 地址及与其完全一致的域名。');
    }
    return {
      url: url.value,
      approvedHost: host.value.trim().toLowerCase(),
      acknowledged: approved.checked,
      engine: scrapling.checked ? 'scrapling' : 'builtin',
    };
  };
}

export function mcpParameters(serverId, toolName, initial) {
  const form = document.createElement('form');
  form.className = 'mcp-parameters';
  form.addEventListener('submit', event => event.preventDefault());
  let parse;
  if (serverId === 'matlab' && toolName === 'polynomial') parse = matlabForm(form, initial);
  else if (serverId === 'public-page' && toolName === 'collect_public_page') parse = publicPageForm(form, initial);
  else if (serverId === 'browser-inspection' && toolName === 'inspect_page') {
    const path = field(form, 'path', 'Windows 18090 页面路径', 'text', initial?.path ?? '/phase11/',
      { required:true, maxLength:200 });
    parse = () => ({path:path.value.trim()});
  }
  else if (serverId === 'documents' && toolName === 'list_documents') parse = () => ({});
  else if (serverId === 'documents' && toolName === 'read_document') {
    const name = field(form, 'name', '资料文件名', 'text', initial?.name ?? '', { required: true, maxLength: 180 });
    parse = () => ({ name: name.value });
  } else if (serverId === 'office' && toolName === 'create_docx') {
    const title = field(form, 'title', '文档标题', 'text', initial?.title ?? '', { required: true, maxLength: 160 });
    const label = document.createElement('label');
    label.textContent = '正文（空行分隔段落）';
    const body = document.createElement('textarea');
    body.rows = 7;
    body.required = true;
    body.maxLength = 10000;
    body.value = initial?.paragraphs?.join('\n\n') ?? '';
    label.append(body);
    form.append(label);
    parse = () => ({ title: title.value, paragraphs: body.value.split(/\n\s*\n/).map(line => line.trim()).filter(Boolean) });
  }
  else {
    const label = document.createElement('label');
    const workbook = serverId === 'office' && toolName === 'create_xlsx';
    label.textContent = workbook ? '工作表名称及各行内容（JSON）' : '工具参数（JSON）';
    const input = document.createElement('textarea');
    input.rows = 5;
    input.maxLength = 32768;
    input.spellcheck = false;
    input.value = JSON.stringify(initial ?? (workbook ? { title: '进度', rows: [['事项','状态']] } : {}), null, 2);
    label.append(input);
    form.append(label);
    parse = () => {
      let args;
      try { args = JSON.parse(input.value); }
      catch { throw new Error('参数不是有效的 JSON 对象。'); }
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        throw new Error('请填写一个 JSON 对象。');
      }
      return args;
    };
  }
  return {
    form,
    read() { return form.reportValidity() ? parse() : null; },
    issue() {
      try { if(form.checkValidity&&!form.checkValidity())return '请补齐符合范围的必填参数。';parse();return ''; }
      catch(error) { return error.message; }
    },
  };
}
