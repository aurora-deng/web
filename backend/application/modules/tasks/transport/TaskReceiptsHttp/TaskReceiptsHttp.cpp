#include "TaskReceiptsHttp.h"

namespace webserver::function3 {

void TaskReceiptsHttp::registerRoutes(Router& router) {
    auto executor = http::executor(router,executor_);
    router.GET("/api/tasks/receipts", [this](RequestContext& ctx) {
        return http::guarded(ctx,[&] {
            const auto actor=std::to_string(auth_.authorizeRequest(ctx).user.id);
            const auto cursor=http::number(http::query(ctx,"before","0"),true);
            auto rows=sql_.query(
                "SELECT id,state,created_ms FROM tree_posts WHERE author_id=$1 "
                "AND ($2::bigint=0 OR id<$2) ORDER BY id DESC LIMIT 26",
                {actor,std::to_string(cursor)});
            std::string next="0";
            if(rows.size()==26) {
                rows.pop_back();
                next=rows.back().at(0);
            }
            const auto items=http::array(rows,[](const auto& row) {
                return "{\"id\":" + http::quote(row[0]) + ",\"kind\":\"publish\",\"state\":" + http::quote(row[1]) +
                       ",\"createdAt\":" + row[2] + "}";
            });
            http::reply(ctx,"{\"items\":" + items + ",\"nextCursor\":" + http::quote(next) + "}");
        });
    });
}

}
