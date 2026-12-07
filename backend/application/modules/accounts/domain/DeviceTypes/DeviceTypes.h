#pragma once
#include "backend/application/modules/accounts/domain/AccountTypes/AccountTypes.h"
#include <algorithm>
#include <stdexcept>
namespace webserver::phase11 {
struct DeviceClaim {std::string id,kind,label;};
struct AccountDevice {std::string id,kind,label;std::int64_t lastActivity{},leaseUntil{};bool connected{};};
struct DeviceLimits {unsigned pc{2},mobile{3},total{5};};
inline bool validDevice(const DeviceClaim& d) {
    return d.id.size()==64&&d.id.find_first_not_of("0123456789abcdef")==std::string::npos&&
        (d.kind=="pc"||d.kind=="mobile")&&!d.label.empty()&&d.label.size()<=64&&d.label.find_first_of("\r\n") == std::string::npos;
}
inline std::vector<std::string> devicesToReplace(std::vector<AccountDevice> active,const DeviceClaim& incoming,DeviceLimits limits) {
    if(!validDevice(incoming)||!limits.pc||!limits.mobile||!limits.total||limits.pc>100||limits.mobile>100||limits.total>200)
        throw std::invalid_argument("invalid device policy");
    std::erase_if(active,[&](const auto& d){return !d.connected||d.id==incoming.id;});
    std::sort(active.begin(),active.end(),[](const auto& a,const auto& b){return std::pair(a.lastActivity,a.id)<std::pair(b.lastActivity,b.id);});
    std::vector<std::string> victims;
    const unsigned maximum=incoming.kind=="pc"?limits.pc:limits.mobile;
    while(std::count_if(active.begin(),active.end(),[&](const auto& d){return d.kind==incoming.kind;})>=maximum) {
        const auto first=std::find_if(active.begin(),active.end(),[&](const auto& d){return d.kind==incoming.kind;});
        victims.push_back(first->id);active.erase(first);
    }
    while(active.size()>=limits.total){
        const auto first=std::find_if(active.begin(),active.end(),[&](const auto& d){return d.kind==incoming.kind;});
        if(first==active.end())throw std::invalid_argument("no same-class device available for replacement");
        victims.push_back(first->id);active.erase(first);
    }
    return victims;
}
}
