import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSubmittedDraft,
  readConversationDraft,
  writeConversationDraft,
} from '../../../frontend/phase11/chat/ConversationDrafts/ConversationDrafts.js';

test('chat drafts survive a conversation switch and stay within the original account', () => {
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  writeConversationDraft('101', '1', 'first');
  writeConversationDraft('101', '2', 'second');
  writeConversationDraft('102', '1', 'separate account');
  assert.equal(readConversationDraft('101', '1'), 'first');
  assert.equal(readConversationDraft('101', '2'), 'second');
  assert.equal(readConversationDraft('102', '1'), 'separate account');
  assert.equal(readConversationDraft(null, '1'), '');

  writeConversationDraft('101', '1', 'changed during upload');
  clearSubmittedDraft('101', '1', 'first');
  assert.equal(readConversationDraft('101', '1'), 'changed during upload');
  clearSubmittedDraft('101', '1', 'changed during upload');
  assert.equal(readConversationDraft('101', '1'), '');
  assert.equal(readConversationDraft('101', '2'), 'second');
});
