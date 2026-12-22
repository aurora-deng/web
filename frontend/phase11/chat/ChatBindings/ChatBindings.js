import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=a57629ead48a5ad2';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=a57629ead48a5ad2';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=a57629ead48a5ad2';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=a57629ead48a5ad2';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=a57629ead48a5ad2';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=a57629ead48a5ad2';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=a57629ead48a5ad2';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=a57629ead48a5ad2';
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
