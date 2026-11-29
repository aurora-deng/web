#include "backend/application/modules/chat/application/ChatService/ChatService.h"
#include "backend/application/storage/InMemoryStore/InMemoryStore.h"
#include "tests/phase11/unit/RepositoryContract.h"

#include <iostream>
#include <map>
#include <stdexcept>

using namespace webserver::phase11;

void require(bool condition, const char *message)
{
    if (!condition) throw std::runtime_error(message);
}

template<class Operation> void error(ErrorCode code, Operation operation)
{
    try { operation(); }
    catch (const ApplicationError &failure)
    {
        require(failure.code() == code, "unexpected application error");
        return;
    }
    throw std::runtime_error("operation did not reject");
}

class CountingUsers final : public IUserRepository
{
public:
    explicit CountingUsers(InMemoryStore &store) : store_(store) {}
    User create(User user) override { return store_.create(std::move(user)); }
    std::optional<User> findUser(UserId id) const override
    {
        ++reads[id];
        auto user = store_.findUser(id);
        if (user && disabled == id)
            user->disabled = true;
        return user;
    }
    std::optional<User> findUserByName(std::string_view name) const override
    { return store_.findUserByName(name); }
    bool updateProfile(UserId id, std::string name, std::string bio) override
    { return store_.updateProfile(id, std::move(name), std::move(bio)); }
    bool updateAvatar(UserId id, std::optional<FileId> file) override
    { return store_.updateAvatar(id, file); }
    mutable std::map<UserId, unsigned> reads;
    std::optional<UserId> disabled;
private:
    InMemoryStore &store_;
};

void directSendLookupContract(TimePoint now)
{
    InMemoryStore store;
    CountingUsers users(store);
    ChatService chat(store, users, store, store, store, store, store);
    const auto sender = users.create({0, "lookup-sender", "Sender", {}, "hash", false, false, now});
    const auto peer = users.create({0, "lookup-peer", "Peer", {}, "hash", false, false, now});
    const auto bot = users.create({0, "lookup-bot", "Bot", {}, "hash", false, true, now});
    {
        auto transaction = store.beginTransaction();
        const auto request = store.createFriendRequest({0, sender.id, peer.id, FriendRequestState::Pending, now, {}});
        require(store.decideFriendRequest(request.id, peer.id, FriendRequestState::Accepted, now), "friendship setup failed");
        transaction->commit();
    }
    const auto conversation = chat.createDirectConversation(sender.id, peer.id, now);
    users.reads.clear();
    const auto sent = chat.sendText(sender.id, conversation.id, "lookup-once", "body", now);
    require(sent.inserted, "direct message not inserted");
    require(users.reads[sender.id] == 1 && users.reads[peer.id] == 1,
            "direct send repeated the active sender lookup");
    users.reads.clear();
    require(!chat.sendText(sender.id, conversation.id, "lookup-once", "body", now).inserted,
            "direct retry duplicated message");
    require(users.reads[sender.id] == 1, "retry repeated sender lookup");
    error(ErrorCode::Conflict, [&] { chat.sendText(sender.id, conversation.id, "lookup-once", "changed", now); });
    store.blockUser(peer.id, sender.id, now);
    error(ErrorCode::Forbidden, [&] { chat.sendText(sender.id, conversation.id, "blocked", "body", now); });
    store.unblockUser(peer.id, sender.id);
    store.removeFriendship(sender.id, peer.id);
    error(ErrorCode::Forbidden, [&] { chat.sendText(sender.id, conversation.id, "not-friends", "body", now); });

    // AI 账号仍可私聊，但必须保留拉黑与每次发送的禁用状态检查。
    const auto aiConversation = chat.createDirectConversation(bot.id, sender.id, now);
    users.reads.clear();
    require(chat.sendText(bot.id, aiConversation.id, "bot-send", "body", now).inserted, "AI sender was rejected");
    require(users.reads[bot.id] == 1, "AI sender repeated lookup");
    require(chat.sendText(sender.id, aiConversation.id, "bot-peer", "body", now).inserted, "AI peer was rejected");
    users.disabled = sender.id;
    error(ErrorCode::Forbidden, [&] { chat.sendText(sender.id, aiConversation.id, "disabled", "body", now); });
    users.disabled.reset();
    store.blockUser(sender.id, bot.id, now);
    error(ErrorCode::Forbidden, [&] { chat.sendText(bot.id, aiConversation.id, "blocked-bot", "body", now); });
}

int main()
{
    const auto now = TimePoint{std::chrono::seconds{1000}};
    directSendLookupContract(now);
    InMemoryStore contract;
    test::runRepositoryContract({contract, contract, contract, contract,
                                contract, contract, contract}, now);
    InMemoryStore store;
    ChatService chat(store, store, store, store, store, store, store);
    const auto owner = store.create({0, "page-owner", "Owner", {}, "hash", false, false, now});
    const auto admin = store.create({0, "page-admin", "Admin", {}, "hash", false, false, now});
    const auto member = store.create({0, "page-member", "Member", {}, "hash", false, false, now});
    const auto outsider = store.create({0, "page-outsider", "Outsider", {}, "hash", false, false, now});
    const auto group = chat.createGroupConversation(owner.id, "Pages", {admin.id, member.id}, now);
    chat.setGroupMemberRole(owner.id, group.id, admin.id, MemberRole::Administrator, now);
    for (int index = 1; index <= 231; ++index)
        chat.sendText(member.id, group.id, "msg-" + std::to_string(index), "body", now);
    const auto latest = chat.historyBefore(admin.id, group.id, 0, 100);
    require(latest.front().sequence == 132 && latest.back().sequence == 231, "wrong latest page");
    const auto before = chat.historyBefore(admin.id, group.id, 132, 100);
    require(before.front().sequence == 32 && before.back().sequence == 131, "wrong previous page");
    error(ErrorCode::Forbidden, [&] { chat.historyBefore(outsider.id, group.id, 0, 100); });
    error(ErrorCode::InvalidArgument, [&] { chat.historyBefore(admin.id, group.id, 0, 501); });
    error(ErrorCode::InvalidArgument, [&] { chat.ownMessage(member.id, group.id, ""); });
    error(ErrorCode::Forbidden, [&] { chat.ownMessage(outsider.id, group.id, "msg-231"); });
    require(!chat.ownMessage(admin.id, group.id, "msg-231"), "lookup disclosed another sender's key");

    // 模拟提交完成、ACK 丢失、发送者随后被禁言。查询仍能确认原结果；不需要再次写入。
    chat.setGroupMemberMute(admin.id, group.id, member.id, now + std::chrono::minutes(10), now);
    const auto persisted = chat.ownMessage(member.id, group.id, "msg-231");
    require(persisted && persisted->sequence == 231, "lost ACK could not be reconciled");
    chat.setGroupMemberMute(admin.id, group.id, member.id, std::nullopt, now);
    require(!chat.sendText(member.id, group.id, "msg-231", "body", now).inserted,
            "retry duplicated committed message");
    error(ErrorCode::Conflict, [&] { chat.sendText(member.id, group.id, "msg-231", "changed", now); });

    const auto recalled = chat.recallMessage(admin.id, persisted->id, now + std::chrono::seconds(20));
    require(recalled.changed, "admin could not recall member message");
    require(chat.ownMessage(member.id, group.id, "msg-231")->state == MessageState::Recalled,
            "lookup restored recalled content state");
    require(chat.history(admin.id, group.id, 230, 100).front().state == MessageState::Recalled,
            "offline history lost recall state");
    const auto ownerMessage = chat.sendText(owner.id, group.id, "owner-message", "owner body", now);
    error(ErrorCode::Forbidden, [&] { chat.recallMessage(admin.id, ownerMessage.message.id, now); });
    const auto adminMessage = chat.sendText(admin.id, group.id, "admin-message", "admin body", now);
    error(ErrorCode::Forbidden, [&] { chat.recallMessage(member.id, adminMessage.message.id, now); });
    error(ErrorCode::Conflict, [&] { chat.recallMessage(owner.id, adminMessage.message.id,
                                                     now + std::chrono::minutes(3)+std::chrono::milliseconds(1)); });
    require(chat.recallMessage(owner.id, adminMessage.message.id, now+std::chrono::minutes(3)).changed,
            "owner could not recall admin message");
    require(!chat.recallMessage(owner.id, adminMessage.message.id, now+std::chrono::minutes(10)).changed,
            "a confirmed recall retry must remain idempotent after expiry");
    const auto thirdMinute=chat.sendText(member.id,group.id,"third-minute","within three minutes",now);
    require(chat.recallMessage(member.id,thirdMinute.message.id,now+std::chrono::seconds(150)).changed,
            "own message in the third minute could not be recalled");
    const auto beyond=chat.sendText(member.id,group.id,"expired-recall","expired",now);
    error(ErrorCode::Conflict,[&]{chat.recallMessage(member.id,beyond.message.id,now+std::chrono::milliseconds(180001));});
    error(ErrorCode::Forbidden,[&]{chat.recallMessage(outsider.id,beyond.message.id,now);});
    chat.markRead(admin.id, group.id, 233, now);
    chat.markRead(admin.id, group.id, 100, now);
    require(store.findMember(group.id, admin.id)->lastReadSequence == 233, "late read regressed cursor");
    std::cout << "chat reliability: repository, pagination, reconciliation, recall and read passed\n";
}
