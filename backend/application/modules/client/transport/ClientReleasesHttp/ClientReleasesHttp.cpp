#include "ClientReleasesHttp.h"
#include "backend/application/modules/client/domain/ClientRelease/ClientRelease.h"
namespace webserver::function3 {
void ClientReleasesHttp::registerRoutes(Router& router) {
    auto executor=http::executor(router,executor_);
    router.GET("/api/client/releases/latest",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto& query=ctx.request.querryParams;
        if(!query.contains("platform")||!query.contains("arch")||query.at("platform")!="windows"||query.at("arch")!="x64")
            throw BusinessError(Failure::NotFound,"no client release for this platform");
        const auto release=releases_.latest();
        if(!release)throw BusinessError(Failure::NotFound,"no verified client release is published");
        const auto& item=*release;
        http::reply(ctx,"{\"version\":"+http::quote(item.version)+",\"channel\":\"stable\",\"releasedAt\":"+http::quote(item.releasedAt)+
            ",\"minOs\":"+http::quote(item.minOs)+",\"minSupportedVersion\":"+http::quote(item.minimumVersion)+
            ",\"notes\":"+http::array(item.notes,[](const auto& v){return http::quote(v);})+
            ",\"installer\":{\"url\":"+http::quote(item.url)+",\"sizeBytes\":"+std::to_string(item.size)+",\"sha256\":"+http::quote(item.sha256)+
            ",\"signature\":{\"subject\":"+http::quote(item.signatureSubject)+",\"thumbprint\":"+http::quote(item.signatureThumbprint)+",\"timestamped\":true}}}");
    });});
}
}
