import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=aaa21dfee9a5e099';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=aaa21dfee9a5e099';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=aaa21dfee9a5e099';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=aaa21dfee9a5e099';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=aaa21dfee9a5e099';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=aaa21dfee9a5e099';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=aaa21dfee9a5e099';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=aaa21dfee9a5e099';
/** Subscription composition only. Domain handlers live beside their ports. */
export function bindChat(context) {
  bindAccount(context);
  bindComposer(context);
  bindAi(context);
  bindContacts(context);
  bindKnowledge(context);
  bindConversation(context);
  bindGroup(context);
  bindDialog(context);
}
