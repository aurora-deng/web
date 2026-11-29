import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=2dd6e49eb0414a7e';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=2dd6e49eb0414a7e';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=2dd6e49eb0414a7e';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=2dd6e49eb0414a7e';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=2dd6e49eb0414a7e';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=2dd6e49eb0414a7e';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=2dd6e49eb0414a7e';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=2dd6e49eb0414a7e';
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
