#include "LocalSkills.h"
#include "client/storage/SqliteStore/SqliteStore.h"

#include <array>
#include <stdexcept>

namespace nebula::client {
namespace j=boost::json;
namespace {
struct Skill { std::string_view id,name,description,tool; };
constexpr std::array catalog{
    Skill{"account.profile","查看本人资料","读取当前账号可查看的资料，结果回到小研。","query_my_profile"},
    Skill{"account.conversations","查看可访问会话","读取服务端允许该账号查看的会话。","query_visible_conversations"},
    Skill{"documents.search","检索已授权资料","用当前输入检索已授权的本机资料，结果留在本机。","search_authorized_documents"},
};

const Skill& find(std::string_view id) {
    for(const auto& skill:catalog) if(skill.id==id) return skill;
    throw std::runtime_error("技能不在本机登记表中");
}
}

LocalSkills::LocalSkills(SqliteStore& store):store_(store) {
    store_.execute("CREATE TABLE IF NOT EXISTS local_skill_preferences("
        "id TEXT PRIMARY KEY,authorized INTEGER NOT NULL DEFAULT 0 CHECK(authorized IN (0,1)),"
        "enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1) AND enabled<=authorized))");
}

j::array LocalSkills::list() const {
    j::array result;
    store_.transact([&]{
        for(const auto& skill:catalog) {
            const auto rows=store_.query("SELECT authorized,enabled FROM local_skill_preferences WHERE id=?",
                {std::string(skill.id)});
            const bool installed=!rows.empty();
            result.push_back(j::object{{"id",std::string(skill.id)},{"name",std::string(skill.name)},
                {"description",std::string(skill.description)},{"tool",std::string(skill.tool)},
                {"installed",installed},{"authorized",installed && *rows[0][0]=="1"},
                {"enabled",installed && *rows[0][1]=="1"}});
        }
    });
    return result;
}

void LocalSkills::configure(std::string_view id, std::string_view action) {
    const auto key=std::string(find(id).id);
    store_.transact([&]{
        if(action=="install") {
            store_.execute("INSERT OR IGNORE INTO local_skill_preferences(id) VALUES(?)",{key});
            return;
        }
        const auto rows=store_.query("SELECT authorized FROM local_skill_preferences WHERE id=?",{key});
        if(rows.empty()) throw std::runtime_error("请先安装此内置技能");
        if(action=="grant") store_.execute("UPDATE local_skill_preferences SET authorized=1 WHERE id=?",{key});
        else if(action=="revoke") store_.execute("UPDATE local_skill_preferences SET authorized=0,enabled=0 WHERE id=?",{key});
        else if(action=="enable") {
            if(*rows[0][0]!="1") throw std::runtime_error("请先授权");
            store_.execute("UPDATE local_skill_preferences SET enabled=1 WHERE id=?",{key});
        } else if(action=="disable") store_.execute("UPDATE local_skill_preferences SET enabled=0 WHERE id=?",{key});
        else if(action=="remove") store_.execute("DELETE FROM local_skill_preferences WHERE id=?",{key});
        else throw std::runtime_error("未知技能操作");
    });
}

std::string LocalSkills::authorizedTool(std::string_view id) const {
    const auto& skill=find(id);
    const auto ready=store_.query("SELECT id FROM local_skill_preferences WHERE id=? AND authorized=1 AND enabled=1",
        {std::string(skill.id)});
    if(ready.empty()) throw std::runtime_error("技能未授权或已停用");
    return std::string(skill.tool);
}
}
