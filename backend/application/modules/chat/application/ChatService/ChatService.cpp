#include "backend/application/observability/operations/BusinessOperation.h"
#include "backend/application/modules/chat/application/ChatService/ChatService.h"
#include "backend/application/observability/tracing/Telemetry.h"

#include <algorithm>
#include <chrono>
#include <set>

namespace webserver::phase11
{

Message ChatService::visibleMessage(UserId user,ConversationId conversation,MessageId id)const
{
    (void)requireMember(user,conversation);const auto message=messages_.findMessage(id);
    if(!message||message->conversationId!=conversation||message->state!=MessageState::Active)throw ApplicationError(ErrorCode::NotFound,"referenced message is not visible");
    return *message;
}
Conversation ChatService::requireConversation(ConversationId conversation) const
{
    const auto found = conversations_.findConversation(conversation);
    if (!found)
        throw ApplicationError(ErrorCode::NotFound, "conversation not found");
    return *found;
}

UserId ChatService::directCallPeer(UserId actor, ConversationId conversation) const
{
    const auto current = requireConversation(conversation);
    if (current.kind != ConversationKind::Direct || current.state != ConversationState::Active)
        throw ApplicationError(ErrorCode::Forbidden, "call requires an active direct conversation");
    bool actorIsAi = false;
    (void)requireMember(actor, conversation, &actorIsAi);
    const auto members = conversations_.listMembers(conversation);
    const auto peer = std::find_if(members.begin(), members.end(), [actor](const auto &member)
    { return member.userId != actor; });
    if (members.size() != 2 || peer == members.end() || actorIsAi)
        throw ApplicationError(ErrorCode::Forbidden, "call requires two human participants");

    const auto user = users_.findUser(peer->userId);
    if (!user || user->disabled || user->aiAccount ||
        social_.blockedEitherDirection(actor, peer->userId) ||
        !social_.areFriends(actor, peer->userId))
        throw ApplicationError(ErrorCode::Forbidden, "call is restricted by contact permissions");
    return peer->userId;
}

DirectCallPolicy ChatService::directCallPolicy(UserId actor, ConversationId conversation) const
{
    const auto peer = directCallPeer(actor, conversation);
    if (!callConsent_)
        throw ApplicationError(ErrorCode::Unavailable, "call preferences unavailable");
    return callConsent_->callPolicy(conversation, actor, peer);
}

DirectCallPolicy ChatService::setDirectCallConsent(UserId actor, ConversationId conversation,
                                                 DirectCallConsent consent)
{
    auto transaction = database_.beginTransaction();
    const auto peer = directCallPeer(actor, conversation);
    if (!callConsent_)
        throw ApplicationError(ErrorCode::Unavailable, "call preferences unavailable");
    if (!callConsent_->setCallConsent(conversation, actor, consent))
        throw ApplicationError(ErrorCode::Conflict, "conversation membership changed");
    const auto policy = callConsent_->callPolicy(conversation, actor, peer);
    transaction->commit();
    return policy;
}

ConversationMember ChatService::requireMember(
    UserId user, ConversationId conversation, bool *aiAccount) const
{
    const auto actor=users_.findUser(user);
    if(!actor||actor->disabled)
        throw ApplicationError(ErrorCode::Forbidden,"active account required");
    const auto member = conversations_.findMember(conversation, user);
    if (!member)
        throw ApplicationError(ErrorCode::Forbidden,
                               "user is not a conversation member");
    if (aiAccount)
        *aiAccount = actor->aiAccount;
    return *member;
}

Conversation ChatService::requireActiveGroup(ConversationId conversation) const
{
    const auto found = requireConversation(conversation);
    if (found.kind != ConversationKind::Group)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "operation requires a group conversation");
    if (found.state != ConversationState::Active)
        throw ApplicationError(ErrorCode::Conflict,
                               "group conversation has been dissolved");
    return found;
}

void ChatService::requireDirectMessaging(UserId sender, bool senderIsAi, const User &recipient) const
{
    if (recipient.disabled)
        throw ApplicationError(ErrorCode::Forbidden, "direct recipient is unavailable");
    const bool human = !senderIsAi && !recipient.aiAccount;
    if (human && privacy_)
    {
        if (!privacy_->directMessageAllowed(sender, recipient.id))
            throw ApplicationError(ErrorCode::Forbidden, "对方的私信设置不允许发送。请核对关注或好友关系。");
        return;
    }
    if (social_.blockedEitherDirection(sender, recipient.id))
        throw ApplicationError(ErrorCode::Forbidden, "direct messages are blocked by a privacy rule");
    if (human && !social_.areFriends(sender, recipient.id))
        throw ApplicationError(ErrorCode::Forbidden, "direct messages require friendship");
}

Conversation ChatService::createDirectConversation(UserId requester,
                                                    UserId peer,
                                                    TimePoint now)
{
    if (requester == peer)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "direct conversation needs two users");
    const auto first = users_.findUser(requester);
    const auto second = users_.findUser(peer);
    if (!first || !second)
        throw ApplicationError(ErrorCode::NotFound, "user not found");
    if (first->disabled)
        throw ApplicationError(ErrorCode::Forbidden, "active account required");
    requireDirectMessaging(requester, first->aiAccount, *second);
    if (const auto existing =
            conversations_.findDirectConversation(requester, peer))
        return *existing;

    auto transaction = database_.beginTransaction();
    Conversation conversation;
    conversation.kind = ConversationKind::Direct;
    conversation.createdBy = requester;
    conversation.createdAt = now;
    const auto created = conversations_.createConversation(
        std::move(conversation),
        {{0, requester, MemberRole::Member, 0, 0, now},
         {0, peer, MemberRole::Member, 0, 0, now}});
    outbox_.appendOutbox({0, "conversation.created", "conversation",
                          created.id, std::to_string(created.id), now, {}});
    transaction->commit();
    return created;
}

Conversation ChatService::createGroupConversation(
    UserId owner, std::string title, std::vector<UserId> members,
    TimePoint now)
{
    if (!users_.findUser(owner))
        throw ApplicationError(ErrorCode::NotFound, "owner not found");
    if (title.empty() || title.size() > 80)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "group title length must be between 1 and 80");

    std::set<UserId> uniqueMembers(members.begin(), members.end());
    uniqueMembers.insert(owner);
    if (uniqueMembers.size() > 500)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "group member limit exceeded");

    std::vector<ConversationMember> records;
    records.reserve(uniqueMembers.size());
    for (const auto user : uniqueMembers)
    {
        if (!users_.findUser(user))
            throw ApplicationError(ErrorCode::NotFound,
                                   "group member not found");
        records.push_back(
            {0, user, user == owner ? MemberRole::Owner : MemberRole::Member,
             0, 0, now});
    }

    auto transaction = database_.beginTransaction();
    Conversation conversation;
    conversation.kind = ConversationKind::Group;
    conversation.title = std::move(title);
    conversation.createdBy = owner;
    conversation.createdAt = now;
    const auto created = conversations_.createConversation(
        std::move(conversation), std::move(records));
    outbox_.appendOutbox({0, "conversation.created", "conversation",
                          created.id, std::to_string(created.id), now, {}});
    transaction->commit();
    return created;
}

void ChatService::addGroupMember(UserId actor, ConversationId conversation,
                                 UserId member, TimePoint now)
{
    auto transaction = database_.beginTransaction();
    (void)requireActiveGroup(conversation);
    const auto actorMembership = requireMember(actor, conversation);
    if (actorMembership.role != MemberRole::Owner &&
        actorMembership.role != MemberRole::Administrator)
        throw ApplicationError(ErrorCode::Forbidden,
                               "only group owners and administrators can add members");
    if (!users_.findUser(member))
        throw ApplicationError(ErrorCode::NotFound, "new member not found");
    if (conversations_.listMembers(conversation).size() >= 500)
        throw ApplicationError(ErrorCode::Conflict,
                               "group member limit exceeded");

    if (!conversations_.addMember(
            {conversation, member, MemberRole::Member, 0, 0, now}))
        throw ApplicationError(ErrorCode::Conflict,
                               "user is already a group member");
    outbox_.appendOutbox({0, "conversation.member-added", "conversation",
                          conversation, std::to_string(member), now, {}});
    transaction->commit();
}

Conversation ChatService::updateGroupProfile(
    UserId actor, ConversationId conversation, std::string title,
    std::string announcement, TimePoint now)
{
    auto transaction = database_.beginTransaction();
    (void)requireActiveGroup(conversation);
    const auto actorMembership = requireMember(actor, conversation);
    if (actorMembership.role == MemberRole::Member)
        throw ApplicationError(ErrorCode::Forbidden,
                               "only group owners and administrators can edit the group");
    if (title.empty() || title.size() > 80)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "group title length must be between 1 and 80");
    if (announcement.size() > 4096)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "group announcement is too long");

    if (!conversations_.updateConversationProfile(
            conversation, std::move(title), std::move(announcement)))
        throw ApplicationError(ErrorCode::Conflict,
                               "group profile could not be updated");
    outbox_.appendOutbox({0, "conversation.updated", "conversation",
                          conversation, {}, now, {}});
    transaction->commit();
    return requireConversation(conversation);
}

void ChatService::setGroupMemberRole(UserId actor,
                                     ConversationId conversation,
                                     UserId member, MemberRole role,
                                     TimePoint now)
{
    auto transaction = database_.beginTransaction();
    (void)requireActiveGroup(conversation);
    const auto actorMembership = requireMember(actor, conversation);
    const auto target = requireMember(member, conversation);
    if (actorMembership.role != MemberRole::Owner)
        throw ApplicationError(ErrorCode::Forbidden,
                               "only the group owner can change member roles");
    if (target.role == MemberRole::Owner || role == MemberRole::Owner)
        throw ApplicationError(ErrorCode::Forbidden,
                               "the owner role cannot be changed here");
    if (role != MemberRole::Member && role != MemberRole::Administrator)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "role must be member or administrator");
    if (target.role == role)
    {
        transaction->commit();
        return;
    }

    if (!conversations_.updateMemberRole(conversation, member, role))
        throw ApplicationError(ErrorCode::NotFound, "group member not found");
    outbox_.appendOutbox({0, "conversation.member-role-changed", "conversation",
                          conversation, std::to_string(member), now, {}});
    transaction->commit();
}

void ChatService::setGroupMemberMute(
    UserId actor, ConversationId conversation, UserId member,
    std::optional<TimePoint> mutedUntil, TimePoint now)
{
    auto transaction = database_.beginTransaction();
    (void)requireActiveGroup(conversation);
    const auto actorMembership = requireMember(actor, conversation);
    const auto target = requireMember(member, conversation);
    if (actorMembership.role == MemberRole::Member)
        throw ApplicationError(ErrorCode::Forbidden,
                               "only group owners and administrators can mute members");
    if (target.role == MemberRole::Owner ||
        (actorMembership.role == MemberRole::Administrator &&
         target.role != MemberRole::Member))
        throw ApplicationError(ErrorCode::Forbidden,
                               "the selected member cannot be muted by this actor");
    if (mutedUntil &&
        (*mutedUntil <= now || *mutedUntil > now + std::chrono::hours(24 * 30)))
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "mute duration must be between 1 second and 30 days");

    if (!conversations_.updateMemberMute(conversation, member, mutedUntil))
        throw ApplicationError(ErrorCode::NotFound, "group member not found");
    outbox_.appendOutbox({0, "conversation.member-muted", "conversation",
                          conversation, std::to_string(member), now, {}});
    transaction->commit();
}

void ChatService::removeGroupMember(UserId actor,
                                    ConversationId conversation,
                                    UserId member, TimePoint now)
{
    auto transaction = database_.beginTransaction();
    (void)requireActiveGroup(conversation);
    const auto actorMembership = requireMember(actor, conversation);
    const auto target = requireMember(member, conversation);
    if (actor == member)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "use leave group to remove yourself");
    if (actorMembership.role == MemberRole::Member)
        throw ApplicationError(ErrorCode::Forbidden,
                               "only group owners and administrators can remove members");
    if (target.role == MemberRole::Owner ||
        (actorMembership.role == MemberRole::Administrator &&
         target.role != MemberRole::Member))
        throw ApplicationError(ErrorCode::Forbidden,
                               "the selected member cannot be removed by this actor");

    if (!conversations_.removeMember(conversation, member))
        throw ApplicationError(ErrorCode::NotFound, "group member not found");
    outbox_.appendOutbox({0, "conversation.member-removed", "conversation",
                          conversation, std::to_string(member), now, {}});
    transaction->commit();
}

void ChatService::leaveGroup(UserId user, ConversationId conversation,
                             TimePoint now)
{
    auto transaction = database_.beginTransaction();
    (void)requireActiveGroup(conversation);
    const auto membership = requireMember(user, conversation);
    if (membership.role == MemberRole::Owner)
        throw ApplicationError(ErrorCode::Conflict,
                               "the group owner must dissolve the group");

    if (!conversations_.removeMember(conversation, user))
        throw ApplicationError(ErrorCode::NotFound, "group member not found");
    outbox_.appendOutbox({0, "conversation.member-left", "conversation",
                          conversation, std::to_string(user), now, {}});
    transaction->commit();
}

void ChatService::dissolveGroup(UserId actor, ConversationId conversation,
                                TimePoint now)
{
    auto transaction = database_.beginTransaction();
    (void)requireActiveGroup(conversation);
    const auto membership = requireMember(actor, conversation);
    if (membership.role != MemberRole::Owner)
        throw ApplicationError(ErrorCode::Forbidden,
                               "only the group owner can dissolve the group");

    if (!conversations_.dissolveConversation(conversation, actor, now))
        throw ApplicationError(ErrorCode::Conflict,
                               "group was already dissolved");
    outbox_.appendOutbox({0, "conversation.dissolved", "conversation",
                          conversation, std::to_string(actor), now, {}});
    transaction->commit();
}

AppendMessageResult ChatService::sendText(
    UserId sender, ConversationId conversation,
    std::string clientMessageId, std::string body, TimePoint now,
    MessageModelTrace trace)
{
    return sendMessage(sender, conversation, std::move(clientMessageId),
                       std::move(body), std::nullopt, now, std::move(trace));
}

AppendMessageResult ChatService::sendThreadReply(
    UserId sender, ConversationId conversation, MessageId root,
    std::string clientMessageId, std::string body, TimePoint now)
{
    return sendMessage(sender, conversation, std::move(clientMessageId),
                       std::move(body), std::nullopt, now, {}, root);
}

AppendMessageResult ChatService::sendFile(
    UserId sender, ConversationId conversation,
    std::string clientMessageId, std::string caption, FileId file,
    TimePoint now)
{
    if (!file)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "file id is required");
    return sendMessage(sender, conversation, std::move(clientMessageId),
                       std::move(caption), file, now, {});
}

AppendMessageResult ChatService::sendMessage(
    UserId sender, ConversationId conversation,
    std::string clientMessageId, std::string body,
    std::optional<FileId> file, TimePoint now, MessageModelTrace trace,
    std::optional<MessageId> threadRootId)
{
    const telemetry::BusinessOperation observation(telemetry::Series::ChatSend);
    if (clientMessageId.empty() || clientMessageId.size() > 128)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "invalid client message id");
    if (body.size() > 16 * 1024 || (!file && body.empty()))
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "message body length is out of range");

    auto transaction = database_.beginTransaction();
    const auto current = requireConversation(conversation);
    if (current.state != ConversationState::Active)
        throw ApplicationError(ErrorCode::Conflict,
                               "conversation has been dissolved");
    bool senderIsAi = false;
    const auto membership = requireMember(sender, conversation, &senderIsAi);
    if (membership.mutedUntil && *membership.mutedUntil > now)
        throw ApplicationError(ErrorCode::Forbidden,
                               "group member is currently muted");
    if (current.kind == ConversationKind::Direct)
    {
        const auto members = conversations_.listMembers(conversation);
        const auto peer = std::find_if(
            members.begin(), members.end(), [sender](const auto &member)
            { return member.userId != sender; });
        if (peer == members.end())
            throw ApplicationError(ErrorCode::Forbidden,
                                   "direct messages are blocked by a privacy rule");
        const auto peerUser = users_.findUser(peer->userId);
        if (!peerUser)
            throw ApplicationError(ErrorCode::NotFound, "direct user not found");
        // requireMember already validated the sender inside this transaction.
        requireDirectMessaging(sender, senderIsAi, *peerUser);
    }
    std::optional<FileObject> selectedFile;
    if (file)
    {
        selectedFile = files_.findFile(*file);
        if (!selectedFile || selectedFile->state != FileState::Ready)
            throw ApplicationError(ErrorCode::Conflict,
                                   "file upload is not ready");
        if (selectedFile->ownerId != sender)
            throw ApplicationError(ErrorCode::Forbidden,
                                   "only the file owner can send this upload");
    }
    if (threadRootId)
    {
        const auto root = messages_.findMessage(*threadRootId);
        if (!root || root->conversationId != conversation || root->threadRootId)
            throw ApplicationError(ErrorCode::NotFound, "thread root not found in this conversation");
    }
    const auto originalBody = body;
    Message message{0, conversation, 0, sender, std::move(clientMessageId),
                    body, std::move(trace), now};
    message.threadRootId = threadRootId;
    auto appended = messages_.appendMessage(std::move(message));
    if (!appended.inserted)
    {
        // 相同幂等键只允许重放完全相同的命令。文件 ID 也属于命令内容，防止
        // 客户端错误复用 clientMessageId 时把旧消息悄悄换成另一个文件。
        const auto &existing = appended.message;
        const bool sameFile = !file
                                  ? existing.attachments.empty()
                                  : existing.attachments.size() == 1 &&
                                        existing.attachments.front().fileId == *file;
        if (existing.body != originalBody || !sameFile || existing.threadRootId != threadRootId)
            throw ApplicationError(ErrorCode::Conflict,
                                   "client message id was reused with different content");
        transaction->commit();
        return appended;
    }
    if (file)
    {
        if (!files_.attachFile(appended.message.id, *file))
            throw ApplicationError(ErrorCode::Conflict,
                                   "file could not be attached to message");
        const auto hydrated = messages_.findMessage(appended.message.id);
        if (!hydrated || hydrated->attachments.size() != 1)
            throw ApplicationError(ErrorCode::Unavailable,
                                   "file attachment could not be loaded");
        appended.message = *hydrated;
    }
    // 能发出消息，说明发送者已经进入并阅读到当前会话位置。同步推进自己的游标，
    // 避免刚发出的消息在刷新页面后反过来计入自己的未读数。
    (void)conversations_.updateRead(conversation, sender,
                                    appended.message.sequence);
    outbox_.appendOutbox({0, "message.created", "message",
                          appended.message.id,
                          std::to_string(appended.message.id), now, {}});
    transaction->commit();
    return appended;
}

RecallMessageResult ChatService::recallMessage(UserId actor,
                                               MessageId message,
                                               TimePoint now)
{
    auto transaction = database_.beginTransaction();
    const auto existing = messages_.findMessage(message);
    if (!existing)
        throw ApplicationError(ErrorCode::NotFound, "message not found");
    const auto conversation = requireConversation(existing->conversationId);
    if (conversation.state != ConversationState::Active)
        throw ApplicationError(ErrorCode::Conflict,
                               "conversation has been dissolved");
    const auto actorMembership = requireMember(actor, existing->conversationId);
    if (existing->senderId != actor)
    {
        if (conversation.kind != ConversationKind::Group ||
            actorMembership.role == MemberRole::Member)
            throw ApplicationError(ErrorCode::Forbidden,
                                   "only the sender or a group moderator can recall this message");
        const auto senderMembership = conversations_.findMember(
            existing->conversationId, existing->senderId);
        if (actorMembership.role == MemberRole::Administrator &&
            senderMembership && senderMembership->role != MemberRole::Member)
            throw ApplicationError(ErrorCode::Forbidden,
                                   "administrators cannot recall owner or administrator messages");
    }
    if (existing->state == MessageState::Recalled)
    {
        transaction->commit();
        return {*existing, false};
    }
    // Product rule: the sender/moderator has an inclusive 180-second window.
    // The repository still retains the row and the transaction emits one event.
    constexpr auto recallWindow = std::chrono::minutes(3);
    if (now < existing->createdAt || now - existing->createdAt > recallWindow)
        throw ApplicationError(ErrorCode::Conflict,
                               "message recall window has expired");

    auto recalled = messages_.recallMessage(message, actor, now);
    if (!recalled.message.id)
        throw ApplicationError(ErrorCode::NotFound, "message not found");
    if (recalled.changed)
        outbox_.appendOutbox({0, "message.recalled", "message", message,
                              std::to_string(existing->conversationId), now, {}});
    transaction->commit();
    return recalled;
}

void ChatService::acknowledgeDelivery(UserId user,
                                      ConversationId conversation,
                                      std::uint64_t sequence,
                                      TimePoint now)
{
    const auto current = requireConversation(conversation);
    const auto member = requireMember(user, conversation);
    if (sequence >= current.nextSequence)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "delivery sequence is invalid");
    if (sequence <= member.lastDeliveredSequence)
        return;
    auto transaction = database_.beginTransaction();
    if (conversations_.updateDelivered(conversation, user, sequence))
        outbox_.appendOutbox({0, "message.delivered", "conversation",
                              conversation,
                              std::to_string(user) + ":" +
                                  std::to_string(sequence), now, {}});
    transaction->commit();
}

void ChatService::markRead(UserId user, ConversationId conversation,
                           std::uint64_t sequence, TimePoint now)
{
    const auto current = requireConversation(conversation);
    const auto member = requireMember(user, conversation);
    if (sequence >= current.nextSequence)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "read sequence is invalid");
    if (sequence <= member.lastReadSequence)
        return;
    auto transaction = database_.beginTransaction();
    if (conversations_.updateRead(conversation, user, sequence))
        outbox_.appendOutbox({0, "message.read", "conversation", conversation,
                              std::to_string(user) + ":" +
                                  std::to_string(sequence), now, {}});
    transaction->commit();
}

std::vector<ConversationSummary> ChatService::conversations(UserId user) const
{
    const telemetry::BusinessOperation observation(telemetry::Series::ChatConversations);
    if (!users_.findUser(user))
        throw ApplicationError(ErrorCode::NotFound, "user not found");
    return conversations_.listConversationSummaries(user);
}

std::vector<ConversationParticipant> ChatService::members(
    UserId user, ConversationId conversation) const
{
    requireMember(user, conversation);
    const auto memberships = conversations_.listMembers(conversation);
    std::vector<ConversationParticipant> participants;
    participants.reserve(memberships.size());
    for (const auto &membership : memberships)
    {
        const auto profile = users_.findUser(membership.userId);
        if (!profile)
            throw ApplicationError(ErrorCode::Unavailable,
                                   "conversation member profile is missing");
        participants.push_back({membership, *profile});
    }
    return participants;
}

std::vector<Message> ChatService::history(UserId user,
                                          ConversationId conversation,
                                          std::uint64_t afterSequence,
                                          std::size_t limit) const
{
    const telemetry::BusinessOperation observation(telemetry::Series::ChatHistory);
    requireMember(user, conversation);
    if (limit == 0 || limit > 500)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "history limit must be between 1 and 500");
    return messages_.messagesAfter(conversation, afterSequence, limit);
}

std::vector<Message> ChatService::historyBefore(
    UserId user, ConversationId conversation, std::uint64_t beforeSequence,
    std::size_t limit) const
{
    const telemetry::BusinessOperation observation(telemetry::Series::ChatHistoryBefore);
    requireMember(user, conversation);
    if (limit == 0 || limit > 500)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "history limit must be between 1 and 500");
    return messages_.messagesBefore(conversation, beforeSequence, limit);
}

std::optional<Message> ChatService::ownMessage(
    UserId user, ConversationId conversation,
    std::string_view clientMessageId) const
{
    // ACK 丢失后可以确认已提交结果；仍须校验身份和成员权限，但不能因后来禁言而
    // 把原先成功的写入误判为失败。查询只能使用登录者身份，不能指定任意 sender。
    requireMember(user, conversation);
    if (clientMessageId.empty() || clientMessageId.size() > 128)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "invalid client message id");
    return messages_.findOwnMessage(conversation, user, clientMessageId);
}

std::vector<Message> ChatService::search(UserId user,
                                         ConversationId conversation,
                                         std::string_view query,
                                         std::size_t limit) const
{
    requireMember(user, conversation);
    if (query.empty() || query.size() > 256 || limit == 0 || limit > 100)
        throw ApplicationError(ErrorCode::InvalidArgument,
                               "invalid search query or limit");
    return messages_.searchMessages(conversation, query, limit);
}

} // namespace webserver::phase11
