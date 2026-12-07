#pragma once
#include "backend/application/modules/accounts/ports/IAccountPreferences/IAccountPreferences.h"
#include "backend/application/modules/shared/transport/BusinessHttp/BusinessHttp.h"
namespace webserver::function3 {
class AccountPreferencesHttp final {
public:
    AccountPreferencesHttp(phase11::transport::Phase11AuthHttp& auth,phase11::DatabaseExecutor& executor,phase11::IAccountPreferences& preferences)
        :auth_(auth),executor_(executor),preferences_(preferences){}
    void registerRoutes(Router&);
private:phase11::transport::Phase11AuthHttp& auth_;phase11::DatabaseExecutor& executor_;phase11::IAccountPreferences& preferences_;
};
}
