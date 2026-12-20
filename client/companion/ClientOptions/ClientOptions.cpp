#include "ClientOptions.h"
#include <array>
#include <algorithm>
#include <stdexcept>
namespace nebula::client {
ClientOptions::ClientOptions(int argc, wchar_t** argv) {
    constexpr std::array<std::wstring_view, 13> keys{L"--server",L"--tls-port",L"--port",
        L"--certificate-sha256",L"--frontend",L"--data-dir",L"--python",L"--parser",
        L"--connect-host",L"--stop-file",L"--mcp-config",L"--ui",L"--desktop-scope"};
    if(argc == 2 && std::wstring_view(argv[1]) == L"--help") { help_=true; return; }
    if(argc == 2 && std::wstring_view(argv[1]) == L"--version") { version_=true; return; }
    for(int i=1; i<argc; i+=2) {
        const std::wstring key=argv[i];
        if(std::find(keys.begin(),keys.end(),key)==keys.end()) throw std::runtime_error("未知客户端选项");
        if(i+1==argc || !*argv[i+1]) throw std::runtime_error("每个选项需要一个非空值");
        if(!values_.emplace(key,argv[i+1]).second) throw std::runtime_error("客户端选项不能重复");
    }
    if(contains(L"--ui") && at(L"--ui")!=L"console" && at(L"--ui")!=L"tray" && at(L"--ui")!=L"desktop")
        throw std::runtime_error("--ui 仅接受 console、tray 或 desktop");
    if(contains(L"--desktop-scope") &&
       ((!contains(L"--ui") || at(L"--ui")!=L"desktop") ||
        (at(L"--desktop-scope")!=L"user" && at(L"--desktop-scope")!=L"profile")))
        throw std::runtime_error("--desktop-scope 仅在 desktop 模式接受 user 或 profile");
}
std::string ClientOptions::ascii(const wchar_t* key, std::string fallback) const {
    if(!contains(key)) return fallback;
    std::string result;
    for(const auto c:at(key)) { if(c<32 || c>126) throw std::runtime_error("网络配置需要 ASCII 值"); result+=static_cast<char>(c); }
    return result;
}
unsigned short ClientOptions::port(const wchar_t* key, unsigned short fallback) const {
    if(!contains(key)) return fallback;
    const auto value=ascii(key);
    if(value.empty() || value.size()>5 || value.find_first_not_of("0123456789")!=std::string::npos)
        throw std::runtime_error("端口必须为 1024..65535 的整数");
    const unsigned number=static_cast<unsigned>(std::stoul(value));
    if(number<1024 || number>65535) throw std::runtime_error("端口必须为 1024..65535 的整数");
    return static_cast<unsigned short>(number);
}
}
