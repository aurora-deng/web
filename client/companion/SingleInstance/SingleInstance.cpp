#include "SingleInstance.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <windows.h>
#include <sddl.h>
#include <vector>
#include <stdexcept>
namespace nebula::client {
namespace {
std::wstring suffix() {
    HANDLE token{};
    if(!OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token)) throw std::runtime_error("无法核验当前用户");
    DWORD size{};GetTokenInformation(token,TokenUser,nullptr,0,&size);
    std::vector<unsigned char> data(size);
    const bool valid=GetTokenInformation(token,TokenUser,data.data(),size,&size);CloseHandle(token);
    if(!valid) throw std::runtime_error("无法核验当前用户");
    LPWSTR text{};
    if(!ConvertSidToStringSidW(reinterpret_cast<TOKEN_USER*>(data.data())->User.Sid,&text))
        throw std::runtime_error("无法建立用户运行范围");
    std::wstring sid(text);LocalFree(text);
    const auto digest=sha256(std::string(sid.begin(),sid.end()));
    return std::wstring(digest.begin(),digest.end());
}
}
SingleInstance::SingleInstance() {
    const auto scope=L"Local\\NebulaDesktop."+suffix();
    mutex_=CreateMutexW(nullptr,FALSE,(scope+L".owner").c_str());
    const auto error=GetLastError();
    if(!mutex_) throw std::runtime_error("无法创建桌面实例锁");
    existing_=error==ERROR_ALREADY_EXISTS;
    activation_=CreateEventW(nullptr,FALSE,FALSE,(scope+L".activate").c_str());
    if(!activation_) {CloseHandle(mutex_);mutex_=nullptr;throw std::runtime_error("无法创建桌面激活通知");}
    if(existing_) SetEvent(activation_);
}
SingleInstance::~SingleInstance(){if(activation_)CloseHandle(activation_);if(mutex_)CloseHandle(mutex_);}
bool SingleInstance::consumeActivation()const{return activation_&&WaitForSingleObject(activation_,0)==WAIT_OBJECT_0;}
}
