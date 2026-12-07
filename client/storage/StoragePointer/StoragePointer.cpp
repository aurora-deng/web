#include "StoragePointer.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <windows.h>
#include <boost/json.hpp>
#include <fstream>
#include <stdexcept>
namespace nebula::client {
namespace j=boost::json;
namespace {
std::string encoded(const std::filesystem::path& path){const auto text=path.u8string();return {text.begin(),text.end()};}
std::filesystem::path decoded(const j::value& value){if(!value.is_string()||value.as_string().size()>32768)throw std::runtime_error("invalid storage path");const auto& text=value.as_string();if(text.find('\0')!=j::string::npos)throw std::runtime_error("invalid storage path");return std::filesystem::path(std::u8string(text.begin(),text.end()));}
bool ordinary(const std::filesystem::path& path){const auto flags=GetFileAttributesW(path.c_str());return flags==INVALID_FILE_ATTRIBUTES||!(flags&FILE_ATTRIBUTE_REPARSE_POINT);}
bool available(const std::filesystem::path& path){std::error_code error;return std::filesystem::is_directory(path,error)&&ordinary(path);}
}
StorageSnapshot StoragePointer::defaults(const std::filesystem::path& root){
    if(!StorageDefaults::allowed(root))throw std::runtime_error("请选择专用的用户数据子目录");
    StorageSnapshot result;result.root=root;
    for(const auto& category:StorageDefaults::categories){const auto path=root/category.relative;result.locations[std::string(category.id)]={path,available(path)};}
    return result;
}
StorageSnapshot StoragePointer::read()const {
    StorageSnapshot result;const auto path=control_/StorageDefaults::pointer;
    try{
        if(!StorageDefaults::allowed(control_)||!ordinary(path)||!std::filesystem::is_regular_file(path)||std::filesystem::file_size(path)>32768)
            throw std::runtime_error("pointer unavailable");
        std::ifstream input(path,std::ios::binary);boost::system::error_code error;
        const auto parsed=j::parse(std::string(std::istreambuf_iterator<char>(input),{}),error);
        if(error||!parsed.is_object())throw std::runtime_error("pointer damaged");
        const auto& object=parsed.as_object();
        result.root=decoded(object.at("root"));if(!StorageDefaults::allowed(result.root))throw std::runtime_error("invalid root");
        // A valid root remains a recovery hint even if another field is damaged.
        if(object.at("format")!="nebula-storage-v1")throw std::runtime_error("unsupported pointer format");
        result.legacy=object.at("legacy").as_bool();
        const auto& locations=object.at("locations").as_object();
        if(locations.size()!=StorageDefaults::categories.size())throw std::runtime_error("incomplete locations");
        for(const auto& category:StorageDefaults::categories){
            auto directory=decoded(locations.at(category.id));
            if(!StorageDefaults::allowed(directory))throw std::runtime_error("invalid storage location");
            result.locations.emplace(category.id,StorageLocation{directory,available(directory)});
        }
        const auto attrs=GetFileAttributesW(path.c_str());
        result.readOnly=(attrs&FILE_ATTRIBUTE_READONLY)||!available(result.root);
        if(result.readOnly)result.reason="storage_unavailable_or_pointer_readonly";
    }catch(...){result.readOnly=true;result.reason="storage_pointer_needs_recovery";}
    return result;
}
void StoragePointer::switchVerified(const StorageSnapshot& snapshot){
    if(snapshot.readOnly||!StorageDefaults::allowed(control_)||!StorageDefaults::allowed(snapshot.root)||
       snapshot.locations.size()!=StorageDefaults::categories.size()||!available(snapshot.root))
        throw std::runtime_error("存储位置尚未就绪，未切换指针");
    const auto path=control_/StorageDefaults::pointer,temp=control_/L"storage.next";
    if(!ordinary(path)||!ordinary(temp))throw std::runtime_error("存储指针不能使用链接");
    const auto attrs=GetFileAttributesW(path.c_str());
    if(attrs!=INVALID_FILE_ATTRIBUTES&&(attrs&FILE_ATTRIBUTE_READONLY))throw std::runtime_error("存储指针只读，未切换位置");
    j::object locations;
    for(const auto& category:StorageDefaults::categories){const auto found=snapshot.locations.find(std::string(category.id));
        if(found==snapshot.locations.end()||!StorageDefaults::allowed(found->second.path))throw std::runtime_error("存储位置不完整");
        locations[category.id]=encoded(found->second.path);
    }
    createPrivateDirectory(control_);
    const auto bytes=j::serialize(j::object{{"format","nebula-storage-v1"},{"root",encoded(snapshot.root)},{"legacy",snapshot.legacy},{"locations",std::move(locations)}});
    {std::ofstream output(temp,std::ios::binary|std::ios::trunc);output<<bytes;output.flush();if(!output)throw std::runtime_error("无法保存存储指针");}
    if(!MoveFileExW(temp.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))throw std::runtime_error("未能切换存储指针，原位置仍有效");
}
StorageSnapshot StoragePointer::registerLegacy(const std::filesystem::path& root){
    const auto path=control_/StorageDefaults::pointer;
    if(std::filesystem::exists(path))return read();
    auto snapshot=defaults(root);snapshot.legacy=true;
    // The existing SQLite database is shared by history, indices and settings.
    // Register the exact legacy account space; never split it by path prefixes.
    for(const auto id:{"conversations","attachments","speech"})snapshot.locations.at(id).path=root/L"accounts";
    snapshot.locations.at("diagnostics").path=root/L"logs";
    switchVerified(snapshot);return read();
}
}
