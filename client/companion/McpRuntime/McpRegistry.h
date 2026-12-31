#pragma once

#include <boost/json.hpp>
#include <filesystem>
#include <map>
#include <string>
#include <string_view>

namespace nebula::client {

struct McpServer {
    std::string id,label,transport,target,group{"system"};
    boost::json::object connection;
    std::map<std::string,std::string> effects;
    bool trustedBuiltin{};
};

using ServerCatalog = std::map<std::string,McpServer>;
ServerCatalog loadMcpRegistry(const std::filesystem::path& path,const std::filesystem::path& python,
                              const std::filesystem::path& runtimeDirectory,std::string_view inspectionOrigin = {});
bool mcpName(std::string_view value,std::size_t maximum);
}
