#pragma once
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include "client/companion/EmbeddedBrowser/BrowserPolicy.h"
#include <boost/json.hpp>
#include <windows.h>
#include <filesystem>
#include <fstream>
#include <set>
#include <stdexcept>
namespace nebula::client {
class BrowserEnvironmentRegistry {
    std::filesystem::path root_;std::string owner_;
    static void safe(const std::filesystem::path&p){const auto a=GetFileAttributesW(p.c_str());if(a!=INVALID_FILE_ATTRIBUTES&&(a&FILE_ATTRIBUTE_REPARSE_POINT))throw std::runtime_error("Browser environment storage path is unsafe");}
    std::filesystem::path directory()const{auto p=root_;while(!p.empty()&&p!=p.root_path()){safe(p);p=p.parent_path();}const auto dir=root_/L"e";safe(dir);return dir;}
    std::filesystem::path file()const{return directory()/(owner_.substr(0,24)+".bin");}
    static bool string(const boost::json::object&o,const char*k,std::size_t n,bool required=false){const auto*v=o.if_contains(k);return v&&v->is_string()&&v->as_string().size()<=n&&(!required||v->as_string().find_first_not_of(" \t\r\n")!=boost::json::string::npos);}
    static bool idValid(std::string_view id){return id=="default"||id.size()==64&&id.find_first_not_of("0123456789abcdef")==std::string_view::npos;}
    static void validate(const boost::json::object&row,bool id){
        if(row.size()!=(id?5:4)||!string(row,"name",256,true)||!string(row,"notes",1024)||!string(row,"startUrl",4096,true))throw std::runtime_error("Invalid browser environment metadata");
        if(id&&(!string(row,"id",64,true)||!idValid(std::string(row.at("id").as_string()))))throw std::runtime_error("Invalid browser environment id");
        const auto*t=row.if_contains("tags");if(!t||!t->is_array()||t->as_array().size()>6)throw std::runtime_error("Invalid browser environment tags");
        for(const auto&tag:t->as_array())if(!tag.is_string()||tag.as_string().empty()||tag.as_string().size()>128)throw std::runtime_error("Invalid browser environment tag");
        const auto url=std::string(row.at("startUrl").as_string());const auto n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,url.data(),int(url.size()),nullptr,0);if(!n)throw std::runtime_error("Invalid browser environment URL");std::wstring text(n,L'\0');MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,url.data(),int(url.size()),text.data(),n);
        if(!browserNavigationAllowed(text,{},true))throw std::runtime_error("Browser environment URL is not HTTP(S)");
    }
    void save(const boost::json::array&rows)const{
        const auto dir=directory();createPrivateDirectory(dir);const auto path=file();safe(path);
        const auto payload=boost::json::serialize(boost::json::object{{"schema",1},{"owner",owner_},{"environments",rows}}),sealed=protectCredential(payload,"browser-environments:"+owner_);
        const auto temporary=dir/("pending-"+randomToken().substr(0,16));safe(temporary);
        const auto handle=CreateFileW(temporary.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);if(handle==INVALID_HANDLE_VALUE)throw std::runtime_error("Cannot prepare browser environments");DWORD written{};const bool ok=WriteFile(handle,sealed.data(),DWORD(sealed.size()),&written,nullptr)&&written==sealed.size()&&FlushFileBuffers(handle);CloseHandle(handle);
        if(!ok||!MoveFileExW(temporary.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))throw std::runtime_error("Browser environments were not safely saved");
    }
public:
    BrowserEnvironmentRegistry(std::filesystem::path root,std::string owner):root_(std::filesystem::absolute(std::move(root)).lexically_normal()),owner_(std::move(owner)){if(owner_.size()!=64||owner_.find_first_not_of("0123456789abcdef")!=owner_.npos)throw std::runtime_error("Browser environment identity is not verified");}
    boost::json::array read()const{
        const auto path=file();safe(path);if(!std::filesystem::exists(path))return {boost::json::object{{"id","default"},{"name","默认招聘浏览器"},{"notes","保留原 BOSS 登录及插件资料"},{"tags",boost::json::array{}},{"startUrl","https://www.zhipin.com/"}}};
        if(!std::filesystem::is_regular_file(path)||std::filesystem::file_size(path)>262144)throw std::runtime_error("Invalid browser environments; original preserved");std::ifstream input(path,std::ios::binary);const std::string raw((std::istreambuf_iterator<char>(input)),{});const auto value=boost::json::parse(unprotectCredential(raw,"browser-environments:"+owner_));
        if(!value.is_object()||value.as_object().size()!=3||value.as_object().at("schema")!=1||!value.as_object().at("owner").is_string()||std::string(value.as_object().at("owner").as_string())!=owner_||!value.as_object().at("environments").is_array())throw std::runtime_error("Browser environment identity mismatch");
        const auto rows=value.as_object().at("environments").as_array();if(rows.empty()||rows.size()>8)throw std::runtime_error("Invalid browser environment count");std::set<std::string>ids;
        for(const auto&row:rows){if(!row.is_object())throw std::runtime_error("Invalid browser environment row");validate(row.as_object(),true);if(!ids.insert(std::string(row.as_object().at("id").as_string())).second)throw std::runtime_error("Duplicate browser environment");}if(!ids.contains("default"))throw std::runtime_error("Default browser environment is missing");return rows;
    }
    boost::json::array add(boost::json::object fields){validate(fields,false);auto rows=read();if(rows.size()>=8)throw std::runtime_error("At most eight browser environments");fields["id"]=randomToken();rows.push_back(std::move(fields));save(rows);return rows;}
    boost::json::array update(const std::string&id,boost::json::object fields){validate(fields,false);auto rows=read();bool found=false;for(auto&row:rows)if(std::string(row.as_object().at("id").as_string())==id){fields["id"]=id;row=fields;found=true;break;}if(!found)throw std::runtime_error("Unknown browser environment");save(rows);return rows;}
};
}
