#include "shared/privacy/Redactor/Redactor.h"
#include <iostream>
#include <chrono>
#include <set>
#include <sstream>
#include <iomanip>
using nebula::privacy::Redactor;
int main(){try{
    const std::vector<std::pair<std::string,std::string>> samples{
        {"电话 19900000000","19900000000"},
        {"证件 110101199001011234","110101199001011234"},
        {"联系 learner@example.test","learner@example.test"},
        {"银行卡 6222021001012345","6222021001012345"},
        {"请问张同学明天来吗","张同学"},
        {"地址 北京市朝阳区幸福路88号","北京市朝阳区幸福路88号"},
        {"访问 192.0.2.34","192.0.2.34"},
        {"设备 02:00:5e:10:00:01","02:00:5e:10:00:01"},
        {"IPv6 2001:db8::1","2001:db8::1"},
        {"loopback ::1","::1"},
        {"文件 C:\\Users\\Synthetic\\notes\\report.txt","Synthetic"},
        {"文件 /home/synthetic/notes/report.txt","synthetic"},
        {"网址 https://example.test/task?token=synthetic-value","synthetic-value"},
        {"凭据 sk-synthetic-not-a-real-key-0000000000","sk-synthetic"},
        {"学号：202612040001","202612040001"},
        {"工号 20261204","20261204"},
        {"请 @小明 查看今天安排","@小明"}};
    const auto start=std::chrono::steady_clock::now();unsigned checked=0;std::set<std::string> corpus;
    for(unsigned index=0;index<204;index++){
        auto sample=samples[index%samples.size()];
        const auto category=index%samples.size();
        auto set=[&](std::string prefix,std::string sensitive){sample={std::move(prefix)+sensitive,std::move(sensitive)};};
        std::ostringstream hex;hex<<std::hex<<index+1;
        switch(category){
        case 0:set(index%2?"电话 +86 ":"电话 ",std::to_string(19900000000ULL+index));break;
        case 1:set("证件 ",std::to_string(110101199001010000ULL+index));break;
        case 2:set("联系 ","learner"+std::to_string(index)+"@example.test");break;
        case 3:set("银行卡 ",std::to_string(6222021001000000ULL+index));break;
        case 4:{const std::string name=index%2?"王女士":"张同学";set("请问 ",name);break;}
        case 5:set("地址 ",(index%2?"北京市朝阳区幸福路":"广东省深圳市南山区科技路")+std::to_string(index+1)+"号");break;
        case 6:set("访问 ","192.0.2."+std::to_string(index+1));break;
        case 7:{std::ostringstream mac;mac<<"02:00:5e:10:00:"<<std::hex<<std::setw(2)<<std::setfill('0')<<index;set("设备 ",mac.str());break;}
        case 8:set("IPv6 ","2001:db8::"+hex.str());break;
        case 10:sample={"文件 C:\\Users\\Synthetic"+std::to_string(index)+"\\notes\\report.txt","Synthetic"+std::to_string(index)};break;
        case 11:sample={"文件 /home/synthetic"+std::to_string(index)+"/notes/report.txt","synthetic"+std::to_string(index)};break;
        case 12:set("网址 https://example.test/task?token=","synthetic-value-"+std::to_string(index));break;
        case 13:set("凭据 ","sk-synthetic-not-a-real-key-"+std::to_string(index));break;
        case 14:set("学号：",std::to_string(202612040000ULL+index));break;
        case 15:set("工号 ",std::to_string(20260000+index));break;
        default:break;
        }
        const auto input=sample.first+"\n这是一条合成学习记录，请保留后半句。样本 "+std::to_string(index);
        corpus.insert(input);
        const auto result=Redactor::apply(input);
        if(!result.changed||result.text.find(sample.second)!=std::string::npos||
           Redactor::apply(result.text).text!=result.text||result.text.find("请保留后半句")==std::string::npos)
            throw std::runtime_error("redaction sample category "+std::to_string(index%samples.size()));
        ++checked;
    }
    if(corpus.size()!=204)throw std::runtime_error("synthetic corpus must contain distinct samples");
    if(Redactor::apply("下午 12:30:45 上课").changed)throw std::runtime_error("clock is not an IPv6 address");
    bool rejected=false;try{Redactor::apply(std::string(32769,'a'));}catch(const std::invalid_argument&){rejected=true;}
    if(!rejected)throw std::runtime_error("input limit");
    const auto elapsed=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now()-start).count();
    std::cout<<"PASS "<<checked<<" synthetic samples, repeat redaction, input limit; rules="<<nebula::privacy::rulesSha256<<"; elapsedMs="<<elapsed<<'\n';
    return 0;
}catch(const std::exception& error){std::cerr<<"FAIL "<<error.what()<<'\n';return 1;}}
