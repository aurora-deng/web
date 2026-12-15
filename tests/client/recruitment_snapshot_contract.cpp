#include "client/companion/RecruitmentSnapshot/RecruitmentSnapshot.h"
#include <iostream>
#include <stdexcept>
using namespace nebula::client;
void check(bool value,const char*name){if(!value)throw std::runtime_error(name);std::cout<<"PASS "<<name<<'\n';}
int main(){try{
    auto sample=boost::json::parse(R"({"version":1,"revision":"fixture_1","event":"preview_ready","phase":"idle","total":1,"done":0,"resumeName":"synthetic.pdf","note":"synthetic only","jobs":[{"jobId":"one","url":"https://www.zhipin.com/job_detail/one.html","title":"Synthetic role","company":"Synthetic company","recipient":"Synthetic recruiter","score":75,"eligible":true,"complete":true,"reasons":["Synthetic match"]}],"messages":[{"jobId":"one","kind":"resume","preview":"Synthetic attachment request"}]})");
    check(recruitmentSnapshotValid(sample),"bounded job and message preview accepted");
    for(const auto*phase:{"apply","contact","watch","greeting"}){auto running=sample;running.as_object()["phase"]=phase;check(recruitmentSnapshotValid(running),"original automation phase is accepted by the client status contract");}
    auto withJd=sample;withJd.as_object().at("jobs").as_array()[0].as_object()["description"]="Synthetic persisted full JD";check(recruitmentSnapshotValid(withJd),"saved JD preview accepted without requiring an application draft");
    withJd.as_object().at("jobs").as_array()[0].as_object()["description"]=std::string(16001,'x');check(!recruitmentSnapshotValid(withJd),"JD preview byte cap enforced");
    withJd=sample;withJd.as_object().at("jobs").as_array()[0].as_object()["unexpected"]="not a JD";check(!recruitmentSnapshotValid(withJd),"unknown job fields are still rejected");
    check(recruitmentSnapshotValid(boost::json::parse(R"({"available":false})")),"missing extension snapshot is an explicit waiting state");
    auto changed=sample;changed.as_object()["profile"]="not allowed";check(!recruitmentSnapshotValid(changed),"profile and unknown root fields rejected");
    changed=sample;changed.as_object()["event"]="submitted";check(!recruitmentSnapshotValid(changed),"page cannot report an application success through preview schema");
    changed=sample;changed.as_object().at("jobs").as_array()[0].as_object()["url"]="https://untrusted.invalid/";check(!recruitmentSnapshotValid(changed),"job links stay canonical and BOSS-only");
    changed=sample;changed.as_object().at("jobs").as_array()[0].as_object()["score"]=101;check(!recruitmentSnapshotValid(changed),"invalid scores rejected");
    changed=sample;changed.as_object().at("messages").as_array()[0].as_object()["preview"]=std::string(641,'x');check(!recruitmentSnapshotValid(changed),"message text byte cap enforced");
    changed=sample;auto&rows=changed.as_object().at("jobs").as_array();while(rows.size()<11)rows.push_back(sample.as_object().at("jobs").as_array()[0]);check(!recruitmentSnapshotValid(changed),"oversized batches rejected");
    changed=sample;changed.as_object()["revision"]="../escape";check(!recruitmentSnapshotValid(changed),"revision is an identifier rather than a path");
    return 0;
}catch(const std::exception&error){std::cerr<<error.what()<<'\n';return 1;}}
