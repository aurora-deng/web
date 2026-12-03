#pragma once
#include "backend/application/modules/chat/ports/IConversationRepository/IConversationRepository.h"
#include "backend/application/modules/shared/ports/IDatabase/IDatabase.h"
#include "backend/application/modules/chat/ports/IMessageRepository/IMessageRepository.h"
#include "backend/application/modules/messaging/ports/IOutboxRepository/IOutboxRepository.h"
#include "backend/application/modules/accounts/ports/IUserRepository/IUserRepository.h"
#include "backend/application/modules/chat/transport/ChatWorkspaceHttp/ChatWorkspaceHttp.h"
namespace webserver::chat {
    /** Domain composition root: drivers are injected, neither routes nor main duplicate use-case rules. */
    class ChatWorkspaceModule final {
        public:
        ChatWorkspaceModule(phase11::transport::Phase11AuthHttp& auth,
        phase11::DatabaseExecutor& executor, IDatabase& db, IUserRepository& users,
        IConversationRepository& conversations, IMessageRepository& messages,
        IOutboxRepository& outbox, IWorkspaceRepository& workspace, std::function<void()> committed,
        phase11::ChatService *calls = nullptr)
        : service_(db,users,conversations,messages,outbox,workspace),
        http_(auth,executor,service_,std::move(committed),calls) {
        }
        void registerRoutes(Router& router) {
            http_.registerRoutes(router);
        }
        private:
        ChatWorkspaceService service_;
        ChatWorkspaceHttp http_;
    };
}
