#include "AccountDevicePostgres.h"
#include "backend/application/modules/shared/domain/ApplicationError/ApplicationError.h"
namespace webserver::function3 {
using namespace phase11;
namespace {
std::int64_t millis(TimePoint time){return std::chrono::duration_cast<std::chrono::milliseconds>(time.time_since_epoch()).count();}
std::vector<AccountDevice> readDevices(const SqlRows& rows){std::vector<AccountDevice> result;for(const auto& r:rows)result.push_back({r[0],r[1],r[2],std::stoll(r[3]),std::stoll(r[4]),r[5]=="t"});return result;}
}
void AccountDevicePostgres::revokeInside(UserId user,const std::string& device,std::int64_t time,const std::string& reason) {
    sql_.requireTransaction();const auto owner=std::to_string(user),when=std::to_string(time);
    sql_.query("UPDATE account_devices SET connected=false,lease_until_ms=$3,revision=revision+1 WHERE owner_id=$1 AND id=$2",{owner,device,when});
    sql_.query("UPDATE user_sessions SET revoked_at=to_timestamp($3::double precision/1000) WHERE revoked_at IS NULL AND id IN "
        "(SELECT session_id FROM device_session_bindings WHERE owner_id=$1 AND device_id=$2)",{owner,device,when});
    sql_.query("UPDATE device_session_bindings SET revocation_reason=$3 WHERE owner_id=$1 AND device_id=$2 AND revocation_reason=''",{owner,device,reason});
    if(onRevoked_)sql_.afterCommit([callback=onRevoked_,user]{callback(user);});
}
void AccountDevicePostgres::admit(UserId user,const DeviceClaim& device,std::int64_t time) {
    sql_.requireTransaction();const auto owner=std::to_string(user),when=std::to_string(time);
    const auto actor=sql_.query("SELECT id FROM users WHERE id=$1 AND disabled=false FOR UPDATE",{owner});
    if(actor.empty())throw ApplicationError(ErrorCode::Unauthenticated,"account unavailable");
    sql_.query("INSERT INTO account_device_limits(owner_id) VALUES($1) ON CONFLICT DO NOTHING",{owner});
    const auto rules=sql_.query("SELECT pc_limit,mobile_limit,total_limit FROM account_device_limits WHERE owner_id=$1",{owner}).at(0);
    const auto current=sql_.query("SELECT device_class FROM account_devices WHERE owner_id=$1 AND id=$2",{owner,device.id});
    if(!current.empty()&&current[0][0]!=device.kind)throw ApplicationError(ErrorCode::Conflict,"device class cannot be changed while bound");
    sql_.query("UPDATE account_devices d SET connected=false WHERE owner_id=$1 AND (lease_until_ms<=$2::bigint OR NOT EXISTS "
        "(SELECT 1 FROM device_session_bindings b JOIN user_sessions s ON s.id=b.session_id WHERE b.owner_id=d.owner_id "
        "AND b.device_id=d.id AND s.revoked_at IS NULL AND s.expires_at>to_timestamp($2::double precision/1000)))",{owner,when});
    const auto all=readDevices(sql_.query("SELECT id,device_class,label,last_activity_ms,lease_until_ms,connected FROM account_devices WHERE owner_id=$1 AND connected=true",{owner}));
    const DeviceLimits limits{static_cast<unsigned>(std::stoul(rules[0])),static_cast<unsigned>(std::stoul(rules[1])),static_cast<unsigned>(std::stoul(rules[2]))};
    for(const auto& victim:devicesToReplace(all,device,limits))revokeInside(user,victim,time,"device_replaced");
    sql_.query("INSERT INTO account_devices(owner_id,id,device_class,label,last_activity_ms,lease_until_ms,connected) "
        "VALUES($1,$2,$3,$4,$5,$6,true) ON CONFLICT(owner_id,id) DO UPDATE SET label=EXCLUDED.label,"
        "lease_until_ms=EXCLUDED.lease_until_ms,connected=true,revision=account_devices.revision+1",
        {owner,device.id,device.kind,device.label,when,std::to_string(time+120000)});
}
void AccountDevicePostgres::issue(const Session& session,const DeviceClaim& device,TimePoint now) {
    if(!validDevice(device))throw ApplicationError(ErrorCode::InvalidArgument,"invalid device claim");
    sql_.transact([&]{
        admit(session.userId,device,millis(now));
        sql_.query("INSERT INTO user_sessions(id,user_id,token_hash,csrf_hash,created_at,expires_at) "
            "VALUES($1,$2,$3,$4,to_timestamp($5::double precision/1000),to_timestamp($6::double precision/1000)) "
            "ON CONFLICT(id) DO NOTHING",{session.id,std::to_string(session.userId),session.tokenHash,session.csrfHash,
                std::to_string(millis(session.createdAt)),std::to_string(millis(session.expiresAt))});
        if(sql_.query("SELECT 1 FROM user_sessions WHERE id=$1 AND user_id=$2 AND token_hash=$3 AND revoked_at IS NULL",{session.id,std::to_string(session.userId),session.tokenHash}).empty())
            throw ApplicationError(ErrorCode::Conflict,"session identity changed");
        sql_.query("INSERT INTO device_session_bindings(session_id,owner_id,device_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",{session.id,std::to_string(session.userId),device.id});
        sql_.query("UPDATE account_devices SET last_activity_ms=$3 WHERE owner_id=$1 AND id=$2",{std::to_string(session.userId),device.id,std::to_string(millis(now))});
    });
}
bool AccountDevicePostgres::heartbeat(const std::string& hash,TimePoint now) {
    const auto rows=sql_.query("SELECT b.owner_id,b.device_id,d.device_class,d.label,d.connected,d.lease_until_ms "
        "FROM device_session_bindings b JOIN user_sessions s ON s.id=b.session_id JOIN account_devices d "
        "ON d.owner_id=b.owner_id AND d.id=b.device_id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND b.revocation_reason=''",{hash});
    if(rows.empty())return false;
    const auto r=rows[0];const auto time=millis(now);
    if(r[4]!="t"||std::stoll(r[5])<=time) {
        bool allowed=true;
        sql_.transact([&]{
            // An eviction racing a reconnect must not resurrect its revoked session.
            sql_.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",{r[0]});
            const auto still=sql_.query("SELECT 1 FROM user_sessions s JOIN device_session_bindings b ON b.session_id=s.id "
                "WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND b.revocation_reason=''",{hash});
            if(still.empty()){allowed=false;return;}
            admit(std::stoull(r[0]),{r[1],r[2],r[3]},time);
        });return allowed;
    }
    if(std::stoll(r[5])<time+60000)sql_.query("UPDATE account_devices SET lease_until_ms=$3 WHERE owner_id=$1 AND id=$2 AND connected=true",{r[0],r[1],std::to_string(time+120000)});
    return true;
}
void AccountDevicePostgres::activity(const std::string& hash,TimePoint now) {
    sql_.query("UPDATE account_devices d SET last_activity_ms=GREATEST(last_activity_ms,$2::bigint) FROM device_session_bindings b,user_sessions s "
        "WHERE s.token_hash=$1 AND s.id=b.session_id AND s.revoked_at IS NULL AND b.revocation_reason='' AND d.owner_id=b.owner_id AND d.id=b.device_id",{hash,std::to_string(millis(now))});
}
std::string AccountDevicePostgres::endReason(const std::string& hash)const {
    const auto rows=sql_.query("SELECT revocation_reason FROM device_session_bindings b JOIN user_sessions s ON s.id=b.session_id WHERE s.token_hash=$1",{hash});
    return rows.empty()?"unbound":rows[0][0];
}
std::vector<AccountDevice> AccountDevicePostgres::list(UserId owner,TimePoint now)const {
    return readDevices(sql_.query("SELECT id,device_class,label,last_activity_ms,lease_until_ms,"
        "(connected AND lease_until_ms>$2::bigint AND EXISTS (SELECT 1 FROM device_session_bindings b JOIN user_sessions s ON s.id=b.session_id "
        "WHERE b.owner_id=account_devices.owner_id AND b.device_id=account_devices.id AND b.revocation_reason='' AND s.revoked_at IS NULL "
        "AND s.expires_at>to_timestamp($2::double precision/1000))) FROM account_devices WHERE owner_id=$1 ORDER BY last_activity_ms DESC LIMIT 200",{std::to_string(owner),std::to_string(millis(now))}));
}
void AccountDevicePostgres::revoke(UserId owner,const std::string& device,TimePoint now) {
    sql_.transact([&]{sql_.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",{std::to_string(owner)});revokeInside(owner,device,millis(now),"device_signed_out");});
}
}
