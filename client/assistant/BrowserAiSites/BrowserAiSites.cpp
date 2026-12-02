#include "BrowserAiSites.h"

#include <array>
#include <cstdint>
#include <string>
#include <windows.h>
#include <objbase.h>
#include <shellapi.h>

namespace nebula::client {
namespace {
constexpr std::array sites{
    BrowserAiSite{"chatgpt", "ChatGPT", "https://chatgpt.com/"},
    BrowserAiSite{"deepseek", "DeepSeek", "https://chat.deepseek.com/"},
    BrowserAiSite{"doubao", "豆包", "https://www.doubao.com/chat/"},
    BrowserAiSite{"gemini", "Gemini", "https://gemini.google.com/"},
    BrowserAiSite{"kimi", "Kimi", "https://www.kimi.com/"},
    BrowserAiSite{"openrouter", "OpenRouter", "https://openrouter.ai/chat"},
};
}

std::span<const BrowserAiSite> browserAiSites() noexcept { return sites; }

const BrowserAiSite* browserAiSite(std::string_view id) noexcept {
    for (const auto& site : sites) {
        if (site.id == id) return &site;
    }
    return nullptr;
}

bool openBrowserAiSite(std::string_view id) {
    const auto* site = browserAiSite(id);
    if (!site) return false;
    // The catalog contains only fixed ASCII HTTPS URLs with no user input.
    const std::wstring url(site->url.begin(), site->url.end());
    const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    const auto result = ShellExecuteW(nullptr, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    if (SUCCEEDED(com)) CoUninitialize();
    return reinterpret_cast<std::intptr_t>(result) > 32;
}
}
