#include "AssistantModelsPostgres.h"

namespace webserver::function3 {
namespace {
const std::string connectionFields="id::text,source,display_name,model_id,base_url,coalesce(secret_ref::text,''),version";

ModelConnectionEntry connectionRow(const std::vector<std::string>& row) {
    return {row[0],row[1],row[2],row[3],row[4],row[5],std::stoull(row[6])};
}
}

std::vector<AssistantModelEntry> AssistantModelsPostgres::configured() const {
    const auto rows = sql_.query(
        "SELECT u.id,n.id,v.id,n.name,v.runtime,u.display_name,coalesce(v.parameter_count,0),coalesce(v.context_window,0) "
        "FROM users u JOIN model_bindings b ON b.ai_user_id=u.id "
        "JOIN model_nodes n ON n.id=b.model_node_id JOIN model_versions v ON v.id=n.active_version_id "
        "WHERE u.ai_account AND NOT u.disabled AND v.state='active' "
        "ORDER BY v.parameter_count ASC NULLS LAST,u.id LIMIT 64");
    std::vector<AssistantModelEntry> result;
    result.reserve(rows.size());
    for (const auto& row : rows)
        result.push_back({std::stoull(row[0]),std::stoull(row[1]),std::stoull(row[2]),row[3],row[4],row[5],
            std::stoull(row[6]),std::stoull(row[7])});
    return result;
}

ModelRegistryState AssistantModelsPostgres::registry(Id owner) const {
    const auto actor=std::to_string(owner);
    ModelRegistryState result;
    for (const auto& row:sql_.query("SELECT "+connectionFields+
            " FROM assistant_model_connections WHERE owner_id=$1 ORDER BY display_name,id LIMIT 32",{actor}))
        result.connections.push_back(connectionRow(row));
    const auto rows=sql_.query("SELECT coalesce(ai_account_id,0),coalesce(connection_id::text,'') "
        "FROM assistant_model_defaults WHERE owner_id=$1",{actor});
    if(!rows.empty()) {
        result.defaultAccount=std::stoull(rows.front()[0]);
        result.defaultConnection=rows.front()[1];
    }
    return result;
}

ModelConnectionEntry AssistantModelsPostgres::saveConnection(Id owner,const ModelConnectionEntry& entry) {
    ModelConnectionEntry saved;
    const auto actor=std::to_string(owner);
    sql_.transact([&]{
        sql_.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",{actor});
        const auto existing=sql_.query("SELECT "+connectionFields+
            " FROM assistant_model_connections WHERE owner_id=$1 AND id=$2::uuid",{actor,entry.id});
        const std::vector<std::string> values{actor,entry.id,entry.source,entry.displayName,
            entry.modelId,entry.endpoint,entry.secretRef};
        if(!entry.version) {
            if(!existing.empty()) {
                const auto old=connectionRow(existing.front());
                if(old.source==entry.source&&old.displayName==entry.displayName&&old.modelId==entry.modelId&&
                    old.endpoint==entry.endpoint&&old.secretRef==entry.secretRef) { saved=old; return; }
                throw BusinessError(Failure::Conflict,"模型记录已变更，请刷新后编辑。");
            }
            if(std::stoul(sql_.query("SELECT count(*) FROM assistant_model_connections WHERE owner_id=$1",
                    {actor}).front()[0])>=32)
                throw BusinessError(Failure::Conflict,"已达到个人模型连接数量上限。");
            saved=connectionRow(sql_.query("INSERT INTO assistant_model_connections"
                "(owner_id,id,source,display_name,model_id,base_url,secret_ref) "
                "VALUES($1,$2::uuid,$3,$4,$5,$6,NULLIF($7,'')::uuid) RETURNING "+connectionFields,values).front());
            return;
        }
        bool matches=false;
        if(!existing.empty()) {
            const auto old=connectionRow(existing.front());
            matches=old.source==entry.source&&old.displayName==entry.displayName&&old.modelId==entry.modelId&&
                old.endpoint==entry.endpoint&&old.secretRef==entry.secretRef;
            if(matches&&(old.version==entry.version || old.version==entry.version+1)) { saved=old; return; }
        }
        auto update=values;
        update.push_back(std::to_string(entry.version));
        const auto rows=sql_.query("UPDATE assistant_model_connections SET source=$3,display_name=$4,model_id=$5,"
            "base_url=$6,secret_ref=NULLIF($7,'')::uuid,version=version+1 WHERE owner_id=$1 AND id=$2::uuid "
            "AND version=$8 RETURNING "+connectionFields,update);
        if(rows.empty()) throw BusinessError(Failure::Conflict,"模型记录已变更，请刷新后编辑。");
        saved=connectionRow(rows.front());
    });
    return saved;
}

void AssistantModelsPostgres::setDefault(Id owner,Id account,const std::string& connection) {
    const auto actor=std::to_string(owner), model=std::to_string(account);
    if(!account&&connection.empty()) {
        sql_.query("DELETE FROM assistant_model_defaults WHERE owner_id=$1",{actor});
        return;
    }
    const auto saved=sql_.query(
        "INSERT INTO assistant_model_defaults(owner_id,ai_account_id,connection_id) "
        "SELECT $1,NULLIF($2::bigint,0),NULLIF($3,'')::uuid WHERE "
        "($2::bigint<>0 AND EXISTS (SELECT 1 FROM users u JOIN model_bindings b ON b.ai_user_id=u.id "
        "JOIN model_nodes n ON n.id=b.model_node_id JOIN model_versions v ON v.id=n.active_version_id "
        "WHERE u.id=$2 AND u.ai_account AND NOT u.disabled AND v.state='active' AND v.runtime IN ('onnx-inprocess','onnx-grpc'))) "
        "OR ($3<>'' AND EXISTS (SELECT 1 FROM assistant_model_connections WHERE owner_id=$1 AND id=NULLIF($3,'')::uuid)) "
        "ON CONFLICT(owner_id) DO UPDATE SET ai_account_id=EXCLUDED.ai_account_id,connection_id=EXCLUDED.connection_id "
        "RETURNING owner_id",{actor,model,connection});
    if(saved.empty()) throw BusinessError(Failure::NotFound,"找不到可用的模型连接。");
}

}
