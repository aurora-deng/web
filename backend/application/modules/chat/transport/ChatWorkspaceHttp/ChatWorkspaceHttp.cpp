#include "backend/application/modules/tree/domain/TreeContentPolicy/TreeContentPolicy.h"
#include "ChatWorkspaceHttp.h"
#include "backend/application/modules/chat/application/ChatService/ChatService.h"
#include "backend/application/modules/chat/transport/MessageJson/MessageJson.h"
#include "backend/application/modules/files/application/FileService/FileService.h"
namespace webserver::chat {
    namespace {
        namespace http=webserver::function3::http;
        std::string preferenceJson(const ConversationPreference&p){
            return "{\"conversationId\":"+http::id(p.conversation)+",\"notificationsMuted\":"+(p.muted?"true":"false")+",\"version\":"+http::id(p.version)+"}";
        }
        std::string callPolicyJson(const phase11::DirectCallPolicy &policy){
            const auto flags=[](phase11::DirectCallConsent consent){
                return std::string("{\"audio\":")+(consent.audio?"true":"false")+
                    ",\"video\":"+(consent.video?"true":"false")+"}";
            };
            return "{\"own\":"+flags(policy.own)+",\"mutual\":"+flags(policy.mutual)+"}";
        }
        std::string messageJson(const Message&m){
            return phase11::transport::serializeMessageJson(m);
        }
        std::string followedJson(const FollowedThreadPage& page){
            return "{\"items\":"+http::array(page.items,[](const FollowedThread& item){
                auto result=messageJson(item.root);
                result.pop_back();
                return result+",\"threadUnread\":"+(item.unread?"true}":"false}");
            })+",\"nextCursor\":"+http::id(page.nextCursor)+"}";
        }
    }
    void ChatWorkspaceHttp::registerRoutes(Router&router){
        auto scope=http::executor(router,executor_);
        if (calls_) {
            router.GET("/api/conversations/:id/call-consent", [this](RequestContext &ctx){
                return http::guarded(ctx, [&]{
                    const auto actor=auth_.authorizeRequest(ctx).user.id;
                    http::reply(ctx, callPolicyJson(calls_->directCallPolicy(actor,http::path(ctx,"id"))));
                });
            });
            router.PATCH("/api/conversations/:id/call-consent", [this](RequestContext &ctx){
                return http::guarded(ctx, [&]{
                    const auto actor=auth_.authorizeRequest(ctx,true).user.id;
                    const auto input=http::body(ctx);
                    const phase11::DirectCallConsent consent{
                        http::boolean(http::field(input,"audio")),http::boolean(http::field(input,"video"))};
                    http::reply(ctx, callPolicyJson(calls_->setDirectCallConsent(actor,http::path(ctx,"id"),consent)));
                });
            });
        }
        router.GET("/api/search/messages/page",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                const auto actor=auth_.authorizeRequest(ctx).user.id;const auto page=service_.search(actor,MessageSearchQuery{http::number(http::query(ctx,"conversationId","0"),true),http::query(ctx,"q"),http::number(http::query(ctx,"before","0"),true),http::number(http::query(ctx,"limit","30"))});
                http::reply(ctx,"{\"items\":"+http::array(page.items,messageJson)+",\"nextCursor\":"+http::id(page.nextCursor)+"}");
            }
            );
        }
        );
        router.GET("/api/conversations/:id/preferences",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                http::reply(ctx,preferenceJson(service_.preferences(auth_.authorizeRequest(ctx).user.id,http::path(ctx,"id"))));
            }
            );
        }
        );
        router.PATCH("/api/conversations/:id/preferences",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                const auto actor=auth_.authorizeRequest(ctx,true).user.id;const auto body=http::body(ctx);auto value=service_.setPreferences(actor,SetConversationPreference{http::path(ctx,"id"),http::boolean(http::field(body,"notificationsMuted"))},std::chrono::system_clock::now());if(committed_)committed_();http::reply(ctx,preferenceJson(value));
            }
            );
        }
        );
        router.GET("/api/conversations/:id/messages/:messageId/context",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                const auto value=service_.context(auth_.authorizeRequest(ctx).user.id,MessageContextQuery{http::path(ctx,"id"),http::path(ctx,"messageId"),http::number(http::query(ctx,"radius","20"))});http::reply(ctx,"{\"target\":"+messageJson(value.target)+",\"items\":"+http::array(value.items,messageJson)+"}");
            }
            );
        }
        );
        router.GET("/api/conversations/:id/messages/:messageId/thread",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                const auto actor=auth_.authorizeRequest(ctx).user.id;
                const auto value=service_.thread(actor,http::path(ctx,"id"),http::path(ctx,"messageId"),
                    http::number(http::query(ctx,"before","0"),true),http::number(http::query(ctx,"limit","30")));
                http::reply(ctx,"{\"root\":"+messageJson(value.root)+",\"items\":"+http::array(value.replies,messageJson)+
                    ",\"nextCursor\":"+http::id(value.nextCursor)+",\"following\":"+(value.following?"true}":"false}"));
            });
        });
        router.PATCH("/api/conversations/:id/messages/:messageId/thread",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                const auto actor=auth_.authorizeRequest(ctx,true).user.id;
                const auto input=http::body(ctx);
                const auto following=service_.setThreadFollow(actor,http::path(ctx,"id"),http::path(ctx,"messageId"),
                    http::boolean(http::field(input,"following")));
                http::reply(ctx,following?"{\"following\":true}":"{\"following\":false}");
            });
        });
        router.GET("/api/conversations/:id/threads/followed",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                const auto actor=auth_.authorizeRequest(ctx).user.id;
                const auto value=service_.followedThreads(actor,http::path(ctx,"id"),
                    http::number(http::query(ctx,"before","0"),true),http::number(http::query(ctx,"limit","30")));
                http::reply(ctx,followedJson(value));
            });
        });
        router.GET("/api/threads/followed",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                const auto actor=auth_.authorizeRequest(ctx).user.id;
                const auto value=service_.followedThreads(actor,0,http::number(http::query(ctx,"before","0"),true),
                    http::number(http::query(ctx,"limit","30")),http::boolean(http::query(ctx,"unreadOnly","false")));
                http::reply(ctx,followedJson(value));
            });
        });
        router.POST("/api/conversations/:id/messages/:messageId/thread/read",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                const auto actor=auth_.authorizeRequest(ctx,true).user.id;
                const auto through=http::number(http::field(http::body(ctx),"through"));
                const auto read=service_.readThread(actor,http::path(ctx,"id"),http::path(ctx,"messageId"),through);
                http::reply(ctx,read?"{\"read\":true}":"{\"read\":false}");
            });
        });
        router.GET("/api/client-capabilities",[this](RequestContext&ctx){
            return http::guarded(ctx,[&]{
                auth_.authorizeRequest(ctx);using F=phase11::FileService;using P=webserver::function3::TreeContentPolicy;
                const auto types=http::array(F::allowedUploadTypes(),[](const auto&entry){
                    return "{\"extension\":"+http::quote(entry.first)+",\"mediaTypes\":"+http::array(entry.second,[](const auto&value){
                        return http::quote(value);
                    }
                    )+"}";
                }
                );
                http::reply(ctx,"{\"contractVersion\":\"1\",\"userSearch\":true,\"messageSearchPage\":true,\"messageContext\":true,\"conversationPreferences\":true,\"messageThreads\":true,\"messageThreadInbox\":true,\"uploads\":{\"chat\":{\"maxBytes\":"+std::to_string(F::kMaximumFileBytes)+",\"imageMaxBytes\":"+std::to_string(F::kMaximumImageBytes)+",\"chunkBytes\":"+std::to_string(F::kMaximumChunkBytes)+",\"allowed\":"+types+"},\"avatar\":{\"maxBytes\":"+std::to_string(F::kMaximumImageBytes)+"},\"treeImage\":{\"maxBytes\":"+std::to_string(P::imageBytes)+",\"maxCount\":"+std::to_string(P::images)+",\"mediaTypes\":"+http::array(P::imageTypes,[](auto value){
                    return http::quote(value);
                }
                )+"},\"treeVoice\":{\"maxBytes\":"+std::to_string(P::voiceBytes)+",\"maxDurationMs\":"+std::to_string(P::voiceMilliseconds)+",\"mediaTypes\":"+http::array(P::voiceTypes,[](auto value){
                    return http::quote(value);
                }
                )+"}}}");
            }
            );
        }
        );
    }
}
