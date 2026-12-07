#pragma once
#include <filesystem>
#include <string>
namespace nebula::client {
/** Local process metadata only. Never accepts messages, URLs or credentials. */
class ClientRuntime final {
public:
    explicit ClientRuntime(std::filesystem::path root);
    ~ClientRuntime();
    ClientRuntime(const ClientRuntime&)=delete;
    ClientRuntime& operator=(const ClientRuntime&)=delete;
    bool previousUncleanExit() const { return previousUnclean_; }
    const std::string& deviceId()const{return deviceId_;}
    void running(unsigned short port);
    void stopped();
private:
    void write(bool running);
    void event(const char* name);
    std::filesystem::path root_;
    void* lock_{};
    unsigned short port_{};
    bool previousUnclean_{};
    std::string deviceId_;
};
}
