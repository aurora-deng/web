#pragma once

#include "backend/application/modules/shared/domain/ApplicationError/ApplicationError.h"
#include "backend/application/modules/chat/domain/ConversationParticipant/ConversationParticipant.h"
#include "backend/application/modules/chat/ports/IChatBusiness/IChatBusiness.h"
#include "backend/application/modules/shared/ports/IDatabase/IDatabase.h"
#include "backend/application/modules/accounts/ports/IUserRepository/IUserRepository.h"
#include "backend/application/modules/contacts/ports/ISocialRepository/ISocialRepository.h"
#include "backend/application/modules/contacts/ports/IFollowRepository/IFollowRepository.h"
#include "backend/application/modules/chat/ports/ICallConsentRepository/ICallConsentRepository.h"
#include "backend/application/modules/chat/ports/IConversationRepository/IConversationRepository.h"
#include "backend/application/modules/chat/ports/IMessageRepository/IMessageRepository.h"
#include "backend/application/modules/files/ports/IFileRepository/IFileRepository.h"
#include "backend/application/modules/messaging/ports/IOutboxRepository/IOutboxRepository.h"
#include "backend/application/modules/chat/domain/ConversationTypes/ConversationTypes.h"
#include "backend/application/modules/chat/domain/MessageTypes/MessageTypes.h"

namespace webserver::phase11
{

class ChatService final : public IChatBusiness
{
public:
    ChatService(IDatabase &database,
                IUserRepository &users,
                ISocialRepository &social,
                IConversationRepository &conversations,
                IMessageRepository &messages,
                IOutboxRepository &outbox,
                IFileRepository &files,
                const IFollowRepository *privacy = nullptr,
                ICallConsentRepository *callConsent = nullptr)
        : database_(database), users_(users), social_(social),
          conversations_(conversations), messages_(messages), outbox_(outbox),
          files_(files), privacy_(privacy), callConsent_(callConsent)
    {
    }

    Conversation createDirectConversation(UserId requester, UserId peer,
                                          TimePoint now) override;
    Conversation createGroupConversation(UserId owner, std::string title,
                                         std::vector<UserId> members,
                                         TimePoint now) override;
    void addGroupMember(UserId actor, ConversationId conversation,
                        UserId member, TimePoint now) override;
    Conversation updateGroupProfile(UserId actor, ConversationId conversation,
                                    std::string title,
                                    std::string announcement,
                                    TimePoint now) override;
    void setGroupMemberRole(UserId actor, ConversationId conversation,
                            UserId member, MemberRole role,
                            TimePoint now) override;
    void setGroupMemberMute(UserId actor, ConversationId conversation,
                            UserId member,
                            std::optional<TimePoint> mutedUntil,
                            TimePoint now) override;
    void removeGroupMember(UserId actor, ConversationId conversation,
                           UserId member, TimePoint now) override;
    void leaveGroup(UserId user, ConversationId conversation,
                    TimePoint now) override;
    void dissolveGroup(UserId actor, ConversationId conversation,
                       TimePoint now) override;
    AppendMessageResult sendText(UserId sender, ConversationId conversation,
                                 std::string clientMessageId,
                                 std::string body, TimePoint now,
                                 MessageModelTrace trace = {}) override;
    AppendMessageResult sendThreadReply(UserId sender, ConversationId conversation,
                                        MessageId root, std::string clientMessageId,
                                        std::string body, TimePoint now);
    AppendMessageResult sendFile(UserId sender, ConversationId conversation,
                                 std::string clientMessageId,
                                 std::string caption, FileId file,
                                 TimePoint now) override;
    RecallMessageResult recallMessage(UserId actor, MessageId message,
                                      TimePoint now) override;
    void acknowledgeDelivery(UserId user, ConversationId conversation,
                             std::uint64_t sequence, TimePoint now) override;
    void markRead(UserId user, ConversationId conversation,
                  std::uint64_t sequence, TimePoint now) override;
    std::vector<ConversationSummary> conversations(UserId user) const override;
    std::vector<ConversationParticipant> members(
        UserId user, ConversationId conversation) const override;
    std::vector<Message> history(UserId user, ConversationId conversation,
                                 std::uint64_t afterSequence,
                                 std::size_t limit) const override;
    std::vector<Message> historyBefore(UserId user, ConversationId conversation,
                                      std::uint64_t beforeSequence,
                                      std::size_t limit) const override;
    std::optional<Message> ownMessage(UserId user, ConversationId conversation,
                                      std::string_view clientMessageId) const override;
    Message visibleMessage(UserId user,ConversationId conversation,MessageId message)const;
    UserId directCallPeer(UserId actor, ConversationId conversation) const;
    DirectCallPolicy directCallPolicy(UserId actor, ConversationId conversation) const;
    DirectCallPolicy setDirectCallConsent(UserId actor, ConversationId conversation,
                                         DirectCallConsent consent);
    std::vector<Message> search(UserId user, ConversationId conversation,
                                std::string_view query,
                                std::size_t limit) const override;

private:
    ConversationMember requireMember(UserId user,
                                     ConversationId conversation,
                                     bool *aiAccount = nullptr) const;
    Conversation requireConversation(ConversationId conversation) const;
    Conversation requireActiveGroup(ConversationId conversation) const;
    void requireDirectMessaging(UserId sender, bool senderIsAi, const User &recipient) const;
    AppendMessageResult sendMessage(UserId sender,
                                    ConversationId conversation,
                                    std::string clientMessageId,
                                    std::string body,
                                    std::optional<FileId> file,
                                    TimePoint now,
                                    MessageModelTrace trace,
                                    std::optional<MessageId> threadRootId = std::nullopt);

    IDatabase &database_;
    IUserRepository &users_;
    ISocialRepository &social_;
    IConversationRepository &conversations_;
    IMessageRepository &messages_;
    IOutboxRepository &outbox_;
    IFileRepository &files_;
    const IFollowRepository *privacy_;
    ICallConsentRepository *callConsent_;
};

} // namespace webserver::phase11
