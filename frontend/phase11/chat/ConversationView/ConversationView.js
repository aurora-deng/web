export function mergeConversationView(current, next) {
  if (!next || String(current?.conversationId || next.conversationId) !== String(next.conversationId)) return current;
  if (current && BigInt(current.revision) >= BigInt(next.revision)) return current;
  return next;
}
