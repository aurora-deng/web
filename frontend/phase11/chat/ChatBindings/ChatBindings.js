import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=74eb42af2b9b3227';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=74eb42af2b9b3227';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=74eb42af2b9b3227';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=74eb42af2b9b3227';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=74eb42af2b9b3227';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=74eb42af2b9b3227';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=74eb42af2b9b3227';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=74eb42af2b9b3227';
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
