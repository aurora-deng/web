#pragma once
#include "backend/application/modules/shared/transport/BusinessHttpExecutor/BusinessHttpExecutor.h"
#include "backend/application/modules/chat/ports/IChatBusiness/IChatBusiness.h"
#include "backend/application/runtime/UserRecoveryBudget/UserRecoveryBudget.h"
class Router;
class WebSocketSessionManager;
namespace webserver::phase11::transport {
/** MessageHistory endpoints depend only on their domain business port. */
class MessageHistoryHttp final:private BusinessHttpExecutor {
public:
    using SendThreadReply = std::function<AppendMessageResult(UserId,ConversationId,MessageId,std::string,std::string,TimePoint)>;
    MessageHistoryHttp(Phase11AuthHttp &auth,IChatBusiness &business,DatabaseExecutor &executor,
                       std::function<void()> committed={},SendThreadReply sendThreadReply={})
        :BusinessHttpExecutor(auth,executor,std::move(committed)),chat_(business),sendThreadReply_(std::move(sendThreadReply)){}
    void registerRoutes(Router &router);
private:
    IChatBusiness &chat_;
    SendThreadReply sendThreadReply_;
    UserRecoveryBudget historyBudget_;
};
}
