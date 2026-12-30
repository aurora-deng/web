import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=1474e7a552157b3a';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=1474e7a552157b3a';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=1474e7a552157b3a';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=1474e7a552157b3a';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=1474e7a552157b3a';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=1474e7a552157b3a';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=1474e7a552157b3a';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=1474e7a552157b3a';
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
