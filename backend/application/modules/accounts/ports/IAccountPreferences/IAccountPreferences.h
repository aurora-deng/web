#pragma once
#include "backend/application/modules/accounts/domain/AccountPreferences/AccountPreferences.h"
namespace webserver::phase11 {
class IAccountPreferences {
public:
    virtual ~IAccountPreferences()=default;
    virtual AccountPreferences load(UserId)const=0;
    virtual AccountPreferences save(UserId,AccountPreferences)=0;
};
}
