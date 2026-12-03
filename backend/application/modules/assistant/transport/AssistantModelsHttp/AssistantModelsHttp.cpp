#include "AssistantModelsHttp.h"
#include "backend/application/modules/shared/transport/BusinessHttp/BusinessHttp.h"
namespace webserver::function3 {
namespace {
std::string connectionJson(const ModelConnectionEntry& entry) {
    return "{\"id\":"+http::quote(entry.id)+",\"source\":"+http::quote(entry.source)+
        ",\"displayName\":"+http::quote(entry.displayName)+",\"modelId\":"+http::quote(entry.modelId)+
        ",\"endpoint\":"+http::quote(entry.endpoint)+",\"secretRef\":"+http::quote(entry.secretRef)+
        ",\"version\":"+http::id(entry.version)+"}";
}
}
void AssistantModelsHttp::registerRoutes(Router&router){
    auto execution=http::executor(router,executor_);
    for(const auto&path:{"/api/ai/private/models","/api/ai/web/models"})router.GET(path,[this,privateMode=std::string(path).find("/private/")!=std::string::npos](RequestContext&c){return http::guarded(c,[&]{
        if(privateMode&&!c.transportSecure)throw BusinessError(Failure::Forbidden,"private model directory requires HTTPS");
        auth_.authorizeRequest(c);http::reply(c,http::array(models_.list(),[](const auto&m){return "{\"accountId\":"+http::id(m.account)+",\"nodeId\":"+http::id(m.node)+",\"versionId\":"+http::id(m.version)+",\"name\":"+http::quote(m.accountName.empty()?m.name:m.accountName)+",\"display_name\":"+http::quote(m.name)+",\"accountName\":"+http::quote(m.accountName)+",\"runtime\":"+http::quote(m.runtime)+",\"parameter_count\":"+http::id(m.parameters)+",\"context_window\":"+http::id(m.contextWindow)+",\"source\":\"builtin\",\"kind\":\"chat\",\"status\":\"configured\",\"automaticTools\":false}";}));
    });});
    router.GET("/api/me/model-registry",[this](RequestContext& c){return http::guarded(c,[&]{
        const auto state=models_.registry(auth_.authorizeRequest(c).user.id);
        http::reply(c,"{\"connections\":"+http::array(state.connections,connectionJson)+
            ",\"defaultAccount\":"+http::id(state.defaultAccount)+",\"defaultConnection\":"+http::quote(state.defaultConnection)+"}");
    });});
    router.POST("/api/me/model-registry/connections",[this](RequestContext& c){return http::guarded(c,[&]{
        const auto owner=auth_.authorizeRequest(c,true).user.id;
        const auto fields=http::body(c);
        http::reply(c,connectionJson(models_.saveConnection(owner,{http::field(fields,"id"),http::field(fields,"source"),
            http::field(fields,"displayName"),http::field(fields,"modelId"),http::field(fields,"endpoint"),
            http::field(fields,"secretRef"),http::number(http::field(fields,"version","0"),true)})));
    });});
    router.PATCH("/api/me/model-registry/default",[this](RequestContext& c){return http::guarded(c,[&]{
        const auto owner=auth_.authorizeRequest(c,true).user.id;
        const auto fields=http::body(c);
        models_.setDefault(owner,http::number(http::field(fields,"accountId","0"),true),http::field(fields,"connectionId"));
        http::reply(c,"{\"ok\":true}");
    });});
}
}
