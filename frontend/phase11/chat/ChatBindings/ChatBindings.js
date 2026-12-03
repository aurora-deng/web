import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=8d89f246b703d393';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=8d89f246b703d393';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=8d89f246b703d393';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=8d89f246b703d393';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=8d89f246b703d393';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=8d89f246b703d393';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=8d89f246b703d393';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=8d89f246b703d393';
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
