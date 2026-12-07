#include "backend/application/modules/contacts/transport/ContactsHttp/ContactsHttp.h"
#include "backend/application/modules/shared/transport/BusinessHttpCodec/BusinessHttpCodec.h"
#include "backend/server/Route/Router.h"
#include "backend/server/websocket/WebSocketSessionManager/WebSocketSessionManager.h"
#include <limits>
namespace webserver::phase11::transport {
using namespace http_codec;
namespace {
constexpr auto kMaxUserId = std::numeric_limits<std::int64_t>::max();
constexpr std::size_t kFollowPageSize = 30;

std::string followJson(const FollowContact &contact)
{
    return "{\"id\":" + quoteJson(std::to_string(contact.id)) +
           ",\"username\":" + quoteJson(contact.username) +
           ",\"displayName\":" + quoteJson(contact.displayName) +
           ",\"following\":" + (contact.following ? "true" : "false") +
           ",\"follower\":" + (contact.follower ? "true" : "false") +
           ",\"friendContact\":" + (contact.friendContact ? "true" : "false") + "}";
}
std::string_view audienceName(DirectMessageAudience audience)
{
    switch (audience)
    {
    case DirectMessageAudience::Everyone: return "everyone";
    case DirectMessageAudience::Followers: return "followers";
    case DirectMessageAudience::Friends: return "friends";
    }
    return "friends";
}

DirectMessageAudience parseAudience(std::string_view value)
{
    if (value == "friends") return DirectMessageAudience::Friends;
    if (value == "followers") return DirectMessageAudience::Followers;
    if (value == "everyone") return DirectMessageAudience::Everyone;
    throw ApplicationError(ErrorCode::InvalidArgument, "invalid direct message audience");
}
}

void ContactsHttp::registerRoutes(Router &router) {
    auto execution=router.withExecutor([this](auto task){return databaseExecutor_.submit(std::move(task));});
    if (follows_)
    {
        router.GET("/api/me/direct-message-privacy", [this](RequestContext &context)
        {
            return guarded(context, [&]
            {
                const auto actor = authentication_.authorizeRequest(context).user.id;
                const auto audience = runDatabase([this, actor]
                {
                    return follows_->directMessageAudience(actor);
                });
                reply(context, 200, "{\"audience\":" + quoteJson(audienceName(audience)) + "}");
            });
        });
        router.PATCH("/api/me/direct-message-privacy", [this](RequestContext &context)
        {
            return guarded(context, [&]
            {
                const auto actor = authentication_.authorizeRequest(context, true).user.id;
                const auto audience = parseAudience(required(bodyObject(context), "audience"));
                runDatabase([this, actor, audience] { follows_->setDirectMessageAudience(actor, audience); });
                reply(context, 200, "{\"audience\":" + quoteJson(audienceName(audience)) + "}");
            });
        });
        router.GET("/api/follows", [this](RequestContext &context)
        {
            return guarded(context, [&]
            {
                const auto actor = authentication_.authorizeRequest(context).user.id;
                const auto after = optionalUnsigned(context, "after", 0);
                if (after > kMaxUserId)
                    throw ApplicationError(ErrorCode::InvalidArgument, "invalid follower cursor");
                auto contacts = runDatabase([this, actor, after]
                {
                    return follows_->listFollows(actor, after, kFollowPageSize + 1);
                });
                UserId next = 0;
                if (contacts.size() > kFollowPageSize)
                {
                    contacts.pop_back();
                    next = contacts.back().id;
                }
                reply(context, 200, "{\"items\":" + arrayJson(contacts, followJson) +
                      ",\"nextCursor\":" + quoteJson(std::to_string(next)) + "}");
            });
        });
        router.GET("/api/follows/:id", [this](RequestContext &context)
        {
            return guarded(context, [&]
            {
                const auto actor = authentication_.authorizeRequest(context).user.id;
                const auto target = unsignedValue(context.param("id"), "targetId");
                if (target == actor || target > kMaxUserId)
                    throw ApplicationError(ErrorCode::InvalidArgument, "invalid follow target");
                const auto [contacts, canMessage] = runDatabase([this, actor, target]
                {
                    return std::pair(follows_->listFollows(actor, target - 1, 1),
                                     follows_->directMessageAllowed(actor, target));
                });
                auto result = contacts.empty() || contacts.front().id != target
                    ? std::string("{\"following\":false,\"follower\":false}") : followJson(contacts.front());
                result.pop_back();
                result += canMessage ? ",\"canMessage\":true}" : ",\"canMessage\":false}";
                reply(context, 200, result);
            });
        });
        const auto writeFollow = [this](RequestContext &context, bool follow)
        {
            return guarded(context, [&]
            {
                const auto actor = authentication_.authorizeRequest(context, true).user.id;
                const auto target = unsignedValue(context.param("id"), "targetId");
                if (target == actor || target > kMaxUserId)
                    throw ApplicationError(ErrorCode::InvalidArgument, "invalid follow target");
                const auto result = runDatabase([this, actor, target, follow]
                {
                    return follows_->setUserFollow(actor, target, follow);
                });
                if (result != FollowWrite::Applied)
                    throw ApplicationError(ErrorCode::Forbidden, "account cannot be followed");
                reply(context, 200, "{\"ok\":true}");
            });
        };
        router.POST("/api/follows/:id", [writeFollow](RequestContext &context)
        {
            return writeFollow(context, true);
        });
        router.DEL("/api/follows/:id", [writeFollow](RequestContext &context)
        {
            return writeFollow(context, false);
        });
    }

    router.GET("/api/friends", [this](RequestContext &context)
    {
        return guarded(context, [&]
        {
            const auto identity = authentication_.authorizeRequest(context);
            const auto friends = runDatabase(
                [this, user = identity.user.id] { return social_.friends(user); });
            reply(context, 200, arrayJson(friends, [this](const auto &contact)
            {
                return contactJson(
                    contact, webSockets_.connectionCount(contact.user.id));
            }));
        });
    });

    router.PATCH("/api/friends/:id", [this](RequestContext &context)
    {
        return guarded(context, [&]
        {
            const auto identity = authentication_.authorizeRequest(context, true);
            const auto contact = unsignedValue(context.param("id"), "contactId");
            const auto fields = bodyObject(context);
            auto remark = required(fields, "remark");
            const auto mutedValue = required(fields, "notificationsMuted");
            if (mutedValue != "true" && mutedValue != "false")
                throw ApplicationError(ErrorCode::InvalidArgument,
                                       "notificationsMuted must be true or false");
            const auto updated = runMutation(
                [this, owner = identity.user.id, contact,
                 remark = std::move(remark), muted = mutedValue == "true"]() mutable
                {
                    return social_.updateContact(owner, contact, std::move(remark),
                                                 muted, currentTime());
                });
            reply(context, 200, contactJson(
                updated, webSockets_.connectionCount(updated.user.id)));
        });
    });

    router.DEL("/api/friends/:id", [this](RequestContext &context)
    {
        return guarded(context, [&]
        {
            const auto identity = authentication_.authorizeRequest(context, true);
            const auto contact = unsignedValue(context.param("id"), "contactId");
            runMutation([this, user = identity.user.id, contact]
            { social_.removeFriend(user, contact, currentTime()); });
            reply(context, 200, "{\"ok\":true}");
        });
    });

    router.GET("/api/blocks", [this](RequestContext &context)
    {
        return guarded(context, [&]
        {
            const auto identity = authentication_.authorizeRequest(context);
            const auto blocked = runDatabase(
                [this, user = identity.user.id] { return social_.blocked(user); });
            reply(context, 200, arrayJson(blocked, userJson));
        });
    });

    router.POST("/api/blocks/:id", [this](RequestContext &context)
    {
        return guarded(context, [&]
        {
            const auto identity = authentication_.authorizeRequest(context, true);
            const auto target = unsignedValue(context.param("id"), "targetId");
            runMutation([this, user = identity.user.id, target]
            { social_.block(user, target, currentTime()); });
            reply(context, 200, "{\"ok\":true}");
        });
    });

    router.DEL("/api/blocks/:id", [this](RequestContext &context)
    {
        return guarded(context, [&]
        {
            const auto identity = authentication_.authorizeRequest(context, true);
            const auto target = unsignedValue(context.param("id"), "targetId");
            runMutation([this, user = identity.user.id, target]
            { social_.unblock(user, target, currentTime()); });
            reply(context, 200, "{\"ok\":true}");
        });
    });

    Handler requestFriend = [this](RequestContext &context)
    {
        return guarded(context, [&]
        {
            const auto identity = authentication_.authorizeRequest(context, true);
            const auto fields = bodyObject(context);
            const auto receiver = unsignedValue(required(fields, "receiverId"),
                                                "receiverId");
            const auto request = runMutation([this, sender = identity.user.id,
                                              receiver]
            {
                return social_.requestFriendship(sender, receiver, currentTime());
            });
            reply(context, 201, friendRequestJson(request));
        });
    };
    router.POST("/api/friends", requestFriend);
    router.POST("/api/friend-requests", std::move(requestFriend));

    router.GET("/api/friend-requests", [this](RequestContext &context)
    {
        return guarded(context, [&]
        {
            const auto identity = authentication_.authorizeRequest(context);
            const auto requests = runDatabase(
                [this, user = identity.user.id] { return social_.pending(user); });
            reply(context, 200, arrayJson(requests, friendRequestJson));
        });
    });

    router.GET("/api/friend-requests/outgoing", [this](RequestContext &context)
    {
        return guarded(context,[&] {
            const auto actor=authentication_.authorizeRequest(context).user.id;
            const auto requests=runDatabase([this,actor]{return social_.outgoing(actor);});
            reply(context,200,arrayJson(requests,friendRequestJson));
        });
    });
    router.DEL("/api/friend-requests/:id", [this](RequestContext &context)
    {
        return guarded(context,[&] {
            const auto actor=authentication_.authorizeRequest(context,true).user.id;
            const auto id=unsignedValue(context.param("id"),"requestId");
            runMutation([this,actor,id]{social_.withdrawFriendship(id,actor,currentTime());});
            reply(context,200,"{\"ok\":true}");
        });
    });
    router.POST("/api/friend-requests/:id", [this](RequestContext &context)
    {
        return guarded(context, [&]
        {
            const auto identity = authentication_.authorizeRequest(context, true);
            const auto requestId = unsignedValue(context.param("id"), "requestId");
            const auto decision = required(bodyObject(context), "accept");
            if (decision != "true" && decision != "false")
                throw ApplicationError(ErrorCode::InvalidArgument,
                                       "accept must be true or false");
            const auto request = runMutation(
                [this, requestId, receiver = identity.user.id,
                 accept = decision == "true"]
                {
                    return social_.decideFriendship(
                        requestId, receiver, accept, currentTime());
                });
            reply(context, 200, friendRequestJson(request));
        });
    });


}
}
