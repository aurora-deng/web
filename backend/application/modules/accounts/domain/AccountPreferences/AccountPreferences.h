#pragma once
#include "backend/application/modules/shared/domain/IdentityTypes/IdentityTypes.h"
namespace webserver::phase11 {
struct AccountPreferences {
    std::uint64_t revision{};
    std::string theme{"dark"};
    bool reducedMotion{};
};
}
