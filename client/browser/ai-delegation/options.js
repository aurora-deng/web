import { settings } from './policy.mjs';

const form = document.querySelector('form');
const status = document.querySelector('[role=status]');
document.querySelector('#extensionId').textContent = chrome.runtime.id;
const {binding} = await chrome.storage.local.get('binding');
if (binding) {
  form.elements.origin.value = binding.origin;
  form.elements.providers.value = binding.providers.map(row => row.name + ',' + row.url).join('\n');
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const rows = form.elements.providers.value.split('\n').filter(line => line.trim()).map(line => {
      const comma = line.indexOf(',');
      return {name:line.slice(0, comma), url:line.slice(comma + 1).trim()};
    });
    await chrome.storage.local.set({binding:settings(form.elements.origin.value, rows)});
    form.elements.consent.checked = false;
    status.textContent = '绑定已保存。可在小研中连接扩展。';
  } catch (error) { status.textContent = error.message; }
});
