#include "AccountPreferencesPostgres.h"
namespace webserver::function3 {
phase11::AccountPreferences AccountPreferencesPostgres::load(phase11::UserId user)const {
    const auto rows=sql_.query("SELECT revision,theme,reduced_motion FROM account_preferences WHERE owner_id=$1",{std::to_string(user)});
    if(rows.empty())return {};
    return {std::stoull(rows[0][0]),rows[0][1],rows[0][2]=="t"};
}
phase11::AccountPreferences AccountPreferencesPostgres::save(phase11::UserId user,phase11::AccountPreferences next) {
    if(next.theme!="light"&&next.theme!="dark")throw BusinessError(Failure::Invalid,"unsupported theme");
    sql_.transact([&]{
        const auto owner=std::to_string(user);
        if(sql_.query("SELECT id FROM users WHERE id=$1 AND disabled=false FOR UPDATE",{owner}).empty())
            throw BusinessError(Failure::Unauthenticated,"account unavailable");
        if(load(user).revision!=next.revision)throw BusinessError(Failure::Conflict,"preferences changed; refresh before saving");
        if(next.revision>=9223372036854775807ULL)throw BusinessError(Failure::Conflict,"preference revision limit reached");
        ++next.revision;
        sql_.query("INSERT INTO account_preferences(owner_id,revision,theme,reduced_motion) VALUES($1,$2,$3,$4) "
            "ON CONFLICT(owner_id) DO UPDATE SET revision=EXCLUDED.revision,theme=EXCLUDED.theme,reduced_motion=EXCLUDED.reduced_motion",
            {owner,std::to_string(next.revision),next.theme,next.reducedMotion?"true":"false"});
    });return next;
}
}
