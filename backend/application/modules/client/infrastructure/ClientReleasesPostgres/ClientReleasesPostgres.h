#pragma once
#include "backend/application/modules/client/ports/IClientReleases/IClientReleases.h"
#include "backend/application/modules/shared/infrastructure/SqlContext/SqlContext.h"
namespace webserver::function3 {
class ClientReleasesPostgres final:public IClientReleases {
public:
    explicit ClientReleasesPostgres(SqlContext& sql):sql_(sql){}
    std::optional<ClientRelease> latest()const override;
private:SqlContext& sql_;
};
}
