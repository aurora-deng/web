import { createChatScope, assertChatAssembly } from '../ChatScope/ChatScope.js?v=1de3743b18d828ed';
import { createChatContext } from '../ChatContext/ChatContext.js?v=1de3743b18d828ed';
import { bindChat } from '../ChatBindings/ChatBindings.js?v=1de3743b18d828ed';
import { createFeedbackController, dependencies as createFeedbackControllerDependencies } from '../FeedbackController/FeedbackController.js?v=1de3743b18d828ed';
import { createConversationController, dependencies as createConversationControllerDependencies } from '../ConversationController/ConversationController.js?v=1de3743b18d828ed';
import { createGroupController, dependencies as createGroupControllerDependencies } from '../GroupController/GroupController.js?v=1de3743b18d828ed';
import { createAttachmentController, dependencies as createAttachmentControllerDependencies } from '../../files/AttachmentController/AttachmentController.js?v=1de3743b18d828ed';
import { createMessageController, dependencies as createMessageControllerDependencies } from '../MessageController/MessageController.js?v=1de3743b18d828ed';
import { createRealtimeController, dependencies as createRealtimeControllerDependencies } from '../RealtimeController/RealtimeController.js?v=1de3743b18d828ed';
import { createContactsController, dependencies as createContactsControllerDependencies } from '../../contacts/ContactsController/ContactsController.js?v=1de3743b18d828ed';
import { createAiController, dependencies as createAiControllerDependencies } from '../../ai/AiController/AiController.js?v=1de3743b18d828ed';
import { createKnowledgeController, dependencies as createKnowledgeControllerDependencies } from '../../knowledge/KnowledgeController/KnowledgeController.js?v=1de3743b18d828ed';
import { watchRecallExpiry } from '../MessageRecall/MessageRecall.js?v=1de3743b18d828ed';
import { mountChatThreads } from '../ChatThreads/ChatThreads.js?v=1de3743b18d828ed';
import { mountChatCalls } from '../ChatCalls/ChatCalls.js?v=1de3743b18d828ed';
import { registerDialog } from '../../shared/DesignSystem/DialogHistory.js?v=1de3743b18d828ed';
import { mountMessageCenter } from '../MessageCenter/MessageCenter.js?v=1de3743b18d828ed';
let active;
/** Composition only: domain controllers own behavior, context owns mutable resources. */
export function startChatApplication() {
  if(active)return active;
  const actions={},context=createChatContext(actions);
  Object.assign(actions,createFeedbackController(createChatScope(context,createFeedbackControllerDependencies)));
  Object.assign(actions,createConversationController(createChatScope(context,createConversationControllerDependencies)));
  Object.assign(actions,createGroupController(createChatScope(context,createGroupControllerDependencies)));
  Object.assign(actions,createAttachmentController(createChatScope(context,createAttachmentControllerDependencies)));
  Object.assign(actions,createMessageController(createChatScope(context,createMessageControllerDependencies)));
  Object.assign(actions,createRealtimeController(createChatScope(context,createRealtimeControllerDependencies)));
  Object.assign(actions,createContactsController(createChatScope(context,createContactsControllerDependencies)));
  Object.assign(actions,createAiController(createChatScope(context,createAiControllerDependencies)));
  Object.assign(actions,createKnowledgeController(createChatScope(context,createKnowledgeControllerDependencies)));
  assertChatAssembly(context,[
    createFeedbackControllerDependencies,createConversationControllerDependencies,
    createGroupControllerDependencies,createAttachmentControllerDependencies,
    createMessageControllerDependencies,createRealtimeControllerDependencies,
    createContactsControllerDependencies,createAiControllerDependencies,createKnowledgeControllerDependencies,
  ]);
  context.types.mountNavigation('chat');
  for (const dialog of document.querySelectorAll('dialog[id]:not(#global-assistant-drawer)')) {
    const kind = ['friend-dialog','search-dialog','member-dialog','chat-thread-dialog'].includes(dialog.id) ? 'sheet' : 'dialog';
    registerDialog(dialog, { kind });
  }
  context.runtime.threads=mountChatThreads(context);
  context.runtime.calls=mountChatCalls(context);
  context.runtime.messageCenter=mountMessageCenter(context);
  watchRecallExpiry(context.elements.messageList,{signal:context.runtime.lifecycle.signal});
  bindChat(context);
  const dispose=()=>{
    if(active?.context!==context)return;
    context.runtime.threads.close();
    context.runtime.messageCenter.dispose();
    context.state.leaving=true;context.runtime.lifecycle.abort();
    actions.stopChatSession();context.messageView.dispose();
    context.state.search.controller?.abort();active=null;
  };
  active={context,dispose};window.addEventListener('pagehide',dispose,{once:true});return active;
}
