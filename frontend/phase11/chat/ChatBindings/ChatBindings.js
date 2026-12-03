import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=d34fac66049c1e2b';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=d34fac66049c1e2b';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=d34fac66049c1e2b';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=d34fac66049c1e2b';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=d34fac66049c1e2b';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=d34fac66049c1e2b';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=d34fac66049c1e2b';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=d34fac66049c1e2b';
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
