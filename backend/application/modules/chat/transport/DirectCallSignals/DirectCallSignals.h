#pragma once

#include "backend/application/modules/shared/domain/IdentityTypes/IdentityTypes.h"
#include "backend/application/modules/chat/domain/DirectCallMedia/DirectCallMedia.h"
#include "backend/application/runtime/BoundedExecutor/BoundedExecutor.h"

#include <chrono>
#include <mutex>
#include <string>
#include <unordered_map>

class WebSocketDispatcher;
struct WsMessageContext;

namespace webserver::phase11 { class ChatService; }

namespace webserver::phase11::transport {

// Each call is local to one server process. Signaling never enters chat history.
class DirectCallSignals final
{
public:
    DirectCallSignals(ChatService &chat, DatabaseExecutor &executor)
        : chat_(chat), executor_(executor) {}
    void registerHandlers(WebSocketDispatcher &dispatcher);

private:
    using Clock = std::chrono::steady_clock;
    enum class Phase { Ringing, Accepted, Offered, Connected };
    struct Call
    {
        std::string id;
        UserId caller;
        UserId callee;
        std::string callerTab;
        std::string calleeTab;
        Phase phase;
        DirectCallKind kind;
        Clock::time_point callerExpires;
        Clock::time_point calleeExpires;
    };

    void handle(WsMessageContext &context);
    ChatService &chat_;
    DatabaseExecutor &executor_;
    std::mutex mutex_;
    std::unordered_map<ConversationId, Call> calls_;
};

}
