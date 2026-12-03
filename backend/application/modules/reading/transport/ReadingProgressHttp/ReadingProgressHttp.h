#pragma once

#include "backend/application/modules/shared/infrastructure/SqlContext/SqlContext.h"
#include "backend/application/modules/shared/transport/BusinessHttp/BusinessHttp.h"

namespace webserver::function3 {

class ReadingProgressHttp final {
public:
    ReadingProgressHttp(phase11::transport::Phase11AuthHttp& auth, phase11::DatabaseExecutor& executor, SqlContext& sql)
        : auth_(auth), executor_(executor), sql_(sql) {}
    void registerRoutes(Router& router);
private:
    phase11::transport::Phase11AuthHttp& auth_;
    phase11::DatabaseExecutor& executor_;
    SqlContext& sql_;
};

}
