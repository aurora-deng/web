import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=edf5e0c46f95b509';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=edf5e0c46f95b509';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=edf5e0c46f95b509';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=edf5e0c46f95b509';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=edf5e0c46f95b509';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=edf5e0c46f95b509';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=edf5e0c46f95b509';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=edf5e0c46f95b509';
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
