#pragma once
#include "backend/application/modules/accounts/ports/IAccountPreferences/IAccountPreferences.h"
#include "backend/application/modules/shared/infrastructure/SqlContext/SqlContext.h"
namespace webserver::function3 {
class AccountPreferencesPostgres final:public phase11::IAccountPreferences {
public:
    explicit AccountPreferencesPostgres(SqlContext& sql):sql_(sql){}
    phase11::AccountPreferences load(phase11::UserId)const override;
    phase11::AccountPreferences save(phase11::UserId,phase11::AccountPreferences)override;
private:SqlContext& sql_;
};
}
