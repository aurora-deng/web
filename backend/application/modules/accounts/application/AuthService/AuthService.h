#pragma once

#include "backend/application/modules/shared/domain/ApplicationError/ApplicationError.h"
#include "backend/application/modules/accounts/domain/AuthBusinessTypes/AuthBusinessTypes.h"
#include "backend/application/modules/accounts/ports/IAuthBusiness/IAuthBusiness.h"
#include "backend/application/modules/accounts/ports/IUserRepository/IUserRepository.h"
#include "backend/application/modules/accounts/ports/ISessionRepository/ISessionRepository.h"
#include "backend/application/modules/accounts/ports/ICredentialCodec/ICredentialCodec.h"
#include "backend/application/modules/accounts/ports/ILoginRateLimiter/ILoginRateLimiter.h"
#include "backend/application/modules/accounts/domain/AccountTypes/AccountTypes.h"
#include "backend/application/modules/accounts/ports/IDeviceSessions/IDeviceSessions.h"
#include "backend/application/modules/accounts/ports/IDeviceAuthBusiness/IDeviceAuthBusiness.h"

#include <chrono>

namespace webserver::phase11
{

/** Session Token 仍只存在于 HttpOnly Cookie，业务接口只返回安全的会话结果。 */
class AuthService final : public IAuthBusiness, public IDeviceAuthBusiness
{
public:
    AuthService(IUserRepository &users,
                ISessionRepository &sessions,
                ICredentialCodec &credentials,
                ILoginRateLimiter &rateLimiter,
                std::chrono::seconds lifetime = std::chrono::hours(24));

    User registerUser(std::string username,
                      std::string password,
                      std::string displayName,
                      TimePoint now) override;
    LoginSession login(std::string_view username,
                       std::string_view password,
                       TimePoint now,
                       std::string_view origin = {}) override;
    [[nodiscard]] std::optional<RestoredSession> restoreSession(
        std::string_view sessionToken, TimePoint now) const override;
    std::optional<User> authenticate(std::string_view sessionToken,
                                     TimePoint now) const override;
    bool verifyCsrf(std::string_view sessionToken,
                    std::string_view csrfToken,
                    TimePoint now) const override;
    void logout(std::string_view sessionToken, TimePoint now) override;
    User updateProfile(UserId user, std::string displayName,
                       std::string biography) override;
    User updateProfileOnce(UserId user,std::string operation,std::string displayName,std::string biography)override;

    static std::string normalizeUsername(std::string_view username);
    void setDeviceSessions(std::shared_ptr<IDeviceSessions> devices) { devices_=std::move(devices); }
    LoginSession loginDevice(std::string_view,std::string_view,TimePoint,std::string_view,DeviceClaim)override;
    std::string deviceEndReason(std::string_view)const override;
    std::vector<AccountDevice> devices(UserId,TimePoint)const override;
    void revokeDevice(UserId,const std::string&,TimePoint)override;
    void deviceActivity(std::string_view,TimePoint)override;

private:
    IUserRepository &users_;
    ISessionRepository &sessions_;
    ICredentialCodec &credentials_;
    ILoginRateLimiter &rateLimiter_;
    std::chrono::seconds lifetime_;
    std::shared_ptr<IDeviceSessions> devices_;

    [[nodiscard]] std::string deriveCsrfToken(
        std::string_view sessionToken) const;
};

} // namespace webserver::phase11
