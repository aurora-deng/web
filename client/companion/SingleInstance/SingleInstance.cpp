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
std::wstring profileSuffix(const std::filesystem::path& root) {
    // File identity follows case/short-name aliases without exposing the path
    // in the named object. ClientRuntime retains the exclusive data-file lock.
    const auto directory=CreateFileW(root.c_str(),FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS,nullptr);
    if(directory==INVALID_HANDLE_VALUE)throw std::runtime_error("无法核验隔离资料目录");
    FILE_ID_INFO identity{};
    const auto valid=GetFileInformationByHandleEx(directory,FileIdInfo,&identity,sizeof(identity));
    CloseHandle(directory);
    if(!valid)throw std::runtime_error("无法核验隔离资料目录身份");
    std::string bytes(reinterpret_cast<const char*>(&identity.VolumeSerialNumber),sizeof(identity.VolumeSerialNumber));
    bytes.append(reinterpret_cast<const char*>(identity.FileId.Identifier),sizeof(identity.FileId.Identifier));
    const auto digest=sha256(bytes);
    return std::wstring(digest.begin(),digest.end());
}
}
SingleInstance::SingleInstance():SingleInstance(std::filesystem::path{}) {}
SingleInstance::SingleInstance(const std::filesystem::path& profile) {
    const auto scope=L"Local\\NebulaDesktop."+suffix()+
        (profile.empty()?std::wstring{}:L".profile."+profileSuffix(profile));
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
