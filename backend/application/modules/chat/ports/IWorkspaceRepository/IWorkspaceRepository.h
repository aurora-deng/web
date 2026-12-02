#pragma once
#include "backend/application/modules/contacts/ports/IUserDirectoryRepository/IUserDirectoryRepository.h"
#include "backend/application/modules/chat/domain/WorkspaceTypes/WorkspaceTypes.h"
namespace webserver::chat {
    /** 值对象只含公开资料/消息，业务端口不暴露 SQL 或网络连接。 */
    class IWorkspaceRepository:public contacts::IUserDirectoryRepository {
        public:
        virtual ~IWorkspaceRepository()=default;
        virtual std::vector<Message>searchVisibleMessages(UserId viewer,ConversationId conversation,std::string_view query,MessageId before,std::size_t limit)const=0;
        virtual ConversationPreference preference(UserId user,ConversationId conversation)const=0;
        virtual PreferenceWrite writePreference(UserId user,ConversationId conversation,bool muted)=0;
        virtual std::vector<Message> threadReplies(UserId user,ConversationId conversation,MessageId root,std::uint64_t before,std::size_t limit)const=0;
        virtual std::vector<FollowedThread> followedThreads(UserId user,ConversationId conversation,MessageId before,std::size_t limit,bool unreadOnly)const=0;
        virtual bool readThread(UserId user,ConversationId conversation,MessageId root,std::uint64_t through)=0;
        virtual bool followsThread(UserId user,ConversationId conversation,MessageId root)const=0;
        virtual void setThreadFollow(UserId user,ConversationId conversation,MessageId root,bool follow)=0;
    };
}
