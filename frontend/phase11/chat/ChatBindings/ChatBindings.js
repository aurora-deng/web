import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=140e684974d82ee4';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=140e684974d82ee4';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=140e684974d82ee4';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=140e684974d82ee4';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=140e684974d82ee4';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=140e684974d82ee4';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=140e684974d82ee4';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=140e684974d82ee4';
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
