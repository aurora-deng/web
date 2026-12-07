#pragma once
#include <array>
#include <filesystem>
#include <string_view>
namespace nebula::client {
struct StorageCategory {std::string_view id;std::wstring_view relative;bool accountScoped;};
/** Program, installer metadata and settings consume this single definition. */
struct StorageDefaults final {
    static constexpr std::wstring_view application=L"Nebula";
    static constexpr std::wstring_view pointer=L"storage.json";
    static constexpr std::wstring_view runtime=L"runtime.json";
    static constexpr std::array categories{
        StorageCategory{"conversations",L"data/conversations",true},
        StorageCategory{"attachments",L"data/attachments",true},
        StorageCategory{"speech",L"cache/speech",true},
        StorageCategory{"reading",L"data/reading",true},
        StorageCategory{"diagnostics",L"logs",false}};
    // Ollama owns models. There is deliberately no models directory here.
    static std::filesystem::path userRoot();
    static bool allowed(const std::filesystem::path& directory);
};
}
