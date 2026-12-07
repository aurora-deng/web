#pragma once
#include <map>
#include <string>
#include <string_view>
namespace nebula::client {
class ClientOptions final {
public:
    ClientOptions(int argc, wchar_t** argv);
    bool contains(const wchar_t* key) const { return values_.contains(key); }
    const std::wstring& at(const wchar_t* key) const { return values_.at(key); }
    std::string ascii(const wchar_t* key, std::string fallback = {}) const;
    unsigned short port(const wchar_t* key, unsigned short fallback) const;
    bool help() const { return help_; }
    bool version() const { return version_; }
private:
    std::map<std::wstring, std::wstring> values_;
    bool help_{}, version_{};
};
}
