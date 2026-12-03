import { contactsApi } from '../ContactsApi/ContactsApi.js?v=140e684974d82ee4';

export function createFollowContacts({ $, request, account, reloadFriends }) {
  const list = $('#follow-list');
  const more = $('#follow-more');
  const status = $('#follow-status');
  let version = 0;
  let cursor = '0';

  function row(contact) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'item-copy';
    const name = document.createElement('strong');
    name.textContent = contact.displayName;
    const info = document.createElement('small');
    const relationship = contact.following && contact.follower
      ? '互相关注' : contact.following ? '已关注' : '关注了你';
    info.textContent = '@' + contact.username + ' · ' + relationship;
    label.append(name, info);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mini-button';
    button.textContent = contact.following ? '取消关注' : '回关';
    button.addEventListener('click', () => write(contact.id, !contact.following, button));
    item.append(label, button);
    return item;
  }

  async function load(append = false) {
    const active = account();
    const current = ++version;
    if (!active) return;
    if (!append) {
      cursor = '0';
      list.replaceChildren();
    }
    more.hidden = true;
    status.textContent = '正在加载关注关系…';
    try {
      const { items, nextCursor } = await request(contactsApi.getFollows({}, 'after=' + cursor));
      if (current !== version || account() !== active) return;
      list.append(...items.map(row));
      cursor = nextCursor;
      more.hidden = cursor === '0';
      status.textContent = list.childElementCount ? '' : '还没有关注关系。';
    } catch (error) {
      if (current !== version || account() !== active) return;
      more.hidden = !append;
      status.textContent = error.message;
    }
  }

  async function write(id, follow, button, form) {
    const active = account();
    if (!active) return;
    button.disabled = true;
    try {
      await request(follow ? contactsApi.postFollowsId({ id }) : contactsApi.deleteFollowsId({ id }));
      if (account() !== active) return;
      form?.reset();
      await reloadFriends();
    } catch (error) {
      if (account() === active) status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  return {
    load,
    loadMore: () => load(true),
    submit(event) {
      event.preventDefault();
      const form = event.currentTarget;
      return write(new FormData(form).get('userId'), true, form.querySelector('button'), form);
    },
  };
}
