import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=19378cc96c58ecd8';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=19378cc96c58ecd8';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=19378cc96c58ecd8';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=19378cc96c58ecd8';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=19378cc96c58ecd8';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=19378cc96c58ecd8';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=19378cc96c58ecd8';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=19378cc96c58ecd8';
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
