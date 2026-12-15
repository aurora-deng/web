#pragma once
#include <boost/json.hpp>
#include <regex>
#include <cmath>
namespace nebula::client {
inline bool commonJobCatalogValid(const boost::json::value&value){
    if(!value.is_object())return false;const auto&o=value.as_object();if(o.size()!=6)return false;
    const auto number=[&](const char*key){const auto*p=o.if_contains(key);return p&&p->is_int64()&&p->as_int64()>=0&&p->as_int64()<=20000;};
    const auto*v=o.if_contains("version"),*revision=o.if_contains("revision"),*next=o.if_contains("next"),*jobs=o.if_contains("jobs");
    if(!v||!v->is_int64()||v->as_int64()!=1||!revision||!revision->is_string()||!std::regex_match(std::string(revision->as_string()),std::regex("[a-f0-9]{1,8}_[a-f0-9]{1,8}"))||!number("cursor")||!number("total")||!next||!jobs||!jobs->is_array()||jobs->as_array().size()>50)return false;
    if(!next->is_null()&&(!next->is_int64()||next->as_int64()<=o.at("cursor").as_int64()||next->as_int64()>o.at("total").as_int64()))return false;
    const auto end=o.at("cursor").as_int64()+static_cast<std::int64_t>(jobs->as_array().size()),total=o.at("total").as_int64();
    if(end>total||(next->is_null()?end!=total:next->as_int64()!=end||end>=total))return false;
    const auto text=[](const boost::json::object&row,const char*key,std::size_t n){const auto*p=row.if_contains(key);return p&&p->is_string()&&p->as_string().size()<=n;};
    for(const auto&value:jobs->as_array()){
        if(!value.is_object())return false;const auto&r=value.as_object();if(r.size()!=18||!text(r,"jobId",128)||!std::regex_match(std::string(r.at("jobId").as_string()),std::regex("[A-Za-z0-9_-]{1,128}"))||!text(r,"url",200)||r.at("url").as_string()!=std::string("https://www.zhipin.com/job_detail/")+std::string(r.at("jobId").as_string())+".html")return false;
        for(const auto*name:{"title","company"})if(!text(r,name,640))return false;
        for(const auto*name:{"city","salary","education","experience","industry"})if(!text(r,name,320))return false;
        for(const auto*name:{"updatedAt","contactedAt","submittedAt"})if(!text(r,name,160))return false;
        if(!text(r,"tags",960)||!text(r,"description",48000)||!text(r,"status",40)||!text(r,"submission",40))return false;
        const auto*score=r.if_contains("score"),*complete=r.if_contains("complete");if(!score||(!score->is_null()&&(!score->is_number()||!std::isfinite(score->to_number<double>())||score->to_number<double>()<0||score->to_number<double>()>100))||!complete||!complete->is_bool())return false;
    }return true;
}
}
