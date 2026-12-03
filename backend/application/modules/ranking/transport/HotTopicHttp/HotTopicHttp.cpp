#include "HotTopicHttp.h"

namespace webserver::function3 {
namespace {

std::string hotTopicJson(const HotTopic &item)
{
    return "{\"categoryId\":" + http::id(item.category) + ",\"name\":" + http::quote(item.name) +
           ",\"rank\":" + std::to_string(item.rank) + ",\"heatTenths\":" + http::id(item.heatTenths) + "}";
}

}

void HotTopicHttp::registerRoutes(Router &router)
{
    auto scope = http::executor(router, executor_);
    router.GET("/api/search/hot", [this](RequestContext &ctx) {
        return http::guarded(ctx, [&] {
            const auto user = auth_.authorizeRequest(ctx).user.id;
            const auto limit = http::number(http::query(ctx, "limit", "10"));
            if (limit > 50) throw BusinessError(Failure::Invalid, "topic limit must be at most 50");
            const auto topics = topics_.load(user, limit);
            http::reply(ctx, "{\"refreshedAt\":" + std::to_string(topics.refreshedAt) +
                ",\"stale\":" + (topics.stale ? "true" : "false") +
                ",\"items\":" + http::array(topics.items, hotTopicJson) + "}");
        });
    });
    router.POST("/api/search/topic-click", [this](RequestContext &ctx) {
        return http::guarded(ctx, [&] {
            const auto user = auth_.authorizeRequest(ctx, true).user.id;
            const auto category = http::number(http::field(http::body(ctx), "categoryId"));
            const auto counted = topics_.recordClick(user, category);
            http::reply(ctx, counted ? "{\"counted\":true}" : "{\"counted\":false}");
        });
    });
    router.POST("/api/search/negative", [this](RequestContext &ctx) {
        return http::guarded(ctx, [&] {
            const auto user = auth_.authorizeRequest(ctx, true).user.id;
            const auto category = http::number(http::field(http::body(ctx), "categoryId"));
            if (!topics_.dismiss(user, category))
                throw BusinessError(Failure::NotFound, "topic unavailable");
            http::reply(ctx, "{\"hidden\":true}");
        });
    });
}

}
