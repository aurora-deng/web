import { contactsApi } from '../ContactsApi/ContactsApi.js?v=d34fac66049c1e2b';
import { enhanceSelect } from '../../shared/DesignSystem/Dropdown.js?v=d34fac66049c1e2b';

export function mountMessagePrivacy(section, api) {
  const form = section.querySelector('form');
  const select = form.elements.audience;
  const refreshSelect = enhanceSelect(select, '允许谁给我发私信');
  const save = form.querySelector('button');
  const status = section.querySelector('[role=status]');
  let account;
  let pending;
  const busy = value => { select.disabled = value; save.disabled = value; };

  async function load() {
    pending?.abort();
    busy(true);
    if (!section.open || !account) return;
    const request = new AbortController();
    pending = request;
    status.textContent = '正在读取私信权限…';
    try {
      const { audience } = await api.request(contactsApi.getMeDirectMessagePrivacy({}), { signal: request.signal });
      if (request.signal.aborted) return;
      if (![...select.options].some(option => option.value === audience)) throw new Error('暂时无法读取私信权限。');
      select.value = audience;
      refreshSelect();
      status.textContent = '';
      busy(false);
    } catch (error) {
      if (!request.signal.aborted) status.textContent = error.message;
    }
  }

  section.addEventListener('toggle', load);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled || !account || !section.open) return;
    const value = select.value;
    busy(true);
    pending?.abort();
    const request = new AbortController();
    pending = request;
    try {
      await api.request(contactsApi.patchMeDirectMessagePrivacy({}), {
        data: { audience: value }, signal: request.signal,
      });
      if (!request.signal.aborted) status.textContent = '私信权限已保存。';
    } catch (error) {
      if (!request.signal.aborted) status.textContent = error.message;
    } finally {
      if (!request.signal.aborted) busy(false);
    }
  });
  return id => {
    if (account === id && section.hidden === !id) return;
    account = id;
    section.hidden = !account;
    if (!account) section.open = false;
    select.value = '';
    refreshSelect();
    status.textContent = '';
    void load();
  };
}
