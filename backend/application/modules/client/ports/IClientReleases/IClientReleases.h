#pragma once
#include "backend/application/modules/client/domain/ClientRelease/ClientRelease.h"
#include <optional>
namespace webserver::function3 {
class IClientReleases {
public:
    virtual ~IClientReleases()=default;
    virtual std::optional<ClientRelease> latest()const=0;
};
}
