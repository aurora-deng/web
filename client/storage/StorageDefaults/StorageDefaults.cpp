#include "StorageDefaults.h"
#include <windows.h>
#include <shlobj.h>
#include <cwctype>
#include <stdexcept>
namespace nebula::client {
namespace {
std::filesystem::path known(REFKNOWNFOLDERID id){
    PWSTR value{};if(FAILED(SHGetKnownFolderPath(id,KF_FLAG_DONT_VERIFY,nullptr,&value)))return {};
    std::filesystem::path result(value);CoTaskMemFree(value);return result;
}
std::wstring folded(const std::filesystem::path& path){auto text=path.lexically_normal().generic_wstring();for(auto&c:text)c=std::towlower(c);while(text.size()>3&&text.back()==L'/')text.pop_back();return text;}
bool under(const std::filesystem::path& path,const std::filesystem::path& ancestor){if(ancestor.empty())return false;const auto p=folded(path),a=folded(ancestor);return p==a||p.starts_with(a+L"/");}
}
std::filesystem::path StorageDefaults::userRoot(){const auto local=known(FOLDERID_LocalAppData);if(local.empty())throw std::runtime_error("无法确定当前用户的本机数据位置");return local/application;}
bool StorageDefaults::allowed(const std::filesystem::path& directory){
    if(!directory.is_absolute()||directory.has_root_name()&&directory.root_name().wstring().starts_with(L"\\\\"))return false;
    const auto path=directory.lexically_normal();if(path==path.root_path())return false;
    for(const auto& part:directory)if(part==L"..")return false;
    for(const auto id:{&FOLDERID_Windows,&FOLDERID_ProgramFiles,&FOLDERID_ProgramFilesX86,&FOLDERID_ProgramData})if(under(path,known(*id)))return false;
    for(auto at=path;!at.empty()&&at!=at.root_path();at=at.parent_path()){
        const auto flags=GetFileAttributesW(at.c_str());if(flags!=INVALID_FILE_ATTRIBUTES&&(flags&FILE_ATTRIBUTE_REPARSE_POINT))return false;
    }
    return true;
}
}
