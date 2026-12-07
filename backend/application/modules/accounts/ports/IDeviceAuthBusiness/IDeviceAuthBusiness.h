#pragma once
#include "backend/application/modules/accounts/domain/DeviceTypes/DeviceTypes.h"
#include "backend/application/modules/accounts/domain/AuthBusinessTypes/AuthBusinessTypes.h"
namespace webserver::phase11 {
class IDeviceAuthBusiness {
public:
    virtual ~IDeviceAuthBusiness()=default;
    virtual LoginSession loginDevice(std::string_view,std::string_view,TimePoint,std::string_view,DeviceClaim)=0;
    virtual std::string deviceEndReason(std::string_view)const=0;
    virtual std::vector<AccountDevice> devices(UserId,TimePoint)const=0;
    virtual void revokeDevice(UserId,const std::string&,TimePoint)=0;
    virtual void deviceActivity(std::string_view,TimePoint)=0;
};
}
