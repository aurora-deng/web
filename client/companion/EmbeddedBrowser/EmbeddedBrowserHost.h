#pragma once
#include "BrowserPolicy.h"
#include <windows.h>
#include <filesystem>
#include <functional>
#include <memory>
#include <string>
namespace nebula::client {
// Every method runs on the desktop STA (UI thread); work never waits on the proxy.
class EmbeddedBrowserHost final {
public:
    struct Options {
        HWND window{};HMODULE loader{};std::filesystem::path data,adapter;
        std::wstring trustedOrigin;
        std::function<BrowserIdentity()> identity;
        std::function<void(const std::string&)> reply;
        std::wstring fixtureOrigin; // Native tests only; the app always leaves this empty.
        std::filesystem::path extension; // Fixed packaged extension, never a web command parameter.
        bool activateExtension=false; // Explicit opt-in; production browsing starts without automation.
        bool allowGeneralNavigation=false;
        std::wstring fixtureBrowseOrigin; // Optional second synthetic origin, never an automation target.
        std::string environmentId; // Native-generated profile identity, never an arbitrary directory.
    };
    explicit EmbeddedBrowserHost(Options options);
    ~EmbeddedBrowserHost();
    void receive(std::wstring_view source,std::string_view message);
    void tick();void resize();void close();void workspaceVisible(bool visible);
private:
    struct State;struct Pool;std::shared_ptr<Pool> pool_;
};
}
