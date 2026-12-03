#pragma once

#include "backend/application/modules/ranking/ports/IHotTopicRepository/IHotTopicRepository.h"
#include "backend/application/modules/shared/transport/BusinessHttp/BusinessHttp.h"

namespace webserver::function3 {

class HotTopicHttp final {
public:
    HotTopicHttp(phase11::transport::Phase11AuthHttp &auth, phase11::DatabaseExecutor &executor,
                 IHotTopicRepository &topics)
        : auth_(auth), executor_(executor), topics_(topics) {}
    void registerRoutes(Router &router);

private:
    phase11::transport::Phase11AuthHttp &auth_;
    phase11::DatabaseExecutor &executor_;
    IHotTopicRepository &topics_;
};

}
