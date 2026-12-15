#include "ClientRuntime.h"
#include "client/companion/ClientVersion/ClientVersion.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <windows.h>
#include <boost/json.hpp>
#include <fstream>
#include <chrono>
#include <cstdio>
#include <stdexcept>
namespace nebula::client {
namespace {
bool ordinary(const std::filesystem::path& path) {
    const auto flags=GetFileAttributesW(path.c_str());
    return flags==INVALID_FILE_ATTRIBUTES || !(flags&FILE_ATTRIBUTE_REPARSE_POINT);
}
}
ClientRuntime::ClientRuntime(std::filesystem::path root):root_(std::move(root)) {
    for(const auto* name:{L"runtime.lock",L"runtime.json",L"runtime.tmp",L"logs",L"device-id.txt"})
        if(!ordinary(root_/name)) throw std::runtime_error("本机运行记录不能使用链接");
    auto handle=CreateFileW((root_/L"runtime.lock").c_str(),GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_ALWAYS,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(handle==INVALID_HANDLE_VALUE) throw std::runtime_error("私人目录正在使用或无法锁定，请关闭已有客户端后重试");
    lock_=handle;
    try {
        const auto device=root_/L"device-id.txt";
        if(std::filesystem::exists(device)) {
            if(!std::filesystem::is_regular_file(device)||std::filesystem::file_size(device)!=64)
                throw std::runtime_error("本机设备登记已损坏，请先备份后修复");
            std::ifstream input(device,std::ios::binary);deviceId_=std::string(std::istreambuf_iterator<char>(input),{});
            if(deviceId_.find_first_not_of("0123456789abcdef")!=std::string::npos)throw std::runtime_error("本机设备登记无效");
        }else{
            deviceId_=randomToken();std::ofstream out(device,std::ios::binary);out<<deviceId_;
            if(!out)throw std::runtime_error("无法保存本机设备登记");
        }
        const auto status=root_/L"runtime.json";
        if(std::filesystem::is_regular_file(status) && std::filesystem::file_size(status)<=1024) {
            std::ifstream input(status,std::ios::binary);
            boost::system::error_code error;
            const auto value=boost::json::parse(std::string(std::istreambuf_iterator<char>(input),{}),error);
            if(!error && value.is_object()) {
                const auto* flag=value.as_object().if_contains("running");
                previousUnclean_=flag && flag->is_bool() && flag->as_bool();
            }
        }
        createPrivateDirectory(root_/L"logs");
    } catch(...) { CloseHandle(handle);lock_=nullptr;throw; }
}
ClientRuntime::~ClientRuntime() { if(lock_) CloseHandle(static_cast<HANDLE>(lock_)); }
void ClientRuntime::write(bool running) {
    boost::json::object value{{"clientVersion",clientVersion},{"protocolVersion",clientProtocolVersion},
        {"pid",GetCurrentProcessId()},{"port",port_},{"running",running}};
    const auto temp=root_/L"runtime.tmp",status=root_/L"runtime.json";
    if(!ordinary(temp)||!ordinary(status)) throw std::runtime_error("本机运行记录不能使用链接");
    { std::ofstream out(temp,std::ios::binary|std::ios::trunc);out<<boost::json::serialize(value);out.flush();
      if(!out) throw std::runtime_error("无法保存本机运行状态"); }
    // A status observer may briefly hold a read handle without delete sharing.
    // Replacement can report ACCESS_DENIED for such a handle as well. Keep the
    // old complete file; permanent denial still fails after the bounded wait.
    for(unsigned attempt=0;;++attempt) {
        if(!ordinary(temp)||!ordinary(status))throw std::runtime_error("本机运行记录不能使用链接");
        if(MoveFileExW(temp.c_str(),status.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))break;
        const auto error=GetLastError();
        if(attempt==20||(error!=ERROR_SHARING_VIOLATION&&error!=ERROR_LOCK_VIOLATION&&error!=ERROR_ACCESS_DENIED))
            throw std::runtime_error("无法原子更新本机运行状态");
        Sleep(10);
    }
}
void ClientRuntime::event(const char* name) {
    SYSTEMTIME now{};GetSystemTime(&now);
    char date[16]{};std::snprintf(date,sizeof(date),"%04u-%02u-%02u",now.wYear,now.wMonth,now.wDay);
    const auto folder=root_/L"logs";
    const auto log=folder/(std::string("lifecycle-")+date+".jsonl");
    if(!ordinary(log)) throw std::runtime_error("本机日志不能使用链接");
    const auto line=boost::json::serialize(boost::json::object{{"event",name},{"pid",GetCurrentProcessId()},
        {"port",port_},{"clientVersion",clientVersion}})+'\n';
    if(!std::filesystem::exists(log) || std::filesystem::file_size(log)+line.size()<=10*1024*1024) {
        std::ofstream out(log,std::ios::binary|std::ios::app);out<<line;
    }
    // Delete only our own date-named, non-linked lifecycle files after seven days.
    for(const auto& item:std::filesystem::directory_iterator(folder)) {
        const auto n=item.path().filename().string();
        if(n.size()!=26 || !n.starts_with("lifecycle-") || !n.ends_with(".jsonl") ||
           n.substr(10,10).find_first_not_of("0123456789-")!=std::string::npos ||
           !ordinary(item.path()) || !item.is_regular_file()) continue;
        if(std::filesystem::file_time_type::clock::now()-item.last_write_time()>std::chrono::hours(24*7)) {
            std::error_code ignored;std::filesystem::remove(item.path(),ignored);
        }
    }
}
void ClientRuntime::running(unsigned short port) { port_=port;write(true);event(previousUnclean_?"recovered_unclean":"started"); }
void ClientRuntime::stopped() { write(false);event("stopped"); }
}
