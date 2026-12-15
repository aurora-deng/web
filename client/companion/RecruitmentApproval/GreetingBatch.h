#pragma once
#include "RecruitmentApproval.h"
#include <chrono>
#include <set>

namespace nebula::client {
// Consent covers this finite list and this site-side effect only. It is never
// persisted as an automatically resumable task after closing the browser.
struct GreetingBatch {
    static constexpr const char* policy="boss_account_default_greeting_and_online_resume";
    boost::json::array targets,results;
    RecruitmentBinding scope,effectScope;
    std::string id,nonce,digest,state="pending",note,expected,receipt,execution;
    std::size_t index{};
    std::int64_t expires{},runExpires{};
    bool busy{},settingsChecked{},awaitNavigation{};
    std::chrono::steady_clock::time_point due{},next{};

    static boost::json::array validate(const boost::json::value& value,const boost::json::array& ids){
        if(!value.is_array()||value.as_array().empty()||value.as_array().size()>20||value.as_array().size()!=ids.size())throw std::runtime_error("Invalid greeting targets");
        std::set<std::string> seen;
        for(std::size_t i=0;i<ids.size();++i){
            if(!ids[i].is_string()||!value.as_array()[i].is_object())throw std::runtime_error("Invalid greeting target");
            const auto& row=value.as_array()[i].as_object();
            const auto valid=RecruitmentApproval::validateDraft(row);
            if(valid.at("kind")!="greeting"||valid.at("jobId")!=ids[i]||!seen.insert(std::string(ids[i].as_string())).second)throw std::runtime_error("Greeting target changed");
        }
        return value.as_array();
    }
    GreetingBatch(boost::json::array rows,RecruitmentBinding binding,std::int64_t now):targets(std::move(rows)),scope(std::move(binding)),id(randomToken()),nonce(randomToken()),expires(now+120){
        digest=sha256("greeting-batch-v1\n"+boost::json::serialize(targets));
    }
    bool active()const{return state=="checking"||state=="running";}
    bool confirm(const std::string& wantedId,const std::string& wantedDigest,const std::string& wantedNonce,bool acknowledged,const RecruitmentBinding& binding,std::int64_t now){
        if(state!="pending"||!acknowledged||wantedId!=id||wantedDigest!=digest||wantedNonce!=nonce||now>expires||binding.owner!=scope.owner||binding.session!=scope.session||binding.epoch!=scope.epoch)return false;
        state="checking";runExpires=now+1200;nonce.clear();return true;
    }
    boost::json::value publicView()const{
        boost::json::object result{{"id",id},{"digest",digest},{"state",state},{"targets",targets},{"results",results},{"index",index},{"expires",expires},{"note",note}};
        if(state=="pending")result["nonce"]=nonce;return result;
    }
};
}
