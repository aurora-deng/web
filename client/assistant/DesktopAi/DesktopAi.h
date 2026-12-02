#pragma once

#include "client/companion/ProxyServer/ProxyServer.h"
#include <memory>
#include <string_view>

namespace nebula::client {
class DesktopAi final {
public:
    explicit DesktopAi(UpstreamTransport& upstream);
    ~DesktopAi();
    void stop();
    ProxyResponse handle(const ProxyRequest& request, std::string_view route,
                         const BoundServerSession& identity);
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};
}
