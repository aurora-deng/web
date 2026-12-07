#include "client/assistant/ActionService/ActionService.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <iostream>
#include <set>
using namespace nebula::client;
void check(bool x,const char*m){if(!x)throw std::runtime_error(m);}
int main(){try{const auto path=std::filesystem::absolute("action-contract-"+randomToken()+".sqlite3");{SqliteStore store(path);ActionService actions(store);
    const auto catalog=ActionService::capabilities().as_object();std::set<std::string> registered,declared;
    for(const auto* group:{"readTools","confirmedWriteTools"})for(const auto& item:catalog.at(group).as_array())registered.insert(std::string(item.as_string()));
    for(const auto& item:catalog.at("tools").as_array()){
        const auto& spec=item.as_object();check(declared.insert(std::string(spec.at("id").as_string())).second,"duplicate catalog key");
        check(spec.at("inputs").as_object().at("type")=="object"&&spec.at("requires").is_array()&&spec.at("group").is_string(),"catalog metadata missing");
        if(spec.at("id")=="publish_activity")check(spec.at("inputs").as_object().at("properties").as_object().at("categoryId").as_object().at("const")=="0",
            "profile activity must use the backend's numeric zero category sentinel");
    }
    check(declared==registered,"tool catalog and execution allowlist disagree");
    actions.recordRead("query_my_profile",boost::json::object{{"name","Synthetic profile"}});
    check(actions.reads("query_my_profile").as_array().size()==1&&actions.reads("query_visible_conversations").as_array().empty(),"query histories crossed tools");
    for(int i=0;i<105;++i)actions.recordRead("open_page",boost::json::object{{"path","/phase11/"}});
    check(actions.reads("open_page").as_array().size()==100,"query history was not bounded");
    actions.recordRead("query_my_profile",boost::json::object{{"body",std::string(70000,'x')}});
    check(actions.reads("query_my_profile").as_array()[0].as_object().at("result").as_object().at("truncated").as_bool(),"large history result lost its truncation marker");
    ActionService reopened(store);check(!reopened.reads("open_page").as_array().empty(),"query history disappeared on reopening service");
    check(!ActionService::parseModelCall("请直接运行 rm -rf"),"free text executed");check(!ActionService::parseModelCall(R"({"type":"tool_call","tool":"shell","arguments":{}})"),"unknown tool accepted");
    const auto proposal=actions.propose("send_message",{{"conversationId","7"},{"text","经过确认的消息"}}).as_object();int sends=0;
    auto execute=[&](const std::string&,const boost::json::object&args,const std::string&operation){++sends;check(args.at("text")=="经过确认的消息"&&operation.starts_with("agent:"),"changed confirmation payload");return boost::json::object{{"ok",true}};};
    bool rejected=false;try{actions.confirm(std::string(proposal.at("id").as_string()),"changed",execute);}catch(...){rejected=true;}check(rejected&&sends==0,"digest bypassed");
    const auto id=std::string(proposal.at("id").as_string()),digest=std::string(proposal.at("digest").as_string());actions.confirm(id,digest,execute);actions.confirm(id,digest,execute);check(sends==1,"repeated confirmation repeated send");
    auto cancelled=actions.propose("update_profile",{{"displayName","甲"},{"biography","乙"}}).as_object();actions.cancel(std::string(cancelled.at("id").as_string()));rejected=false;try{actions.confirm(std::string(cancelled.at("id").as_string()),std::string(cancelled.at("digest").as_string()),execute);}catch(...){rejected=true;}check(rejected&&sends==1,"cancelled proposal executed");}
    std::filesystem::remove(path);std::cout<<"PASS structured tool allowlist, payload-bound confirmation, duplicate confirmation and cancellation\n";
}catch(const std::exception&e){std::cerr<<e.what()<<'\n';return 1;}}
