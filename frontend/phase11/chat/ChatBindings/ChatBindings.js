import { bindAccount } from '../../accounts/AccountBindings/AccountBindings.js?v=b027d982e87f8a43';
import { bindComposer } from '../ComposerBindings/ComposerBindings.js?v=b027d982e87f8a43';
import { bindAi } from '../../ai/AiBindings/AiBindings.js?v=b027d982e87f8a43';
import { bindContacts } from '../../contacts/ContactsBindings/ContactsBindings.js?v=b027d982e87f8a43';
import { bindKnowledge } from '../../knowledge/KnowledgeBindings/KnowledgeBindings.js?v=b027d982e87f8a43';
import { bindConversation } from '../ConversationBindings/ConversationBindings.js?v=b027d982e87f8a43';
import { bindGroup } from '../GroupBindings/GroupBindings.js?v=b027d982e87f8a43';
import { bindDialog } from '../DialogBindings/DialogBindings.js?v=b027d982e87f8a43';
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
