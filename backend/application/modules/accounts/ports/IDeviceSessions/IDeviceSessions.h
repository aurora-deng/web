#pragma once
#include "backend/application/modules/accounts/domain/DeviceTypes/DeviceTypes.h"
namespace webserver::phase11 {
class IDeviceSessions {
public:
    virtual ~IDeviceSessions()=default;
    virtual void issue(const Session&,const DeviceClaim&,TimePoint)=0;
    virtual bool heartbeat(const std::string& tokenHash,TimePoint)=0;
    virtual void activity(const std::string& tokenHash,TimePoint)=0;
    virtual std::string endReason(const std::string& tokenHash)const=0;
    virtual std::vector<AccountDevice> list(UserId,TimePoint)const=0;
    virtual void revoke(UserId,const std::string& device,TimePoint)=0;
};
}
