#pragma once
#include <boost/json.hpp>
#include <cmath>
#include <regex>
#include <string>
#include <string_view>
namespace nebula::client {
inline bool recruitmentSnapshotValid(const boost::json::value&value){
    if(!value.is_object())return false;const auto&o=value.as_object();
    if(o.size()==1){const auto*a=o.if_contains("available");return a&&a->is_bool()&&!a->as_bool();}
    if(o.size()!=10)return false;
    const auto text=[](const boost::json::object&row,const char*key,std::size_t limit){const auto*p=row.if_contains(key);return p&&p->is_string()&&p->as_string().size()<=limit;};
    const auto choice=[](const boost::json::object&row,const char*key,std::initializer_list<std::string_view>values){const auto*p=row.if_contains(key);if(!p||!p->is_string())return false;for(auto expected:values)if(p->as_string()==expected)return true;return false;};
    const auto number=[](const boost::json::object&row,const char*key,int maximum){const auto*p=row.if_contains(key);return p&&p->is_int64()&&p->as_int64()>=0&&p->as_int64()<=maximum;};
    const auto*v=o.if_contains("version");if(!v||!v->is_int64()||v->as_int64()!=1)return false;
    if(!text(o,"revision",64)||!std::regex_match(std::string(o.at("revision").as_string()),std::regex("[A-Za-z0-9_-]{1,64}"))||
       !choice(o,"event",{"sync","progress","paused","error","messages","preview_ready"})||!choice(o,"phase",{"idle","search","review","apply","contact","watch","greeting","paused"})||
       !number(o,"total",20000)||!number(o,"done",20000)||!text(o,"resumeName",640)||!text(o,"note",640))return false;
    const auto*jobs=o.if_contains("jobs"),*messages=o.if_contains("messages");if(!jobs||!jobs->is_array()||jobs->as_array().size()>10||!messages||!messages->is_array()||messages->as_array().size()>10)return false;
    const std::regex id("[A-Za-z0-9_-]{1,128}");
    for(const auto&value:jobs->as_array()){
        if(!value.is_object())return false;const auto&row=value.as_object();if((row.size()!=9&&row.size()!=10)||!text(row,"jobId",128)||!std::regex_match(std::string(row.at("jobId").as_string()),id)||
           !text(row,"url",200)||row.at("url").as_string()!=std::string("https://www.zhipin.com/job_detail/")+std::string(row.at("jobId").as_string())+".html"||
           !text(row,"title",640)||!text(row,"company",640)||!text(row,"recipient",320))return false;
        if(row.size()==10&&!text(row,"description",16000))return false;
        for(const auto*name:{"eligible","complete"}){const auto*p=row.if_contains(name);if(!p||!p->is_bool())return false;}
        const auto*score=row.if_contains("score"),*reasons=row.if_contains("reasons");if(!score||!score->is_number()||!std::isfinite(score->to_number<double>())||score->to_number<double>()<0||score->to_number<double>()>100||!reasons||!reasons->is_array()||reasons->as_array().size()>3)return false;
        for(const auto&reason:reasons->as_array())if(!reason.is_string()||reason.as_string().size()>480)return false;
    }
    for(const auto&value:messages->as_array()){
        if(!value.is_object())return false;const auto&row=value.as_object();if(row.size()!=3||!text(row,"jobId",128)||!std::regex_match(std::string(row.at("jobId").as_string()),id)||!text(row,"preview",640)||!choice(row,"kind",{"automatic","rejected","interview","resume","review"}))return false;
    }
    return true;
}
}
