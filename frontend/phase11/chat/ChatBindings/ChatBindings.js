import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=ec4918c6311cc950';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=ec4918c6311cc950';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=ec4918c6311cc950';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=ec4918c6311cc950';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=ec4918c6311cc950';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=ec4918c6311cc950';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=ec4918c6311cc950';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=ec4918c6311cc950';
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
