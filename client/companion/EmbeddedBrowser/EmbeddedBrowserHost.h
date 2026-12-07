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
    };
    explicit EmbeddedBrowserHost(Options options);
    ~EmbeddedBrowserHost();
    void receive(std::wstring_view source,std::string_view message);
    void tick();void resize();void close();
private:
    struct State;std::shared_ptr<State> state_;
};
}
