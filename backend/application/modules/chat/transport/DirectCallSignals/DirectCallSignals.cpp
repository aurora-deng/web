#include "backend/application/modules/chat/transport/DirectCallSignals/DirectCallSignals.h"

#include "backend/application/modules/chat/application/ChatService/ChatService.h"
#include "backend/application/modules/chat/domain/DirectCallMedia/DirectCallMedia.h"
#include "backend/server/websocket/WebSocketCodec/WebSocketCodec.h"
#include "backend/server/websocket/WebSocketDispatcher/WebSocketDispatcher.h"
#include "backend/server/websocket/WebSocketDispatcher/WsMessageContext.h"
#include "backend/server/websocket/WebSocketSessionManager/WebSocketSessionManager.h"

#include <algorithm>
#include <string_view>

namespace webserver::phase11::transport {
namespace {
using namespace std::chrono_literals;

bool validToken(std::string_view value)
{
    return value.size() == 36 && std::all_of(value.begin(), value.end(), [](char ch) {
        return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || ch == '-';
    });
}

void reject(WsMessageContext &context, std::string status)
{
    WebSocketMessage reply;
    reply.type = "chat.call.error";
    reply.messageId = context.inbound.replyTo;
    reply.conversationId = context.inbound.conversationId;
    reply.status = std::move(status);
    context.outbound.type = reply.type;
    context.outbound.opcode = WsOpcode::Text;
    context.outbound.text = WebSocketCodec::serializeApplicationMessage(reply);
    context.hasOutbound = true;
}

bool publish(WebSocketSessionManager &manager, UserId recipient, UserId sender,
             ConversationId conversation, std::string_view id, std::string_view tab,
             std::string_view action, std::string_view content = {})
{
    WebSocketMessage event;
    event.type = "chat.call.event";
    event.messageId = id;
    event.replyTo = tab;
    event.fromUserId = sender;
    event.conversationId = conversation;
    event.status = action;
    event.text = content;
    // sendText routes to the most recently registered connection. An invite
    // must reach every device so that the first successful accept can claim it.
    return manager.broadcastText({recipient}, WebSocketCodec::serializeApplicationMessage(event)) > 0;
}
}

void DirectCallSignals::registerHandlers(WebSocketDispatcher &dispatcher)
{
    auto execution = dispatcher.withExecutor([this](auto task) {
        return executor_.submit(std::move(task));
    });
    dispatcher.on("chat.call", [this](WsMessageContext &context) {
        try {
            handle(context);
        } catch (const ApplicationError &) {
            reject(context, "forbidden");
        } catch (const std::exception &) {
            reject(context, "unavailable");
        }
        return true;
    });
}

void DirectCallSignals::handle(WsMessageContext &context)
{
    const auto &message = context.inbound;
    const auto actor = static_cast<UserId>(context.uid);
    const auto conversation = message.conversationId;
    const auto &tab = message.messageId;
    const auto &id = message.replyTo;
    const auto &action = message.status;
    const auto &sdp = message.text;
    const bool inviting = action == "invite";
    const bool negotiation = action == "offer" || action == "answer";
    const bool ending = action == "end" || action == "decline";
    const bool validAction = negotiation || ending || inviting ||
                             action == "accept" || action == "keepalive";
    if (message.version != 1 || !actor || !conversation || !context.manager || message.toUserId || !validAction ||
        !validToken(tab) || !validToken(id) ||
        (negotiation ? (sdp.size() > 16384 || !sdp.starts_with("v=0\r\n"))
                     : inviting ? sdp != "audio" && sdp != "video" : !sdp.empty()))
        return reject(context, "invalid");

    // User identity and the recipient come from authentication and conversation membership.
    // The client never supplies the recipient.
    DirectCallPolicy policy;
    if (!ending)
        policy = chat_.directCallPolicy(actor, conversation);
    if (context.stopRequested()) return;

    auto &manager = *context.manager;
    std::lock_guard lock(mutex_);
    const auto now = Clock::now();
    for (auto it = calls_.begin(); it != calls_.end();) {
        const auto &call = it->second;
        if (now < call.callerExpires && now < call.calleeExpires) {
            ++it;
            continue;
        }
        publish(manager, call.caller, call.callee, it->first, call.id, call.callerTab, "expired");
        publish(manager, call.callee, call.caller, it->first, call.id, call.calleeTab, "expired");
        it = calls_.erase(it);
    }

    if (inviting) {
        const auto kind = sdp == "video" ? DirectCallKind::Video : DirectCallKind::Audio;
        if (!policy.own.allows(kind)) return reject(context, "call-consent-own");
        if (!policy.mutual.allows(kind)) return reject(context, "call-consent-peer");
        const auto allowedPeer = policy.peer;
        if (calls_.size() >= 256) return reject(context, "unavailable");
        const auto busy = [actor, allowedPeer](const auto &entry) {
            const auto &call = entry.second;
            return call.caller == actor || call.callee == actor ||
                   call.caller == allowedPeer || call.callee == allowedPeer;
        };
        if (std::any_of(calls_.begin(), calls_.end(), busy)) return reject(context, "busy");
        const auto expiry = now + 45s;
        const auto [it, inserted] = calls_.try_emplace(conversation,
            Call{id, actor, allowedPeer, tab, {}, Phase::Ringing, kind, expiry, expiry});
        if (!inserted) return reject(context, "busy");
        if (!publish(manager, allowedPeer, actor, conversation, id, {}, "invite", sdp)) {
            calls_.erase(it);
            return reject(context, "offline");
        }
        return;
    }

    const auto it = calls_.find(conversation);
    if (it == calls_.end() || it->second.id != id) return reject(context, "closed");
    auto &call = it->second;
    if (actor != call.caller && actor != call.callee) return reject(context, "forbidden");
    const bool fromCaller = actor == call.caller;
    const UserId peer = fromCaller ? call.callee : call.caller;
    auto &ownTab = fromCaller ? call.callerTab : call.calleeTab;
    const auto &peerTab = fromCaller ? call.calleeTab : call.callerTab;
    if ((!ownTab.empty() && ownTab != tab) || (policy.peer && policy.peer != peer))
        return reject(context, "forbidden");
    if (!ending && !policy.mutual.allows(call.kind)) {
        publish(manager, peer, actor, conversation, id, peerTab, "end");
        publish(manager, actor, peer, conversation, id, ownTab, "end");
        calls_.erase(it);
        return reject(context, "call-consent-revoked");
    }
    if (negotiation && !acceptsDirectCallMedia(sdp, call.kind))
        return reject(context, "call-media");

    if (action == "accept" && !fromCaller && call.phase == Phase::Ringing) {
        call.calleeTab = tab;
        call.phase = Phase::Accepted;
        call.callerExpires = call.calleeExpires = now + 75s;
        if (!publish(manager, peer, actor, conversation, id, peerTab, "accept")) {
            calls_.erase(it);
            return reject(context, "offline");
        }
        // All callee tabs receive this so the tabs that lost the accept race can stop ringing.
        publish(manager, actor, peer, conversation, id, tab, "accepted-here");
    } else if ((action == "decline" && !fromCaller && call.phase == Phase::Ringing) ||
               (action == "end" && !ownTab.empty())) {
        publish(manager, peer, actor, conversation, id, peerTab, "end");
        if (call.phase == Phase::Ringing && !fromCaller)
            publish(manager, actor, peer, conversation, id, {}, "end");
        calls_.erase(it);
    } else if ((action == "offer" && fromCaller && call.phase == Phase::Accepted) ||
               (action == "answer" && !fromCaller && call.phase == Phase::Offered)) {
        if (!publish(manager, peer, actor, conversation, id, peerTab, action, sdp)) {
            calls_.erase(it);
            return reject(context, "offline");
        }
        call.phase = fromCaller ? Phase::Offered : Phase::Connected;
    } else if (action == "keepalive" && call.phase != Phase::Ringing && !ownTab.empty()) {
        (fromCaller ? call.callerExpires : call.calleeExpires) = now + 75s;
    } else {
        reject(context, "invalid");
    }
}

}
