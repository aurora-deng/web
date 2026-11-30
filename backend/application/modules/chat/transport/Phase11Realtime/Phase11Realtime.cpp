#include "backend/application/observability/metrics/BusinessMetrics.h"
#include "backend/application/observability/metrics/OutboxDeliveryHistogram.h"
#include "backend/application/observability/tracing/ChatAckTrace.h"
#include "backend/application/observability/tracing/Telemetry.h"
#include "backend/application/observability/logging/BusinessLog.h"
#include "backend/application/modules/chat/transport/Phase11Realtime/Phase11Realtime.h"

#include "backend/application/modules/shared/transport/FlatJson/FlatJson.h"
#include "backend/application/modules/chat/transport/MessageJson/MessageJson.h"
#include "backend/server/sse/SseEvent.h"
#include "backend/server/sse/SseSessionManager.h"
#include "backend/server/websocket/WebSocketCodec/WebSocketCodec.h"
#include "backend/server/websocket/WebSocketDispatcher/WebSocketDispatcher.h"
#include "backend/server/websocket/WebSocketDispatcher/WsMessageContext.h"
#include "backend/server/websocket/WebSocketSessionManager/WebSocketSessionManager.h"

#include <algorithm>
#include <chrono>
#include <optional>
#include <string>
#include <vector>

namespace webserver::phase11::transport
{
namespace
{

TimePoint now()
{
    return std::chrono::system_clock::now();
}

void setReply(WsMessageContext &context, std::string type,
              std::string status, const Message *message = nullptr)
{
    WebSocketMessage reply;
    reply.type = std::move(type);
    reply.status = std::move(status);
    reply.replyTo = context.inbound.messageId;
    reply.toUserId = context.uid;
    if (message)
    {
        reply.messageId = std::to_string(message->id);
        reply.conversationId = message->conversationId;
        reply.sequence = message->sequence;
    }
    context.outbound.type = reply.type;
    context.outbound.opcode = WsOpcode::Text;
    context.outbound.text = WebSocketCodec::serializeApplicationMessage(reply);
    context.hasOutbound = true;
}

template<class Operation>
bool handleRealtime(WsMessageContext &context, std::string_view errorType,
                    Operation &&operation)
{
    try
    {
        operation();
    }
    catch (const ApplicationError &failure)
    {
        const auto [trace,span]=telemetry::Span::context();
        business_log::write({business_log::Code::WsRejected,business_log::Level::Warn,"business WS",0,-1,trace,span});
        setReply(context, std::string(errorType), failure.what());
    }
    catch (const std::exception &)
    {
        const auto [trace,span]=telemetry::Span::context();
        business_log::write({business_log::Code::WsFailed,business_log::Level::Error,"business WS",0,-1,trace,span});
        setReply(context, std::string(errorType), "internal server error");
    }
    return true;
}

std::string persistedMessageJson(const Message &message,
                                 std::string_view type = "chat.message")
{
    return serializeMessageJson(message, type);
}

std::pair<UserId, std::uint64_t> receiptPayload(std::string_view payload)
{
    const auto separator = payload.find(':');
    if (separator == std::string_view::npos)
        throw std::invalid_argument("invalid receipt payload");
    const auto user = static_cast<UserId>(
        std::stoull(std::string(payload.substr(0, separator))));
    const auto sequence = std::stoull(std::string(payload.substr(separator + 1)));
    if (!user || !sequence)
        throw std::invalid_argument("invalid receipt payload");
    return {user, sequence};
}

} // namespace

Phase11PresenceBridge::Phase11PresenceBridge(
    ISocialBusiness &social, DatabaseExecutor &databaseExecutor,
    WebSocketSessionManager &webSockets,
    std::function<void()> outboxCommitted)
    : webSockets_(webSockets)
{
    // 回调只把工作单放进有界数据库队列，不在 Reactor 线程里执行 SQL。
    webSockets_.setPresenceObserver(
        [&social, &databaseExecutor,
         outboxCommitted = std::move(outboxCommitted)](
            UserId user, std::size_t connections)
        {
            (void)databaseExecutor.submit(
                [&social, user, connections, outboxCommitted]
            {
                try
                {
                    social.recordPresence(user, connections, now());
                    if (outboxCommitted) outboxCommitted();
                }
                catch (...) { /* 下次连接变化会刷新 last-active。 */ }
            });
        });
}

Phase11PresenceBridge::~Phase11PresenceBridge()
{
    webSockets_.setPresenceObserver({});
}

void Phase11Realtime::registerHandlers(WebSocketDispatcher &dispatcher)
{
    auto execution = dispatcher.withExecutor([this](auto task)
        { return databaseExecutor_.submit(std::move(task)); });
    dispatcher.on("chat.send", [this](WsMessageContext &context)
    {
        // This handler runs on the database lane, so nested service calls share
        // the context. Each sampled command gets a new trace within the socket.
        std::optional<telemetry::Span> span;
        if (telemetry::sampleChatSend())
            span.emplace("WS chat.send", std::string_view{}, telemetry::Span::Kind::Server, true);
        const bool handled = handleRealtime(context, "chat.error", [&]
        {
            if (context.uid == 0 || context.inbound.conversationId == 0)
                throw ApplicationError(ErrorCode::InvalidArgument,
                                       "authenticated conversation is required");
            application::ChatAckTrace trace;
            const auto result = runDatabase(
                [this, &trace, sender = static_cast<UserId>(context.uid),
                 conversation = context.inbound.conversationId,
                 id = context.inbound.messageId,
                 body = context.inbound.text]
                {
                    const application::ChatAckTrace::DatabaseScope scope(trace);
                    return chat_.sendText(sender, conversation, id, body, now());
                });
            if (outboxCommitted_) outboxCommitted_();
            setReply(context, "chat.accepted",
                     result.inserted ? "inserted" : "duplicate",
                     &result.message);
            trace.ackReady(result.message.id);
        });
        if (span && context.outbound.type == "chat.error")
            span->error();
        return handled;
    });

    dispatcher.on("chat.ack", [this](WsMessageContext &context)
    {
        return handleRealtime(context, "chat.error", [&]
        {
            runDatabase([this, user = static_cast<UserId>(context.uid),
                         conversation = context.inbound.conversationId,
                         sequence = context.inbound.sequence]
            {
                chat_.acknowledgeDelivery(user, conversation, sequence, now());
            });
            if (outboxCommitted_) outboxCommitted_();
            setReply(context, "chat.acknowledged", "accepted");
        });
    });

    dispatcher.on("chat.read", [this](WsMessageContext &context)
    {
        return handleRealtime(context, "chat.error", [&]
        {
            runDatabase([this, user = static_cast<UserId>(context.uid),
                         conversation = context.inbound.conversationId,
                         sequence = context.inbound.sequence]
            {
                chat_.markRead(user, conversation, sequence, now());
            });
            if (outboxCommitted_) outboxCommitted_();
            setReply(context, "chat.read", "accepted");
        });
    });

    dispatcher.on("chat.recall", [this](WsMessageContext &context)
    {
        return handleRealtime(context, "chat.error", [&]
        {
            if (context.uid == 0 || context.inbound.replyTo.empty())
                throw ApplicationError(ErrorCode::InvalidArgument,
                                       "message id is required");
            MessageId message = 0;
            try { message = std::stoull(context.inbound.replyTo); }
            catch (...) {}
            if (!message)
                throw ApplicationError(ErrorCode::InvalidArgument,
                                       "message id is invalid");
            const auto result = runDatabase(
                [this, actor = static_cast<UserId>(context.uid), message]
                { return chat_.recallMessage(actor, message, now()); });
            if (outboxCommitted_) outboxCommitted_();
            setReply(context, "chat.recall.accepted",
                     result.changed ? "recalled" : "already_recalled",
                     &result.message);
        });
    });

    if (!aiChat_)
        return;

    dispatcher.on("ai.generate", [this](WsMessageContext &context)
    {
        return handleRealtime(context, "ai.error", [&]
        {
            if (context.uid == 0 || context.inbound.conversationId == 0 ||
                context.inbound.toUserId == 0)
                throw ApplicationError(ErrorCode::InvalidArgument,
                                       "authenticated AI conversation is required");
            MessageId replyMessage=0;
            if(!context.inbound.replyTo.empty()){
                const auto&value=context.inbound.replyTo;
                if(value.find_first_not_of("0123456789")!=std::string::npos)throw ApplicationError(ErrorCode::InvalidArgument,"AI reply message id must be numeric");
                replyMessage=static_cast<MessageId>(std::stoull(value));
            }
            aiChat_->generate(
                {static_cast<UserId>(context.uid),
                 static_cast<UserId>(context.inbound.toUserId),
                 context.inbound.conversationId,
                 context.inbound.messageId,
                 context.inbound.text,
                 512,
                 context.inbound.aiTrigger.empty()?"explicit":context.inbound.aiTrigger,
                 replyMessage});
            setReply(context, "ai.accepted", "accepted");
        });
    });

    dispatcher.on("ai.cancel", [this](WsMessageContext &context)
    {
        return handleRealtime(context, "ai.error", [&]
        {
            if (context.uid == 0 || context.inbound.replyTo.empty())
                throw ApplicationError(ErrorCode::InvalidArgument,
                                       "generation id is required");
            if (!aiChat_->cancel(static_cast<UserId>(context.uid),
                                 context.inbound.replyTo))
                throw ApplicationError(ErrorCode::NotFound,
                                       "active generation not found");
            setReply(context, "ai.cancel.accepted", "accepted");
        });
    });
}

void Phase11AiEventSink::token(const AiTokenEvent &event)
{
    SseEvent notification;
    notification.id = event.generationId + ":" +
                      std::to_string(event.tokenIndex);
    notification.eventName = "ai.token";
    notification.data = "{\"generationId\":" +
                        quoteJson(event.generationId) +
                        ",\"conversationId\":" +
                        std::to_string(event.conversationId) +
                        ",\"index\":" + std::to_string(event.tokenIndex) +
                        ",\"text\":" + quoteJson(event.text) + "}";
    for (const auto recipient : event.recipients)
        (void)sse_.publish(recipient, notification);
}

void Phase11AiEventSink::completed(const AiCompletedEvent &event)
{
    SseEvent notification;
    notification.id = event.generationId + ":completed";
    notification.eventName = "ai.completed";
    notification.data = "{\"generationId\":" +
                        quoteJson(event.generationId) +
                        ",\"conversationId\":" +
                        std::to_string(event.conversationId) +
                        ",\"success\":" +
                        (event.success ? "true" : "false") +
                        ",\"cancelled\":" +
                        (event.cancelled ? "true" : "false") +
                        ",\"error\":" + quoteJson(event.error);
    if (event.message)
    {
        notification.data += ",\"messageId\":" +
                             quoteJson(std::to_string(event.message->id)) +
                             ",\"sequence\":" +
                             std::to_string(event.message->sequence);
    }
    notification.data += "}";
    for (const auto recipient : event.recipients)
        (void)sse_.publish(recipient, notification);
}

bool Phase11RealtimeOutboxSink::publish(const OutboxEvent &event)
{
    const auto age=std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::system_clock::now()-event.createdAt).count();
    if (age >= 0)
    {
        webserver::business_metrics::observe(webserver::business_metrics::Delivery, static_cast<unsigned long long>(age));
        webserver::business_metrics::observeOutboxDeliveryAge(static_cast<unsigned long long>(age));
    }
    if(event.type=="conversation.preferences"){
        (void)webSockets_.broadcastText(std::vector<UserId>{event.aggregateId},event.payload);
        SseEvent notification;notification.id=std::to_string(event.id);notification.eventName="conversation.preferences";notification.data=event.payload;(void)sse_.publish(event.aggregateId,notification);return true;
    }

    if (event.type == "message.created")
    {
        const auto message = messages_.findMessage(event.aggregateId);
        if (!message)
            return false;
        const auto members = conversations_.listMembers(message->conversationId);
        std::vector<UserId> users;
        users.reserve(members.size());
        for (const auto &member : members)
            users.push_back(member.userId);

        const auto json = persistedMessageJson(*message);
        (void)webSockets_.broadcastText(users, json);
        const auto conversation = conversations_.findConversation(
            message->conversationId);
        for (const auto user : users)
        {
            // 免打扰只压低“敲门铃”的 SSE 通知，不丢弃已持久消息，也不阻止
            // 已打开聊天页通过 WebSocket 实时看到内容。
            if (conversation && conversation->kind == ConversationKind::Direct &&
                user != message->senderId &&
                social_.contactSettings(user, message->senderId)
                    .notificationsMuted)
                continue;
            SseEvent notification;
            notification.id = std::to_string(event.id);
            notification.eventName = "message.notification";
            notification.data = json;
            (void)sse_.publish(user, notification);
        }
        // 零在线连接不算失败：消息已经持久化，离线用户会从 history 按 sequence 恢复。
        return true;
    }

    if (event.type == "message.recalled")
    {
        const auto message = messages_.findMessage(event.aggregateId);
        if (!message || message->state != MessageState::Recalled)
            return false;
        const auto members = conversations_.listMembers(message->conversationId);
        std::vector<UserId> users;
        users.reserve(members.size());
        for (const auto &member : members)
            users.push_back(member.userId);
        const auto json = persistedMessageJson(*message, "chat.message-recalled");
        (void)webSockets_.broadcastText(users, json);
        for (const auto user : users)
        {
            SseEvent notification;
            notification.id = std::to_string(event.id);
            notification.eventName = "message.recalled";
            notification.data = json;
            (void)sse_.publish(user, notification);
        }
        return true;
    }

    if (event.type == "message.delivered" || event.type == "message.read")
    {
        try
        {
            const auto [user, sequence] = receiptPayload(event.payload);
            const auto members = conversations_.listMembers(event.aggregateId);
            std::vector<UserId> users;
            users.reserve(members.size());
            for (const auto &member : members)
                users.push_back(member.userId);
            const auto state = event.type == "message.read" ? "read" : "delivered";
            const auto json = "{\"type\":\"chat.receipt\",\"conversationId\":" +
                              std::to_string(event.aggregateId) +
                              ",\"userId\":" + std::to_string(user) +
                              ",\"sequence\":" + std::to_string(sequence) +
                              ",\"state\":" + quoteJson(state) + "}";
            (void)webSockets_.broadcastText(users, json);
            for (const auto recipient : users)
            {
                SseEvent notification;
                notification.id = std::to_string(event.id);
                notification.eventName = "message.receipt";
                notification.data = json;
                (void)sse_.publish(recipient, notification);
            }
            return true;
        }
        catch (...)
        {
            return false;
        }
    }

    if (event.type == "conversation.created")
    {
        const auto members = conversations_.listMembers(event.aggregateId);
        for (const auto &member : members)
        {
            SseEvent notification;
            notification.id = std::to_string(event.id);
            notification.eventName = "conversation.invited";
            notification.data = "{\"conversationId\":" +
                                std::to_string(event.aggregateId) + "}";
            (void)sse_.publish(member.userId, notification);
        }
        return true;
    }

    if (event.type == "conversation.updated" ||
        event.type == "conversation.member-added" ||
        event.type == "conversation.member-removed" ||
        event.type == "conversation.member-left" ||
        event.type == "conversation.member-role-changed" ||
        event.type == "conversation.member-muted" ||
        event.type == "conversation.dissolved")
    {
        try
        {
            std::optional<UserId> subject;
            if (!event.payload.empty())
                subject = static_cast<UserId>(std::stoull(event.payload));

            const auto members = conversations_.listMembers(event.aggregateId);
            std::vector<UserId> users;
            users.reserve(members.size() + (subject ? 1 : 0));
            for (const auto &member : members)
                users.push_back(member.userId);
            // 被移除或主动退出的成员已经不在成员表中，但仍应收到最后一张“离群回执”。
            if (subject && std::find(users.begin(), users.end(), *subject) == users.end())
                users.push_back(*subject);

            const auto action = event.type.substr(std::string("conversation.").size());
            const auto json = "{\"type\":\"conversation.updated\",\"conversationId\":" +
                              std::to_string(event.aggregateId) +
                              ",\"action\":" + quoteJson(action) +
                              ",\"userId\":" +
                              (subject ? std::to_string(*subject) : "null") + "}";
            (void)webSockets_.broadcastText(users, json);
            for (const auto user : users)
            {
                SseEvent notification;
                notification.id = std::to_string(event.id);
                notification.eventName = "conversation.updated";
                notification.data = json;
                (void)sse_.publish(user, notification);
            }

            if (event.type == "conversation.member-added" && subject)
            {
                SseEvent invitation;
                invitation.id = std::to_string(event.id) + ":invite";
                invitation.eventName = "conversation.invited";
                invitation.data = "{\"conversationId\":" +
                                  std::to_string(event.aggregateId) + "}";
                (void)sse_.publish(*subject, invitation);
            }
            return true;
        }
        catch (...)
        {
            return false;
        }
    }

    if (event.type == "friend.request")
    {
        try
        {
            const auto receiver = static_cast<UserId>(std::stoull(event.payload));
            SseEvent notification;
            notification.id = std::to_string(event.id);
            notification.eventName = "friend.request";
            notification.data = "{\"requestId\":" +
                                std::to_string(event.aggregateId) + "}";
            (void)sse_.publish(receiver, notification);
            return true;
        }
        catch (...)
        {
            return false;
        }
    }

    if (event.type == "friend.decided")
    {
        const auto request = social_.findFriendRequest(event.aggregateId);
        if (!request)
            return false;
        const auto action = request->state == FriendRequestState::Accepted
                                ? "accepted" : "rejected";
        const auto json = "{\"type\":\"friend.updated\",\"action\":" +
                          quoteJson(action) + ",\"userId\":" +
                          std::to_string(request->senderId) + "}";
        const std::vector<UserId> users{request->senderId, request->receiverId};
        (void)webSockets_.broadcastText(users, json);
        for (const auto user : users)
        {
            SseEvent notification;
            notification.id = std::to_string(event.id);
            notification.eventName = "friend.updated";
            notification.data = json;
            (void)sse_.publish(user, notification);
        }
        return true;
    }

    if (event.type == "friend.removed" || event.type == "friend.updated" ||
        event.type == "friend.blocked" || event.type == "friend.unblocked")
    {
        try
        {
            const auto target = static_cast<UserId>(std::stoull(event.payload));
            const auto action = event.type.substr(std::string("friend.").size());
            std::vector<UserId> recipients{event.aggregateId};
            if (event.type == "friend.removed")
                recipients.push_back(target);
            const auto json = "{\"type\":\"friend.updated\",\"action\":" +
                              quoteJson(action) + ",\"userId\":" +
                              std::to_string(target) + "}";
            (void)webSockets_.broadcastText(recipients, json);
            for (const auto user : recipients)
            {
                SseEvent notification;
                notification.id = std::to_string(event.id);
                notification.eventName = "friend.updated";
                notification.data = json;
                (void)sse_.publish(user, notification);
            }
            return true;
        }
        catch (...)
        {
            return false;
        }
    }

    if (event.type == "presence.updated")
    {
        try
        {
            const auto connections = std::stoull(event.payload);
            const auto friends = social_.listFriendIds(event.aggregateId);
            const auto lastActive = std::chrono::duration_cast<
                std::chrono::milliseconds>(event.createdAt.time_since_epoch()).count();
            const auto json = "{\"type\":\"presence.update\",\"userId\":" +
                              std::to_string(event.aggregateId) +
                              ",\"online\":" +
                              (connections ? "true" : "false") +
                              ",\"connections\":" +
                              std::to_string(connections) +
                              ",\"lastActiveAt\":" +
                              std::to_string(lastActive) + "}";
            (void)webSockets_.broadcastText(friends, json);
            for (const auto user : friends)
            {
                SseEvent notification;
                notification.id = std::to_string(event.id);
                notification.eventName = "presence.update";
                notification.data = json;
                (void)sse_.publish(user, notification);
            }
            return true;
        }
        catch (...)
        {
            return false;
        }
    }

    // 当前版本尚无外部消费者的事件也要确认，否则一个已知但无需推送的事件会永久
    // 堵住后面的消息。事件的持久业务结果已经在同一事务中完成。
    return true;
}

Phase11OutboxPump::Phase11OutboxPump(IOutboxRepository &outbox,
                                     IOutboxEventSink &sink,
                                     std::chrono::milliseconds commitBatchWindow)
    : Phase11OutboxPump([dispatcher = OutboxDispatcher(outbox, sink)](std::size_t limit, TimePoint stamp) mutable {
        return dispatcher.dispatchPending(limit, stamp);
    }, commitBatchWindow)
{
}

Phase11OutboxPump::Phase11OutboxPump(Cycle cycle, std::chrono::milliseconds commitBatchWindow)
    : dispatch_(std::move(cycle)), commitBatchWindow_(commitBatchWindow),
      worker_([this] { run(); })
{
}

Phase11OutboxPump::~Phase11OutboxPump()
{
    stop();
}

void Phase11OutboxPump::stop() noexcept
{
    if (stopping_.exchange(true, std::memory_order_acq_rel))
        return;
    wake_.notify_all();
    if (worker_.joinable())
        worker_.join();
}

void Phase11OutboxPump::notifyCommitted() noexcept
{
    {
        std::lock_guard lock(mutex_);
        ++wakeGeneration_;
        commitWakeClock_.committed();
    }
    wakeups_.fetch_add(1, std::memory_order_relaxed);
    wake_.notify_one();
}

Phase11OutboxPump::Snapshot Phase11OutboxPump::snapshot() const noexcept
{
    return {cycles_.load(std::memory_order_relaxed),
            wakeups_.load(std::memory_order_relaxed),
            attempted_.load(std::memory_order_relaxed),
            published_.load(std::memory_order_relaxed),
            blocked_.load(std::memory_order_relaxed),
            failures_.load(std::memory_order_relaxed),
            lastBatch_.load(std::memory_order_relaxed),
            batchHighWatermark_.load(std::memory_order_relaxed),
            oldestAttemptAgeMicroseconds_.load(std::memory_order_relaxed),
            recentPendingAgeMicroseconds_.load(std::memory_order_relaxed)};
}

void Phase11OutboxPump::run() noexcept
{
    while (!stopping_.load(std::memory_order_acquire))
    {
        std::uint64_t observedGeneration = 0;
        {
            std::lock_guard lock(mutex_);
            observedGeneration = wakeGeneration_;
            if(const auto delay=commitWakeClock_.dispatchStarted())
                webserver::business_metrics::observe(webserver::business_metrics::CommitWake,delay->count());
        }
        std::chrono::milliseconds delay{250};
        try
        {
            webserver::business_metrics::Timer cycleTimer{webserver::business_metrics::OutboxCycle};
            const auto result = dispatch_(100, now());
            recentPendingAgeMicroseconds_.store(result.oldestAttemptAge.count(), std::memory_order_relaxed);
            cycles_.fetch_add(1, std::memory_order_relaxed);
            attempted_.fetch_add(result.attempted, std::memory_order_relaxed);
            published_.fetch_add(result.published, std::memory_order_relaxed);
            if (result.blocked)
                blocked_.fetch_add(1, std::memory_order_relaxed);
            lastBatch_.store(result.attempted, std::memory_order_relaxed);
            auto high = batchHighWatermark_.load(std::memory_order_relaxed);
            while (high < result.attempted &&
                   !batchHighWatermark_.compare_exchange_weak(
                       high, result.attempted, std::memory_order_relaxed)) {}
            auto oldest = oldestAttemptAgeMicroseconds_.load(
                std::memory_order_relaxed);
            const auto age = static_cast<std::uint64_t>(
                result.oldestAttemptAge.count());
            while (oldest < age &&
                   !oldestAttemptAgeMicroseconds_.compare_exchange_weak(
                       oldest, age, std::memory_order_relaxed)) {}
            if (result.published == 100)
                delay = std::chrono::milliseconds{1};
            else if (result.blocked)
                delay = std::chrono::milliseconds{500};
        }
        catch (...)
        {
            recentPendingAgeMicroseconds_.store(-1, std::memory_order_relaxed);
            failures_.fetch_add(1, std::memory_order_relaxed);
            delay = std::chrono::seconds{1};
        }
        std::unique_lock lock(mutex_);
        wake_.wait_for(lock, delay, [this, observedGeneration]
        {
            return stopping_.load(std::memory_order_acquire) ||
                   wakeGeneration_ != observedGeneration;
        });
        // Coalesce an ordinary commit wake into one background dispatch transaction.
        // The sender has already committed; the window only delays event publication.
        if (delay == std::chrono::milliseconds{250} && wakeGeneration_ != observedGeneration &&
            commitBatchWindow_.count() > 0)
        {
            wake_.wait_for(lock, commitBatchWindow_, [this] {
                return stopping_.load(std::memory_order_acquire);
            });
        }
    }
}

} // namespace webserver::phase11::transport
