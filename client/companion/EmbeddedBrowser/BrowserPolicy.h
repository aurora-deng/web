#pragma once
#include <cstdint>
#include <string>
#include <string_view>
namespace nebula::client {
// Metadata only. Browser ownership never carries the upstream Cookie or CSRF.
struct BrowserIdentity {
    std::string site,account;std::uint64_t epoch{};
    bool operator==(const BrowserIdentity&)const=default;
    bool signedIn()const{return !site.empty()&&!account.empty();}
};
bool browserNavigationAllowed(std::wstring_view uri,std::wstring_view fixtureOrigin={},bool general=false,std::wstring_view fixtureBrowseOrigin={});
bool browserAutomationAllowed(std::wstring_view uri,std::wstring_view fixtureOrigin={});
bool browserCommandAllowed(std::string_view action);
bool browserRequestIdValid(std::string_view id);
}
