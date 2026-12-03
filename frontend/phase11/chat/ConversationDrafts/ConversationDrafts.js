// Drafts belong to an authenticated account and one conversation on this device.
function draftKey(account, conversation) {
  if (!account || !conversation) return null;
  return `phase11:chat-draft:${account}:${conversation}`;
}

export function readConversationDraft(account, conversation) {
  const key = draftKey(account, conversation);
  if (!key) return '';
  try { return localStorage.getItem(key) || ''; }
  catch { return ''; }
}

export function writeConversationDraft(account, conversation, text) {
  const key = draftKey(account, conversation);
  if (!key) return;
  try {
    if (text) localStorage.setItem(key, text.slice(0, 16384));
    else localStorage.removeItem(key);
  } catch { /* Storage restrictions should not prevent sending. */ }
}

export function clearSubmittedDraft(account, conversation, text) {
  if (readConversationDraft(account, conversation) === text)
    writeConversationDraft(account, conversation, '');
}
