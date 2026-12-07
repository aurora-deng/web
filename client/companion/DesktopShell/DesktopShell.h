#pragma once
#include <filesystem>
namespace nebula::client {
class ProxyServer;
class SingleInstance;
void runDesktopShell(ProxyServer& proxy,const std::filesystem::path& data,SingleInstance& instance);
}
