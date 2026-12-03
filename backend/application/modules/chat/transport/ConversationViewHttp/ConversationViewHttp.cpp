#include "ConversationViewHttp.h"

namespace webserver::function3 {
namespace {

std::string preferenceJson(const std::vector<std::string>& row) {
    return "{\"conversationId\":" + http::quote(row[0]) + ",\"pinned\":" + (row[1] == "t" ? "true" : "false") +
           ",\"hidden\":" + (row[2] == "t" ? "true" : "false") + ",\"revision\":" + http::quote(row[3]) + "}";
}

}

void ConversationViewHttp::registerRoutes(Router& router) {
    auto executor = http::executor(router, executor_);
    router.GET("/api/conversations/view-preferences", [this](RequestContext& ctx) {
        return http::guarded(ctx, [&] {
            const auto actor = std::to_string(auth_.authorizeRequest(ctx).user.id);
            const auto rows = sql_.query("SELECT p.conversation_id,p.pinned,p.hidden,p.revision "
                "FROM conversation_view_preferences p JOIN conversations c ON c.id=p.conversation_id "
                "WHERE p.user_id=$1 AND c.state='active' ORDER BY p.conversation_id", {actor});
            http::reply(ctx,http::array(rows,preferenceJson));
        });
    });
    router.PATCH("/api/conversations/:id/view-preferences", [this](RequestContext& ctx) {
        return http::guarded(ctx, [&] {
            const auto actor = std::to_string(auth_.authorizeRequest(ctx,true).user.id);
            const auto id = std::to_string(http::path(ctx,"id"));
            const auto fields = http::body(ctx);
            const auto pinned = http::field(fields,"pinned");
            const auto hidden = http::field(fields,"hidden");
            if (fields.empty() || (pinned.empty() && hidden.empty()) ||
                fields.size() != static_cast<std::size_t>(!pinned.empty()) + static_cast<std::size_t>(!hidden.empty()))
                throw BusinessError(Failure::Invalid,"specify pinned or hidden");
            if (!pinned.empty()) http::boolean(pinned);
            if (!hidden.empty()) http::boolean(hidden);
            SqlRows rows;
            sql_.transact([&] {
                const auto member = sql_.query("SELECT 1 FROM conversation_members cm "
                    "JOIN conversations c ON c.id=cm.conversation_id WHERE cm.user_id=$1 "
                    "AND cm.conversation_id=$2 AND c.state='active' FOR KEY SHARE OF cm,c", {actor,id});
                if (member.empty()) throw BusinessError(Failure::NotFound,"conversation unavailable");
                rows = sql_.query(
                    "INSERT INTO conversation_view_preferences(user_id,conversation_id,pinned,hidden) "
                    "VALUES($1,$2,COALESCE(NULLIF($3,'')::boolean,false),COALESCE(NULLIF($4,'')::boolean,false)) "
                    "ON CONFLICT(user_id,conversation_id) DO UPDATE SET "
                    "pinned=COALESCE(NULLIF($3,'')::boolean,conversation_view_preferences.pinned),"
                    "hidden=COALESCE(NULLIF($4,'')::boolean,conversation_view_preferences.hidden),"
                    "revision=conversation_view_preferences.revision+1 RETURNING conversation_id,pinned,hidden,revision",
                    {actor,id,pinned,hidden});
            });
            http::reply(ctx,preferenceJson(rows.at(0)));
        });
    });
}

}
