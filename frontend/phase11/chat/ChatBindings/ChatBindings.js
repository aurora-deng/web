import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=1fc8b9d200d79382';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=1fc8b9d200d79382';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=1fc8b9d200d79382';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=1fc8b9d200d79382';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=1fc8b9d200d79382';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=1fc8b9d200d79382';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=1fc8b9d200d79382';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=1fc8b9d200d79382';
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
