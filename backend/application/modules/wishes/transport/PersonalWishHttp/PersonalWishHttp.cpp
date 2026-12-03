#include "PersonalWishHttp.h"

namespace webserver::function3 {
namespace {
std::string json(const PersonalWish& wish) {
    return "{\"id\":"+http::id(wish.id)+",\"ownerId\":"+http::id(wish.owner)+
        ",\"sourcePostId\":"+http::id(wish.sourcePost)+",\"sharedPostId\":"+http::id(wish.sharedPost)+
        ",\"body\":"+http::quote(wish.body)+",\"status\":"+http::quote(wish.status)+
        ",\"version\":"+http::id(wish.version)+",\"blessings\":"+http::id(wish.blessings)+
        ",\"blessed\":"+(wish.blessed?"true":"false")+"}";
}
std::string json(const PersonalWishPage& page) {
    return "{\"self\":"+std::string(page.self?"true":"false")+",\"audience\":"+http::quote(page.audience)+
        ",\"minorMode\":"+(page.minorMode?"true":"false")+",\"count\":"+http::id(page.count)+
        ",\"today\":"+http::id(page.today)+",\"nextCursor\":"+http::id(page.next)+
        ",\"items\":"+http::array(page.items,[](const PersonalWish& wish){return json(wish);})+"}";
}
}

void PersonalWishHttp::registerRoutes(Router& router) {
    auto scope=http::executor(router,executor_);
    router.GET("/api/wishes",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto viewer=auth_.authorizeRequest(ctx).user.id;
        const auto owner=http::number(http::query(ctx,"owner",std::to_string(viewer)));
        http::reply(ctx,json(wishes_.page(viewer,owner,http::number(http::query(ctx,"before","0"),true))));
    });});
    router.GET("/api/wishes/:wish",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto viewer=auth_.authorizeRequest(ctx).user.id;
        const auto owner=http::number(http::query(ctx,"owner",std::to_string(viewer)));
        http::reply(ctx,json(wishes_.page(viewer,owner,0,http::path(ctx,"wish"))));
    });});
    router.PATCH("/api/wishes/settings",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto owner=auth_.authorizeRequest(ctx,true).user.id;
        const auto fields=http::body(ctx);
        std::optional<bool> minor;
        if (fields.contains("minorMode")) minor=http::boolean(http::field(fields,"minorMode"));
        wishes_.configure(owner,http::field(fields,"audience"),minor,http::now());
        if(cache_) cache_->invalidate("ranking");
        http::reply(ctx,json(wishes_.page(owner,owner,0)));
    });});
    router.POST("/api/wishes",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto owner=auth_.authorizeRequest(ctx,true).user.id;
        const auto fields=http::body(ctx);
        http::reply(ctx,json(wishes_.create(owner,http::field(fields,"requestId"),http::field(fields,"body"),
            http::number(http::field(fields,"sourcePostId","0"),true),http::now())),201);
    });});
    router.PATCH("/api/wishes/:wish",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto owner=auth_.authorizeRequest(ctx,true).user.id;
        const auto fields=http::body(ctx);
        auto updated=wishes_.edit(owner,http::path(ctx,"wish"),http::number(http::field(fields,"version")),
            http::field(fields,"body"),http::field(fields,"status"),http::now());
        if(cache_ && updated.status=="archived") cache_->invalidate("ranking");
        http::reply(ctx,json(updated));
    });});
    router.DEL("/api/wishes/:wish",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto owner=auth_.authorizeRequest(ctx,true).user.id;
        wishes_.remove(owner,http::path(ctx,"wish"),http::number(http::query(ctx,"version")),http::now());
        if(cache_) cache_->invalidate("ranking");
        http::reply(ctx,"{\"ok\":true}");
    });});
    router.POST("/api/wishes/:wish/share",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto owner=auth_.authorizeRequest(ctx,true).user.id;
        const auto fields=http::body(ctx);
        if (!http::boolean(http::field(fields,"confirmPublic","false")))
            throw BusinessError(Failure::Invalid,"请确认要公开的内容。");
        const auto id=wishes_.share(owner,http::path(ctx,"wish"),http::number(http::field(fields,"version")),
            http::number(http::field(fields,"categoryId")),http::field(fields,"requestId"),http::field(fields,"body"),http::now());
        http::reply(ctx,"{\"postId\":"+http::id(id)+"}",201);
    });});
    router.DEL("/api/wishes/:wish/share",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto owner=auth_.authorizeRequest(ctx,true).user.id;
        wishes_.unshare(owner,http::path(ctx,"wish"),http::number(http::query(ctx,"postId")),http::now());
        if(cache_) cache_->invalidate("ranking");
        http::reply(ctx,"{\"ok\":true}");
    });});
    router.POST("/api/wishes/:wish/bless",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto viewer=auth_.authorizeRequest(ctx,true).user.id;
        const auto fields=http::body(ctx);
        http::reply(ctx,json(wishes_.bless(viewer,http::number(http::field(fields,"ownerId")),http::path(ctx,"wish"))));
    });});
    router.GET("/api/wishes/shared-posts/:post",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto viewer=auth_.authorizeRequest(ctx).user.id;
        const auto [owner,wish]=wishes_.publicWishLink(viewer,http::path(ctx,"post"));
        http::reply(ctx,"{\"ownerId\":"+http::id(owner)+",\"wishId\":"+http::id(wish)+"}");
    });});
    router.GET("/api/wishes/draw-policy",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        auth_.authorizeRequest(ctx);
        http::reply(ctx,PersonalWishPostgres::drawPolicy());
    });});
    router.POST("/api/wishes/draw",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto owner=auth_.authorizeRequest(ctx,true).user.id;
        const auto fields=http::body(ctx);
        const auto draw=wishes_.draw(owner,http::field(fields,"requestId"),http::field(fields,"category"));
        http::reply(ctx,"{\"body\":"+http::quote(draw.body)+",\"rarity\":"+http::quote(draw.rarity)+
            ",\"remaining\":"+std::to_string(draw.remaining)+",\"minorMode\":"+(draw.minor?"true":"false")+"}",201);
    });});
    router.GET("/api/wishes/rank",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        auth_.authorizeRequest(ctx);
        http::reply(ctx,http::array(wishes_.ranking(),[](const PersonalWishRank& item){
            return "{\"postId\":"+http::id(item.post)+",\"rank\":"+std::to_string(item.rank)+
                ",\"score\":"+std::to_string(item.score)+"}";
        }));
    });});
    router.POST("/api/wishes/cards/:post/view",[this](RequestContext& ctx){return http::guarded(ctx,[&]{
        const auto viewer=auth_.authorizeRequest(ctx,true).user.id;
        const auto changed=wishes_.cardView(viewer,http::path(ctx,"post"),http::field(http::body(ctx),"outcome"));
        http::reply(ctx,changed?"{\"recorded\":true}":"{\"recorded\":false}");
    });});
}
}
