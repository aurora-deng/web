#include "ReadingProgressHttp.h"

namespace webserver::function3 {
namespace {

std::string documentId(const RequestContext& ctx) {
    const auto& id = ctx.params.at("docId");
    if (id.size() != 64 || id.find_first_not_of("0123456789abcdef") != std::string::npos)
        throw BusinessError(Failure::Invalid, "invalid document id");
    return id;
}

std::string pointJson(const std::vector<std::string>& row) {
    return "{\"mode\":" + http::quote(row[0]) + ",\"chapter\":" + row[1] +
           ",\"offset\":" + row[2] + ",\"updatedAt\":" + row[3] + "}";
}

}

void ReadingProgressHttp::registerRoutes(Router& router) {
    auto executor = http::executor(router, executor_);
    router.GET("/api/reading/progress/:docId", [this](RequestContext& ctx) {
        return http::guarded(ctx, [&] {
            const auto account = std::to_string(auth_.authorizeRequest(ctx).user.id);
            const auto rows = sql_.query("SELECT mode,chapter,position,position_ms FROM reading_progress "
                "WHERE account_id=$1 AND document_id=$2 ORDER BY mode", {account,documentId(ctx)});
            http::reply(ctx, http::array(rows, pointJson));
        });
    });
    router.PATCH("/api/reading/progress/:docId", [this](RequestContext& ctx) {
        return http::guarded(ctx, [&] {
            const auto account = std::to_string(auth_.authorizeRequest(ctx, true).user.id);
            const auto doc = documentId(ctx);
            const auto fields = http::body(ctx);
            const auto mode = http::field(fields, "mode");
            const auto chapter = http::number(http::field(fields, "chapter"), true);
            const auto offset = http::number(http::field(fields, "offset"), true);
            const auto updated = http::number(http::field(fields, "updatedAt"));
            if ((mode != "read" && mode != "listen") || chapter > 1000000 || offset > 1000000 ||
                updated > static_cast<Id>(http::now() + 300000))
                throw BusinessError(Failure::Invalid, "invalid reading position or device time");
            SqlRows result;
            sql_.transact([&] {
                sql_.query("SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", {account});
                const auto existing = sql_.query("SELECT 1 FROM reading_progress "
                    "WHERE account_id=$1 AND document_id=$2 AND mode=$3", {account,doc,mode});
                if (existing.empty() && !sql_.query("SELECT 1 FROM reading_progress WHERE account_id=$1 OFFSET 1023 LIMIT 1", {account}).empty())
                    throw BusinessError(Failure::Conflict, "reading sync storage is full");
                sql_.query(
                    "INSERT INTO reading_progress(account_id,document_id,mode,chapter,position,position_ms) "
                    "VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(account_id,document_id,mode) DO UPDATE "
                    "SET chapter=EXCLUDED.chapter,position=EXCLUDED.position,position_ms=EXCLUDED.position_ms "
                    "WHERE reading_progress.position_ms < EXCLUDED.position_ms",
                    {account,doc,mode,std::to_string(chapter),std::to_string(offset),std::to_string(updated)});
                result = sql_.query("SELECT mode,chapter,position,position_ms FROM reading_progress "
                    "WHERE account_id=$1 AND document_id=$2 AND mode=$3", {account,doc,mode});
            });
            http::reply(ctx, pointJson(result.at(0)));
        });
    });
    router.DEL("/api/reading/progress/:docId", [this](RequestContext& ctx) {
        return http::guarded(ctx, [&] {
            const auto account = std::to_string(auth_.authorizeRequest(ctx, true).user.id);
            const auto doc = documentId(ctx);
            sql_.query("DELETE FROM reading_progress WHERE account_id=$1 AND document_id=$2", {account,doc});
            http::reply(ctx, "{\"deleted\":true}");
        });
    });
}

}
