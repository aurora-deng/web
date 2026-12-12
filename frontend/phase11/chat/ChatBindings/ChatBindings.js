import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=e1e72cb8b0c27f60';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=e1e72cb8b0c27f60';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=e1e72cb8b0c27f60';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=e1e72cb8b0c27f60';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=e1e72cb8b0c27f60';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=e1e72cb8b0c27f60';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=e1e72cb8b0c27f60';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=e1e72cb8b0c27f60';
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
