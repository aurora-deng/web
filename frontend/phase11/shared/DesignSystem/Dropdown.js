import { icon } from './Icon.js?v=aaa21dfee9a5e099';

let sequence = 0;
const enhanced = new WeakMap();
const observed = new WeakSet();

// The original input remains the source of form values and change events.
export function enhanceSelect(select, label) {
  if (!select || typeof HTMLElement.prototype.showPopover !== 'function') return () => {};
  if (enhanced.has(select)) return enhanced.get(select);
  const root = document.createElement('span');
  root.className = 'ds-select';
  const trigger = document.createElement('button');
  trigger.className = 'ds-button ds-select-trigger';
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const popover = document.createElement('div');
  popover.id = `ds-select-${++sequence}`;
  popover.className = 'ds-select-popover';
  popover.setAttribute('popover', 'auto');
  trigger.setAttribute('aria-controls', popover.id);
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = '筛选选项';
  search.setAttribute('aria-label', '筛选选项');
  const list = document.createElement('div');
  list.className = 'ds-select-options';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  if (select.multiple) list.setAttribute('aria-multiselectable', 'true');
  popover.append(search, list);
  const validation = document.createElement('small');
  validation.id = popover.id + '-validation';
  validation.className = 'ds-select-validation';
  validation.hidden = true;
  root.append(trigger, popover, validation);
  select.after(root);
  select.dataset.dsSelectSource = '';
  select.hidden = true;

  const isOpen = () => popover.matches(':popover-open');
  function close(focus = false) {
    if (isOpen()) popover.hidePopover();
    if (focus && !trigger.disabled) trigger.focus();
  }

  function render() {
    const query = search.value.trim().toLocaleLowerCase();
    const matches = [...select.options].filter(option => !option.hidden && option.label.toLocaleLowerCase().includes(query));
    list.replaceChildren(...matches.map(option => {
      const row = document.createElement('button');
      row.type = 'button';
      row.tabIndex = -1;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(option.selected));
      row.disabled = option.disabled || Boolean(option.closest('optgroup')?.disabled);
      row.append(document.createTextNode(option.label));
      if (option.selected) row.insertAdjacentHTML('beforeend', icon('check'));
      row.onclick = () => {
        if (select.multiple) option.selected = !option.selected;
        else select.selectedIndex = option.index;
        select.dispatchEvent(new Event('input', { bubbles:true }));
        select.dispatchEvent(new Event('change', { bubbles:true }));
        if (select.multiple) list.querySelectorAll('button')[matches.indexOf(option)]?.focus();
        else close(true);
      };
      return row;
    }));
    if (!matches.length) list.append(document.createTextNode('没有匹配选项'));
  }

  function refresh() {
    trigger.disabled = select.matches(':disabled');
    const chosen = [...select.selectedOptions].map(item => item.label);
    const value = chosen.slice(0,2).join('、') + (chosen.length > 2 ? ` +${chosen.length - 2}` : '');
    const text = document.createElement('span');
    text.textContent = value || '请选择';
    trigger.replaceChildren(text);
    trigger.insertAdjacentHTML('beforeend', icon('chevron'));
    trigger.setAttribute('aria-label', `${label}：${text.textContent}`);
    if (select.validity.valid) {
      trigger.removeAttribute('aria-invalid');
      trigger.removeAttribute('aria-describedby');
      validation.hidden = true;
    }
    if (trigger.disabled) close();
    if (isOpen()) render();
  }

  function open() {
    if (trigger.disabled || isOpen()) return;
    search.value = '';
    search.hidden = select.options.length <= 12;
    render();
    const anchor = trigger.getBoundingClientRect();
    const width = Math.min(innerWidth - 24, Math.max(anchor.width, 200));
    const below = innerHeight - anchor.bottom - 12;
    const above = anchor.top - 12;
    const up = below < 220 && above > below;
    const height = Math.min(320, Math.max(90, (up ? above : below) - 6));
    popover.style.width = `${width}px`;
    popover.style.left = `${Math.min(innerWidth - width - 12, Math.max(12, anchor.right - width))}px`;
    popover.style.top = up ? 'auto' : `${anchor.bottom + 6}px`;
    popover.style.bottom = up ? `${innerHeight - anchor.top + 6}px` : 'auto';
    popover.style.maxHeight = `${height}px`;
    popover.showPopover();
    const initial = search.hidden ? (list.querySelector('[aria-selected=true]:not(:disabled)') || list.querySelector('button:not(:disabled)')) : search;
    initial?.focus();
  }

  const onScroll = event => { if (!popover.contains(event.target)) close(); };
  popover.addEventListener('toggle', () => {
    trigger.setAttribute('aria-expanded', String(isOpen()));
    if (isOpen()) window.addEventListener('scroll', onScroll, true);
    else window.removeEventListener('scroll', onScroll, true);
  });
  trigger.onclick = () => isOpen() ? close() : open();
  trigger.onkeydown = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); open(); }
  };
  search.addEventListener('input', event => { event.stopPropagation(); render(); });
  popover.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.key === 'Tab') { close(); trigger.focus(); return; }
    const rows = [...list.querySelectorAll('button:not(:disabled)')];
    const current = rows.indexOf(document.activeElement);
    const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (delta && rows.length) {
      event.preventDefault();
      rows[current < 0 && delta < 0 ? rows.length - 1 : (current + delta + rows.length) % rows.length].focus();
    } else if (search.hidden && event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey) {
      const target = rows.find(row => row.textContent.trim().toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()));
      if (target) { event.preventDefault(); target.focus(); }
    }
  });
  select.addEventListener('input', refresh);
  select.addEventListener('change', refresh);
  select.addEventListener('invalid', event => {
    event.preventDefault();
    validation.textContent=select.validationMessage;
    validation.hidden=false;
    trigger.setAttribute('aria-invalid','true');
    trigger.setAttribute('aria-describedby',validation.id);
    if (!document.activeElement?.matches('.ds-select-trigger[aria-invalid=true]')) trigger.focus();
  });
  select.form?.addEventListener('reset', () => queueMicrotask(refresh));
  select.closest('dialog')?.addEventListener('close', () => close());
  new MutationObserver(refresh).observe(select, { attributes:true, attributeFilter:['disabled','selected','label','hidden'],
    childList:true, characterData:true, subtree:true });
  refresh();
  enhanced.set(select, refresh);
  return refresh;
}

function enhanceVisibleSelect(select) {
  if (select.hidden || select.dataset.nativeOnly !== undefined || select.closest('[data-select-internal]')) return;
  const label = select.getAttribute('aria-label') || select.labels?.[0]?.firstChild?.textContent?.trim() || '选择';
  enhanceSelect(select, label);
}

export function mountSharedDropdowns(root=document.body) {
  if (!root || observed.has(root)) return;
  observed.add(root);
  root.querySelectorAll('select').forEach(enhanceVisibleSelect);
  new MutationObserver(records=>{
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches('select')) enhanceVisibleSelect(node);
        else node.querySelectorAll('select').forEach(enhanceVisibleSelect);
      }
    }
  }).observe(root,{childList:true,subtree:true});
}

