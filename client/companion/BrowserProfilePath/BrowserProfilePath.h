#pragma once
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <windows.h>
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string>
#include <string_view>

namespace nebula::client {
class BrowserProfileError:public std::runtime_error {public:using std::runtime_error::runtime_error;};
// The compact name is only an index. The complete owner digest is always checked.
inline std::filesystem::path browserProfilePath(const std::filesystem::path&data,std::string_view owner){
    if(owner.size()!=64||owner.find_first_not_of("0123456789abcdef")!=std::string_view::npos)throw BrowserProfileError("profile_scope_invalid");
    const auto root=std::filesystem::absolute(data).lexically_normal();
    const auto parent=root/L"b",target=parent/std::string(owner.substr(0,24));
    const auto oldParent=root/L"embedded-browser",legacy=oldParent/std::string(owner);
    const auto marker=parent/(std::string(owner.substr(0,24))+".owner");
    // Leave room for Chromium's extension ID and LevelDB manifest/lock names.
    if(target.native().size()>160)throw BrowserProfileError("profile_path_too_long");
    const auto safe=[](const std::filesystem::path&path){
        const auto attributes=GetFileAttributesW(path.c_str());
        if(attributes!=INVALID_FILE_ATTRIBUTES&&(attributes&FILE_ATTRIBUTE_REPARSE_POINT))throw BrowserProfileError("profile_scope_invalid");
    };
    for(auto part=root;!part.empty()&&part!=part.root_path();part=part.parent_path())safe(part);
    for(const auto&path:{parent,target,oldParent,legacy,marker})safe(path);
    const bool oldExists=std::filesystem::exists(legacy),newExists=std::filesystem::exists(target),indexed=std::filesystem::exists(marker);
    if(oldExists&&newExists)throw BrowserProfileError("profile_conflict");
    if(newExists&&!indexed)throw BrowserProfileError("profile_conflict");
    if(indexed){
        if(!std::filesystem::is_regular_file(marker)||std::filesystem::file_size(marker)!=64)throw BrowserProfileError("profile_conflict");
        std::ifstream input(marker,std::ios::binary);const std::string expected((std::istreambuf_iterator<char>(input)),{});
        if(expected!=owner)throw BrowserProfileError("profile_conflict");
    }else{
        createPrivateDirectory(parent);
        const auto file=CreateFileW(marker.c_str(),GENERIC_WRITE,FILE_SHARE_READ,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(file==INVALID_HANDLE_VALUE)throw BrowserProfileError("profile_prepare_failed");
        DWORD written{};const bool saved=WriteFile(file,owner.data(),64,&written,nullptr)&&written==64&&FlushFileBuffers(file);CloseHandle(file);
        if(!saved)throw BrowserProfileError("profile_prepare_failed");
    }
    if(oldExists){
        if(!std::filesystem::is_directory(legacy))throw BrowserProfileError("profile_scope_invalid");
        // Same-volume directory rename. Never reads/copies cookies or replaces a target.
        std::error_code error;std::filesystem::rename(legacy,target,error);
        if(error)throw BrowserProfileError("profile_in_use");
    }else createPrivateDirectory(target);
    return target;
}
}
