#pragma once
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <boost/json.hpp>
#include <windows.h>
#include <filesystem>
#include <fstream>
#include <map>
#include <stdexcept>
#include <string>
#include <string_view>
namespace nebula::client {
struct RecruitmentBinding {std::string owner,session;std::uint64_t epoch{};};
// Recruitment sites have no general idempotency key. A persisted attempt is
// never automatically retried, including after process death or lost replies.
class RecruitmentApproval final {
    std::filesystem::path data_;
    struct Handle {HANDLE value=INVALID_HANDLE_VALUE;explicit Handle(HANDLE h):value(h){}~Handle(){if(value!=INVALID_HANDLE_VALUE)CloseHandle(value);}Handle(const Handle&)=delete;};
    static bool hex(std::string_view text){return text.size()==64&&text.find_first_not_of("0123456789abcdef")==std::string_view::npos;}
    static std::string field(const boost::json::object&o,const char*name){const auto*p=o.if_contains(name);if(!p||!p->is_string())throw std::runtime_error("Invalid recruitment record field");return std::string(p->as_string());}
    static void safe(const std::filesystem::path&path){const auto a=GetFileAttributesW(path.c_str());if(a!=INVALID_FILE_ATTRIBUTES&&(a&FILE_ATTRIBUTE_REPARSE_POINT))throw std::runtime_error("Recruitment storage cannot use reparse points");}
    std::filesystem::path directory(const RecruitmentBinding&scope)const{
        if(!hex(scope.owner)||!hex(scope.session)||!scope.epoch)throw std::runtime_error("Recruitment identity is not bound");
        for(auto path=data_;!path.empty()&&path!=path.root_path();path=path.parent_path())safe(path);
        const auto parent=data_/L"r",result=parent/scope.owner.substr(0,24);safe(parent);safe(result);
        if(result.native().size()>180)throw std::runtime_error("Recruitment storage path is too long");
        createPrivateDirectory(parent);createPrivateDirectory(result);return result;
    }
    static std::string canonical(const boost::json::object&arguments){
        const std::map<std::string,std::size_t>limits={{"contextDigest",64},{"kind",16},{"jobId",128},{"title",640},{"company",640},{"recipient",320},{"message",2400},{"resumeName",640}};
        if(arguments.size()!=limits.size())throw std::runtime_error("Unexpected recruitment fields");boost::json::object sorted;
        for(const auto&[name,limit]:limits){const auto value=field(arguments,name.c_str());if(value.size()>limit)throw std::runtime_error("Recruitment field is too long");sorted[name]=value;}
        const auto kind=field(sorted,"kind"),id=field(sorted,"jobId");
        if(!hex(field(sorted,"contextDigest"))||(kind!="message"&&kind!="resume"&&kind!="greeting")||id.empty()||id.size()>128||id.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")!=std::string::npos)throw std::runtime_error("Unsupported recruitment action");
        for(const auto*name:{"title","company","recipient"})if(field(sorted,name).find_first_not_of(" \t\r\n")==std::string::npos)throw std::runtime_error("Recruitment recipient must be reviewed");
        if(kind=="message"&&(field(sorted,"message").find_first_not_of(" \t\r\n")==std::string::npos||!field(sorted,"resumeName").empty()))throw std::runtime_error("Message confirmation must contain exactly its reviewed text");
        if(kind=="resume"&&(field(sorted,"resumeName").empty()||field(sorted,"resumeName").find_first_of("/\\:")!=std::string::npos||!field(sorted,"message").empty()))throw std::runtime_error("Attachment confirmation must identify one reviewed filename");
        if(kind=="greeting"&&(field(sorted,"message")!="boss_account_default_greeting_and_online_resume"||!field(sorted,"resumeName").empty()||field(sorted,"recipient")!="该岗位招聘方"))throw std::runtime_error("Greeting confirmation must identify its exact site-side policy");
        return boost::json::serialize(sorted);
    }
    static void validateBinding(const boost::json::object&row,const RecruitmentBinding&scope){
        const auto*p=row.if_contains("epoch");if(field(row,"owner")!=scope.owner||field(row,"session")!=scope.session||!p||!p->is_uint64()&& !p->is_int64()||p->to_number<std::uint64_t>()!=scope.epoch)throw std::runtime_error("Recruitment account or browser document changed");
    }
    static std::filesystem::path recordPath(const std::filesystem::path&directory,const std::string&id){if(!hex(id))throw std::runtime_error("Invalid recruitment proposal id");return directory/(id.substr(0,24)+".bin");}
    static Handle lock(const std::filesystem::path&directory,const std::string&id){if(!hex(id))throw std::runtime_error("Invalid recruitment proposal id");const auto path=directory/(id.substr(0,24)+".lock");safe(path);const auto value=CreateFileW(path.c_str(),GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_ALWAYS,FILE_ATTRIBUTE_NORMAL,nullptr);if(value==INVALID_HANDLE_VALUE)throw std::runtime_error("Recruitment proposal is busy");return Handle(value);}
    static boost::json::object load(const std::filesystem::path&path,const std::string&owner,const std::string&id){
        safe(path);if(!std::filesystem::is_regular_file(path)||std::filesystem::file_size(path)>65536)throw std::runtime_error("Recruitment record is invalid; preserved for review");
        std::ifstream input(path,std::ios::binary);const std::string sealed((std::istreambuf_iterator<char>(input)),{});if(!input&&!input.eof())throw std::runtime_error("Recruitment record cannot be read");
        auto value=boost::json::parse(unprotectCredential(sealed,"recruitment:"+owner));if(!value.is_object())throw std::runtime_error("Recruitment record is invalid");auto row=value.as_object();
        if(field(row,"owner")!=owner||field(row,"id")!=id||field(row,"digest")!=id||!row.at("arguments").is_object()||sha256("recruitment-v1\n"+canonical(row.at("arguments").as_object()))!=id)throw std::runtime_error("Recruitment record belongs to a different payload");return row;
    }
    static void save(const std::filesystem::path&path,const boost::json::object&row){
        safe(path);const auto bytes=protectCredential(boost::json::serialize(row),"recruitment:"+field(row,"owner"));const auto temporary=path.parent_path()/(path.stem().string()+".pending-"+randomToken().substr(0,8));safe(temporary);
        {Handle handle(CreateFileW(temporary.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));if(handle.value==INVALID_HANDLE_VALUE)throw std::runtime_error("Recruitment record cannot be prepared");DWORD written{};if(!WriteFile(handle.value,bytes.data(),static_cast<DWORD>(bytes.size()),&written,nullptr)||written!=bytes.size()||!FlushFileBuffers(handle.value))throw std::runtime_error("Recruitment record was not durably saved");}
        if(!MoveFileExW(temporary.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))throw std::runtime_error("Recruitment record update failed; no external action allowed");
    }
public:
    static boost::json::object validateDraft(boost::json::object arguments){
        if(arguments.contains("contextDigest"))throw std::runtime_error("Conversation binding must come from the trusted extension");
        arguments["contextDigest"]=std::string(64,'0');canonical(arguments);arguments.erase("contextDigest");return arguments;
    }
    static boost::json::value publicView(const boost::json::value&value){
        const auto&row=value.as_object();boost::json::object result{{"id",row.at("id")},{"digest",row.at("digest")},{"state",row.at("state")},{"arguments",row.at("arguments")},{"expires",row.at("expires")},{"result",row.at("result")}};
        if(field(row,"state")=="pending")result["nonce"]=row.at("nonce");if(const auto*h=row.if_contains("history"))result["history"]=*h;return result;
    }
    explicit RecruitmentApproval(std::filesystem::path data):data_(std::filesystem::absolute(std::move(data)).lexically_normal()){}
    boost::json::value propose(const boost::json::object&arguments,const RecruitmentBinding&scope,std::int64_t now){
        const auto payload=canonical(arguments),id=sha256("recruitment-v1\n"+payload);const auto dir=directory(scope);auto guard=lock(dir,id);const auto path=recordPath(dir,id);safe(path);
        boost::json::object row;
        if(std::filesystem::exists(path)){row=load(path,scope.owner,id);if(field(row,"state")!="pending"&&field(row,"state")!="not_sent"&&field(row,"state")!="cancelled")return row;}
        else{std::size_t count{};for(const auto&entry:std::filesystem::directory_iterator(dir))if(entry.path().extension()==L".bin"&&++count>=256)throw std::runtime_error("Recruitment record limit reached; existing records preserved");}
        boost::json::array history;if(const auto*h=row.if_contains("history")){if(!h->is_array())throw std::runtime_error("Invalid recruitment history");history=h->as_array();}
        if(!row.empty()&&field(row,"state")!="pending"){if(history.size()>=32)throw std::runtime_error("Recruitment attempt history limit reached; records preserved");history.push_back(boost::json::object{{"state",row.at("state")},{"result",row.at("result")}});}
        row={{"version",1},{"id",id},{"digest",id},{"owner",scope.owner},{"session",scope.session},{"epoch",scope.epoch},{"arguments",boost::json::parse(payload)},{"state","pending"},{"expires",now+120},{"nonce",randomToken()},{"result",boost::json::object{}},{"history",std::move(history)}};save(path,row);return row;
    }
    boost::json::value claim(const std::string&id,const std::string&digest,const std::string&nonce,const RecruitmentBinding&scope,std::int64_t now){
        const auto dir=directory(scope);auto guard=lock(dir,id);const auto path=recordPath(dir,id);auto row=load(path,scope.owner,id);
        if(field(row,"state")!="pending")return boost::json::object{{"claimed",false},{"proposal",row}};
        validateBinding(row,scope);if(digest!=id||field(row,"nonce")!=nonce)throw std::runtime_error("Recruitment confirmation does not match the reviewed proposal");
        if(!row.at("expires").is_int64()||row.at("expires").as_int64()<now)throw std::runtime_error("Recruitment confirmation expired; review again");
        row["state"]="attempted";row["attemptedAt"]=now;save(path,row);return boost::json::object{{"claimed",true},{"proposal",row}};
    }
    boost::json::value finish(const std::string&id,const RecruitmentBinding&scope,const std::string&outcome,const std::string&note){
        if((outcome!="observed"&&outcome!="uncertain"&&outcome!="not_sent")||note.size()>640)throw std::runtime_error("Invalid recruitment evidence");
        const auto dir=directory(scope);auto guard=lock(dir,id);const auto path=recordPath(dir,id);auto row=load(path,scope.owner,id);validateBinding(row,scope);
        if(field(row,"state")!="attempted")throw std::runtime_error("Recruitment action was not claimed");row["state"]=outcome;row["result"]=boost::json::object{{"note",note},{"deliveryVerified",false}};save(path,row);return row;
    }
    void cancel(const std::string&id,const RecruitmentBinding&scope){
        const auto dir=directory(scope);auto guard=lock(dir,id);const auto path=recordPath(dir,id);auto row=load(path,scope.owner,id);validateBinding(row,scope);
        const auto state=field(row,"state");if(state=="pending")row["state"]="cancelled";else if(state=="attempted")row["state"]="uncertain";else return;save(path,row);
    }
    boost::json::value inspect(const std::string&id,const RecruitmentBinding&scope){const auto dir=directory(scope);auto guard=lock(dir,id);return load(recordPath(dir,id),scope.owner,id);}
};
}
