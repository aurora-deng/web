#pragma once
namespace nebula::client {
class ProxyServer;
// Explicit opt-in; no registry, protocol registration or automatic startup.
void runTrayShell(ProxyServer& proxy,bool previousUnclean);
}
