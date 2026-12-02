#pragma once

#include <span>
#include <string_view>

namespace nebula::client {
struct BrowserAiSite {
    std::string_view id;
    std::string_view name;
    std::string_view url;
};

std::span<const BrowserAiSite> browserAiSites() noexcept;
const BrowserAiSite* browserAiSite(std::string_view id) noexcept;
bool openBrowserAiSite(std::string_view id);
}
