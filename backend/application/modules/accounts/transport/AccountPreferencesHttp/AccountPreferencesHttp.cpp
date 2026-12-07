#include "AccountPreferencesHttp.h"
namespace webserver::function3 {
namespace {
std::string json(const phase11::AccountPreferences& value){return "{\"revision\":"+http::quote(std::to_string(value.revision))+",\"theme\":"+http::quote(value.theme)+",\"reducedMotion\":"+(value.reducedMotion?"true":"false")+"}";}
}
void AccountPreferencesHttp::registerRoutes(Router& router){
    auto scope=http::executor(router,executor_);
    router.GET("/api/me/preferences",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto user=auth_.authorizeRequest(ctx).user.id;http::reply(ctx,json(preferences_.load(user)));
    });});
    router.PATCH("/api/me/preferences",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto user=auth_.authorizeRequest(ctx,true).user.id;const auto fields=http::body(ctx);
        if(fields.size()!=3||!fields.contains("revision")||!fields.contains("theme")||!fields.contains("reducedMotion"))
            throw BusinessError(Failure::Invalid,"specify revision, theme and reducedMotion only");
        phase11::AccountPreferences next{http::number(fields.at("revision"),true),fields.at("theme"),http::boolean(fields.at("reducedMotion"))};
        http::reply(ctx,json(preferences_.save(user,std::move(next))));
    });});
}
}
