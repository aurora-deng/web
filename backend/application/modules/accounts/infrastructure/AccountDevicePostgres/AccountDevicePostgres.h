#pragma once
#include "backend/application/modules/accounts/ports/IDeviceSessions/IDeviceSessions.h"
#include "backend/application/modules/shared/infrastructure/SqlContext/SqlContext.h"
namespace webserver::function3 {
class AccountDevicePostgres final:public phase11::IDeviceSessions {
public:
    explicit AccountDevicePostgres(SqlContext& sql):sql_(sql){}
    void setOnRevoked(std::function<void(phase11::UserId)> callback){onRevoked_=std::move(callback);}
    void issue(const phase11::Session&,const phase11::DeviceClaim&,phase11::TimePoint)override;
    bool heartbeat(const std::string&,phase11::TimePoint)override;
    void activity(const std::string&,phase11::TimePoint)override;
    std::string endReason(const std::string&)const override;
    std::vector<phase11::AccountDevice> list(phase11::UserId,phase11::TimePoint)const override;
    void revoke(phase11::UserId,const std::string&,phase11::TimePoint)override;
private:
    void admit(phase11::UserId,const phase11::DeviceClaim&,std::int64_t);
    void revokeInside(phase11::UserId,const std::string&,std::int64_t,const std::string&);
    SqlContext& sql_;
    std::function<void(phase11::UserId)> onRevoked_;
};
}
