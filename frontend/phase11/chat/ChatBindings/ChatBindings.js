import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=43914d5e2e64ea2c';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=43914d5e2e64ea2c';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=43914d5e2e64ea2c';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=43914d5e2e64ea2c';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=43914d5e2e64ea2c';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=43914d5e2e64ea2c';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=43914d5e2e64ea2c';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=43914d5e2e64ea2c';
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
