#pragma once
#include "backend/application/modules/cache/ports/IQueryCache/IQueryCache.h"
#include "backend/application/modules/shared/transport/BusinessHttp/BusinessHttp.h"
#include "backend/application/modules/wishes/infrastructure/PersonalWishPostgres/PersonalWishPostgres.h"

namespace webserver::function3 {
class PersonalWishHttp final {
public:
    PersonalWishHttp(phase11::transport::Phase11AuthHttp& auth, phase11::DatabaseExecutor& executor,
                     PersonalWishPostgres& wishes)
        : auth_(auth),executor_(executor),wishes_(wishes) {}
    void setCache(IQueryCache* cache) noexcept { cache_=cache; }
    void registerRoutes(Router&);
private:
    phase11::transport::Phase11AuthHttp& auth_;
    phase11::DatabaseExecutor& executor_;
    PersonalWishPostgres& wishes_;
    IQueryCache* cache_{};
};
}
