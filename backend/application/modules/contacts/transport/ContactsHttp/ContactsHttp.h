#pragma once
#include "backend/application/modules/shared/transport/BusinessHttpExecutor/BusinessHttpExecutor.h"
#include "backend/application/modules/contacts/ports/ISocialBusiness/ISocialBusiness.h"
#include "backend/application/modules/contacts/ports/IFollowRepository/IFollowRepository.h"
class Router;
class WebSocketSessionManager;
namespace webserver::phase11::transport {
/** Contacts endpoints depend only on their domain business port. */
class ContactsHttp final:private BusinessHttpExecutor {
public:
    ContactsHttp(Phase11AuthHttp &auth, ISocialBusiness &business, DatabaseExecutor &executor,
                 WebSocketSessionManager &sockets, std::function<void()> committed = {},
                 IFollowRepository *follows = nullptr)
        : BusinessHttpExecutor(auth, executor, std::move(committed)), social_(business),
          webSockets_(sockets), follows_(follows) {}
    void registerRoutes(Router &router);
private:
    ISocialBusiness &social_;
    WebSocketSessionManager &webSockets_;
    IFollowRepository *follows_;
};
}
