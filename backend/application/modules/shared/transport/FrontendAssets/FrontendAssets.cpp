#include "FrontendAssets.h"
#include "backend/server/Route/Router.h"
#include <filesystem>
namespace webserver::function3 {
void registerFrontendAssets(Router &router) {
    const std::filesystem::path root="./frontend/phase11";
    if(!std::filesystem::exists(root))return;
    // 仅启动时枚举受版本控制的前端文件；请求中的路径从不拼接成磁盘路径。
    for(auto &entry:std::filesystem::recursive_directory_iterator(root)) {
        if(entry.is_symlink()||!entry.is_regular_file())continue;
        const auto extension=entry.path().extension().string();
        const auto relative=entry.path().lexically_relative(root).generic_string();
        std::string mime;
        if(extension==".js") mime="text/javascript; charset=utf-8";
        else if(extension==".css") mime="text/css; charset=utf-8";
        else if(extension==".html") mime="text/html; charset=utf-8";
        else if(extension==".png") mime="image/png";
        else if(relative=="shared/DesignSystem/icons.svg") mime="image/svg+xml";
        else if(extension==".jpg" || extension==".jpeg") mime="image/jpeg";
        else if(entry.path().filename()=="asset-manifest.json") mime="application/json; charset=utf-8";
        else if(relative.starts_with("vendor/pdfjs-6.5.438/")) {
            if(extension==".wasm") mime="application/wasm";
            else if(extension==".ttf") mime="font/ttf";
            else if(extension==".bcmap"||extension==".icc"||extension==".pfb") mime="application/octet-stream";
        }
        if(mime.empty())continue;
        if(relative.starts_with("agent-control/") || relative.starts_with("admin/permissions/"))continue;
        auto handler=[path=entry.path().string(),mime,extension](RequestContext &ctx){
            const bool immutable = ctx.request.querryParams.contains("v") &&
                                   (extension==".js" || extension==".css" || extension==".jpg" || extension==".jpeg" || extension==".png" || extension==".svg");
            ctx.response->setHeader("Content-Type",mime);ctx.response->setHeader("Cache-Control",immutable ? "public,max-age=31536000,immutable" : "no-cache");ctx.response->setHeader("X-Content-Type-Options","nosniff");
            if(!ctx.response->sendfile(path,ctx.request,ctx.request.range)){ctx.response->status=404;ctx.response->statusText="Not Found";ctx.response->text("Not Found");return true;}
            // Keep the frozen HTTP core unchanged: its legacy typo misses the
            // standard If-None-Match key. Complete the 304 negotiation at the
            // static-asset boundary after sendfile has supplied the ETag.
            const auto requestTag=ctx.request.headers.find("if-none-match");
            const auto responseTag=ctx.response->headers.find("ETag");
            if(requestTag!=ctx.request.headers.end() && responseTag!=ctx.response->headers.end() && requestTag->second==responseTag->second){
                ctx.response->status=304;ctx.response->statusText="Not Modified";ctx.response->body=nullptr;
            }
            return true;
        };
        router.GET("/phase11/"+relative,handler);
        if(relative=="index.html"){router.GET("/phase11",handler);router.GET("/phase11/",handler);router.GET("/chat",handler);router.GET("/login",handler);router.GET("/social/friends",handler);}
        else if(extension==".html" && entry.path().filename()=="index.html") {
            const auto legacy = "/phase11/" + relative.substr(0,relative.size()-10);
            router.GET(legacy, handler);
            // Canonical v2 routes keep the old /phase11 tree as a compatibility
            // entry point while allowing shared links to work on every client.
            if(relative=="study/index.html") { router.GET("/study", handler); router.GET("/", handler); }
            else if(relative=="jobs/index.html") router.GET("/career", handler);
            else if(relative=="tree/index.html") {
                router.GET("/community", handler);
                router.GET("/community/feed", handler);
                router.GET("/community/follow", handler);
                router.GET("/community/rank", handler);
                router.GET("/community/tree/all", handler);
                router.GET("/community/post/:post", handler);
                router.GET("/interest", handler);
            }
            else if(relative=="wishes/index.html") {
                router.GET("/community/tree", handler);
                router.GET("/me/wishes", handler);
                router.GET("/tree/wish/:wish", handler);
            }
            else if(relative=="tools/index.html") { router.GET("/tools", handler); router.GET("/tools/:id", handler); }
            else if(relative=="tasks/index.html") router.GET("/tasks", handler);
            else if(relative=="search/index.html") router.GET("/search", handler);
            else if(relative=="read/index.html") { router.GET("/read", handler); router.GET("/read/shelf", handler); router.GET("/read/:docId", handler); }
            else if(relative=="profile/index.html") { router.GET("/me", handler); router.GET("/me/settings", handler); }
            else if(relative=="download/index.html") router.GET("/download", handler);
            else if(relative=="assistant/index.html") router.GET("/agent", handler);
            else if(relative=="settings/index.html") { router.GET("/settings/models", handler); router.GET("/settings/skills", handler); router.GET("/settings/mcp", handler); }
        }
    }
}
}
