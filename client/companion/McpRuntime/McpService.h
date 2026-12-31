#pragma once

#include "client/companion/UpstreamTransport/UpstreamTransport.h"
#include <filesystem>
#include <memory>

namespace nebula::client {

struct McpConfiguration {
    std::filesystem::path python;
    std::filesystem::path runtimeDirectory;
    std::filesystem::path registry;
    // 仅由本机 ProxyServer 绑定成功后装配，不来自页面参数或登记 JSON。
    std::string inspectionOrigin;
};

/** Browser access is limited to the Companion's authenticated, same-origin local port. */
class McpService final {
public:
    McpService(const std::filesystem::path& data,UpstreamTransport& upstream,McpConfiguration configuration);
    ~McpService();
    bool available() const;
    ProxyResponse handle(const ProxyRequest& request,std::string_view route,const BoundServerSession& identity);
    void stop();
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};
}
