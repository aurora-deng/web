#include "client/companion/RecruitmentApproval/GreetingBatch.h"
#include <iostream>
#include <stdexcept>
using namespace nebula::client;
void check(bool value){if(!value)throw std::runtime_error("Synthetic greeting consent failure");}
int main(){try{
    boost::json::object target{{"kind","greeting"},{"jobId","synthetic_one"},{"title","Synthetic role"},{"company","Synthetic company"},{"recipient","该岗位招聘方"},{"message",GreetingBatch::policy},{"resumeName",""}};
    const boost::json::array ids{"synthetic_one"};const auto rows=GreetingBatch::validate(boost::json::array{target},ids);RecruitmentBinding scope{std::string(64,'a'),std::string(64,'b'),1};
    GreetingBatch batch(rows,scope,100);check(batch.state=="pending"&&!batch.active());check(!batch.confirm(batch.id,batch.digest,batch.nonce,false,scope,101));
    check(!batch.confirm(batch.id,"tampered",batch.nonce,true,scope,101));check(!batch.confirm(batch.id,batch.digest,"tampered",true,scope,101));
    auto other=scope;other.owner=std::string(64,'c');check(!batch.confirm(batch.id,batch.digest,batch.nonce,true,other,101));other=scope;++other.epoch;check(!batch.confirm(batch.id,batch.digest,batch.nonce,true,other,101));
    check(!batch.confirm(batch.id,batch.digest,batch.nonce,true,scope,221));const auto nonce=batch.nonce;check(batch.confirm(batch.id,batch.digest,nonce,true,scope,101));check(batch.active());check(!batch.confirm(batch.id,batch.digest,nonce,true,scope,102));check(!batch.publicView().as_object().contains("nonce"));
    for(const auto*name:{"message","resumeName","recipient","kind"}){auto changed=target;changed[name]="unapproved";bool rejected=false;try{GreetingBatch::validate(boost::json::array{changed},ids);}catch(...){rejected=true;}check(rejected);}
    bool rejected=false;try{GreetingBatch::validate(boost::json::array{target,target},boost::json::array{"synthetic_one","synthetic_one"});}catch(...){rejected=true;}check(rejected);
    rejected=false;try{GreetingBatch::validate(boost::json::array{target},boost::json::array{"different"});}catch(...){rejected=true;}check(rejected);
    std::cout<<"PASS 17 finite greeting consent checks; no external effects\n";return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
