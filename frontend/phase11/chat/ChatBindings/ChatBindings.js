import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=17feb698eaffa78a';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=17feb698eaffa78a';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=17feb698eaffa78a';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=17feb698eaffa78a';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=17feb698eaffa78a';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=17feb698eaffa78a';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=17feb698eaffa78a';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=17feb698eaffa78a';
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
