import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=4af1763e8245ea0e';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=4af1763e8245ea0e';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=4af1763e8245ea0e';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=4af1763e8245ea0e';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=4af1763e8245ea0e';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=4af1763e8245ea0e';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=4af1763e8245ea0e';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=4af1763e8245ea0e';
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
