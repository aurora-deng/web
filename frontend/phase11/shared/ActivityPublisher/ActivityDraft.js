const fields = { body: 4000, destination: 10, visibility: 10, categoryId: 20, mood: 32, tags: 256 };
const allowed = {
  destination: new Set(['profile', 'tree', 'both']),
  visibility: new Set(['friends', 'members', 'followers', 'private']),
};

function draftKey(account, scope) {
  if (!/^[1-9]\d{0,19}$/.test(String(account ?? ''))) throw new Error('登录后可保存本机草稿。');
  return 'nebula:activity-draft:1:' + account + ':' + scope;
}

export function activityDraftValues(form) {
  return Object.fromEntries(Object.entries(fields)
    .map(([name, limit]) => [name, (form.elements[name]?.value || '').slice(0, limit)]));
}

export function attachActivityDraft(form, { account, scope, status, updateAudience, busy }) {
  const bar = document.createElement('div');
  bar.className = 'publisher-draft';
  const action = (label, run) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => {
      if (busy()) return;
      try { status.textContent = run(draftKey(account(), scope)); }
      catch (error) { status.textContent = error.message || '本机草稿暂不可用。'; }
    };
    return button;
  };
  bar.append(action('保存本机草稿', key => {
    const record = activityDraftValues(form);
    if (!record.body.trim()) return '填写正文后可保存草稿。';
    localStorage.setItem(key, JSON.stringify(record));
    return '正文和选项已保存到本机，附件需重新选择。';
  }), action('恢复草稿', key => {
    const raw = localStorage.getItem(key);
    if (!raw) return '没有本机草稿。';
    const record = JSON.parse(raw);
    for (const [name, limit] of Object.entries(fields)) {
      const input = form.elements[name];
      const value = record?.[name];
      if (!input || typeof value !== 'string' || value.length > limit ||
          (allowed[name] && !allowed[name].has(value))) continue;
      if (input.tagName === 'SELECT' && ![...input.options].some(option => option.value === value)) continue;
      input.value = value;
    }
    form.elements.publicConfirmed.checked = false;
    updateAudience();
    return '草稿已恢复。请重新检查发布范围。';
  }), action('删除本机草稿', key => {
    localStorage.removeItem(key);
    return '本机草稿已删除。';
  }));
  form.querySelector('footer')?.before(bar);
  return {
    published(owner, submitted) {
      try {
        const key = draftKey(owner, scope);
        const draft = JSON.parse(localStorage.getItem(key));
        if (draft && Object.keys(fields).every(name => draft[name] === submitted[name]))
          localStorage.removeItem(key);
      } catch {
        // A storage error does not change the confirmed publish result.
      }
    },
  };
}

