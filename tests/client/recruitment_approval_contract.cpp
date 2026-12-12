#include "client/companion/RecruitmentApproval/RecruitmentApproval.h"
#include <iostream>
#include <fstream>
using namespace nebula::client;
namespace {
void check(bool value,const char*name){if(!value)throw std::runtime_error(name);std::cout<<"PASS "<<name<<'\n';}
template<class Work>bool rejects(Work work){try{work();return false;}catch(const std::exception&){return true;}}
std::string text(const boost::json::value&row,const char*name){return std::string(row.as_object().at(name).as_string());}
}
int wmain(int argc,wchar_t**argv){try{
    if(argc!=2)return 2;const auto root=std::filesystem::absolute(argv[1]);RecruitmentApproval actions(root);
    RecruitmentBinding scope{std::string(64,'a'),std::string(64,'b'),1};
    boost::json::object arguments{{"contextDigest",std::string(64,'e')},{"kind","message"},{"jobId","synthetic_one"},{"title","Synthetic role"},{"company","Synthetic company"},{"recipient","Synthetic recruiter"},{"message","Synthetic reviewed text"},{"resumeName",""}};
    auto proposal=actions.propose(arguments,scope,100);const auto id=text(proposal,"id"),digest=text(proposal,"digest"),nonce=text(proposal,"nonce");
    check(text(proposal,"state")=="pending","proposal alone cannot execute an external action");
    check(rejects([&]{actions.claim(id,std::string(64,'c'),nonce,scope,101);})&&text(actions.inspect(id,scope),"state")=="pending","changing the reviewed digest does not claim an attempt");
    check(rejects([&]{actions.claim(id,digest,std::string(64,'d'),scope,101);}),"confirmation requires the exact native-issued nonce");
    auto changed=scope;changed.epoch++;check(rejects([&]{actions.claim(id,digest,nonce,changed,101);}),"document epoch changes invalidate confirmation");
    changed=scope;changed.session=std::string(64,'c');check(rejects([&]{actions.claim(id,digest,nonce,changed,101);}),"browser session changes invalidate confirmation");
    check(rejects([&]{actions.claim(id,digest,nonce,scope,221);}),"confirmation expires before any attempt is persisted");
    const auto first=actions.claim(id,digest,nonce,scope,102);check(first.as_object().at("claimed").as_bool(),"native claim is durably persisted before execution");
    unsigned repeated{};for(int n=0;n<10;++n)if(actions.claim(id,digest,nonce,scope,103).as_object().at("claimed").as_bool())++repeated;
    check(!repeated,"repeated confirmations cannot claim the same action twice");
    RecruitmentApproval restarted(root);check(text(restarted.propose(arguments,scope,110),"state")=="attempted"&&!restarted.claim(id,digest,nonce,scope,111).as_object().at("claimed").as_bool(),"restart preserves unknown attempts instead of making them retryable");
    const auto result=restarted.finish(id,scope,"observed","Synthetic matching website message; delivery unverified");check(text(result,"state")=="observed"&&!result.as_object().at("result").as_object().at("deliveryVerified").as_bool(),"matching page evidence is not mislabeled as verified delivery");
    arguments["message"]="Synthetic cancellation";auto cancel=actions.propose(arguments,scope,120);actions.cancel(text(cancel,"id"),scope);check(!actions.claim(text(cancel,"id"),text(cancel,"digest"),text(cancel,"nonce"),scope,121).as_object().at("claimed").as_bool(),"cancelling a pending proposal prevents execution");
    check(rejects([&]{actions.inspect("../outside",scope);})&&!std::filesystem::exists(root/L"outside.lock"),"invalid identifiers cannot become filesystem paths");
    changed=scope;changed.owner=std::string(64,'c');check(rejects([&]{actions.inspect(id,changed);}),"another owner cannot read the proposal");
    arguments["message"]="Synthetic no-click outcome";auto stopped=actions.propose(arguments,scope,130);const auto stoppedId=text(stopped,"id");actions.claim(stoppedId,text(stopped,"digest"),text(stopped,"nonce"),scope,131);actions.finish(stoppedId,scope,"not_sent","Synthetic trusted no-click evidence");
    const auto fresh=actions.propose(arguments,scope,132);check(text(fresh,"nonce")!=text(stopped,"nonce")&&fresh.as_object().at("history").as_array().size()==1,"explicit preparation after a proven no-click result keeps history and issues a new nonce");
    check(rejects([&]{actions.claim(stoppedId,text(stopped,"digest"),text(stopped,"nonce"),scope,133);}),"the previous confirmation cannot execute a freshly prepared attempt");
    bool encrypted=true;for(const auto&entry:std::filesystem::recursive_directory_iterator(root))if(entry.path().extension()==L".bin"){std::ifstream input(entry.path(),std::ios::binary);const std::string bytes((std::istreambuf_iterator<char>(input)),{});encrypted&=bytes.find("Synthetic reviewed text")==std::string::npos;}
    check(encrypted,"reviewed messages are encrypted in private native storage");
    return 0;
}catch(const std::exception&error){std::cerr<<error.what()<<'\n';return 1;}}
