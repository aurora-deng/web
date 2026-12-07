#pragma once
#include "backend/application/modules/client/ports/IClientReleases/IClientReleases.h"
#include "backend/application/modules/shared/transport/BusinessHttp/BusinessHttp.h"
namespace webserver::function3 {
class ClientReleasesHttp final {
public:
    ClientReleasesHttp(phase11::DatabaseExecutor& executor,IClientReleases& releases):executor_(executor),releases_(releases){}
    void registerRoutes(Router& router);
private:phase11::DatabaseExecutor& executor_;IClientReleases& releases_;
};
}
