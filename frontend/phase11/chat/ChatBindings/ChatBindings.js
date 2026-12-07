import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=7880b04b366674dc';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=7880b04b366674dc';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=7880b04b366674dc';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=7880b04b366674dc';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=7880b04b366674dc';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=7880b04b366674dc';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=7880b04b366674dc';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=7880b04b366674dc';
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
