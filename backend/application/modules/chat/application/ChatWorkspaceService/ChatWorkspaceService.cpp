#include "ChatWorkspaceService.h"
#include "backend/application/modules/shared/domain/ApplicationError/ApplicationError.h"
#include <algorithm>
#include <limits>
namespace webserver::chat {
    namespace {
        void queryText(std::string&query){
            const auto start=query.find_first_not_of(" \t\r\n");
            query=start==std::string::npos?"":query.substr(start,query.find_last_not_of(" \t\r\n")-start+1);
            if(query.empty()||query.size()>256)throw ApplicationError(ErrorCode::InvalidArgument,"query must contain 1..256 bytes");
        }
        void pageSize(std::size_t limit,std::size_t max){
            if(!limit||limit>max)throw ApplicationError(ErrorCode::InvalidArgument,"page limit outside allowed range");
        }
        void redactRecalled(Message& message){
            if(message.state==MessageState::Recalled){
                message.body.clear();
                message.attachments.clear();
            }
        }
    }
    void ChatWorkspaceService::active(UserId actor)const{
        auto user=users_.findUser(actor);
        if(!user||user->disabled)throw ApplicationError(ErrorCode::Unauthenticated,"active account required");
    }
    void ChatWorkspaceService::member(UserId actor,ConversationId id)const{
        active(actor);
        auto c=conversations_.findConversation(id);
        if(!c||c->state!=ConversationState::Active||!conversations_.findMember(id,actor))throw ApplicationError(ErrorCode::Forbidden,"active conversation membership required");
    }
    UserPage ChatWorkspaceService::users(UserId actor,UserDirectoryQuery input)const{
        return directory_.search(actor,std::move(input));
    }
    MessagePage ChatWorkspaceService::search(UserId actor,MessageSearchQuery input)const{
        auto&[conversation,query,before,limit]=input;
        active(actor);
        if(conversation)member(actor,conversation);
        queryText(query);
        pageSize(limit,100);
        // Repository filters membership/state in the same query; LIMIT is never applied before ACL.
        MessagePage page{
            workspace_.searchVisibleMessages(actor,conversation,query,before,limit+1),0
        };
        if(page.items.size()>limit){
            page.items.resize(limit);
            page.nextCursor=page.items.back().id;
        }
        return page;
    }
    ConversationPreference ChatWorkspaceService::preferences(UserId actor,ConversationId conversation)const{
        member(actor,conversation);
        return workspace_.preference(actor,conversation);
    }
    Message ChatWorkspaceService::requireThreadRoot(ConversationId conversation,MessageId root)const{
        auto message=messages_.findMessage(root);
        if(!message || message->conversationId!=conversation || message->threadRootId)
            throw ApplicationError(ErrorCode::NotFound,"thread root not found in this conversation");
        return std::move(*message);
    }
    MessageThread ChatWorkspaceService::thread(UserId actor,ConversationId conversation,MessageId root,std::uint64_t before,std::size_t limit)const{
        member(actor,conversation);
        pageSize(limit,50);
        MessageThread result{requireThreadRoot(conversation,root),workspace_.threadReplies(actor,conversation,root,before,limit+1),0,
            workspace_.followsThread(actor,conversation,root)};
        if(result.replies.size()>limit){
            result.replies.resize(limit);
            result.nextCursor=result.replies.back().sequence;
        }
        std::reverse(result.replies.begin(),result.replies.end());
        redactRecalled(result.root);
        for(auto& message:result.replies)redactRecalled(message);
        return result;
    }
    FollowedThreadPage ChatWorkspaceService::followedThreads(UserId actor,ConversationId conversation,MessageId before,
                                                            std::size_t limit,bool unreadOnly)const{
        if(conversation) member(actor,conversation);
        else active(actor);
        pageSize(limit,50);
        FollowedThreadPage result{workspace_.followedThreads(actor,conversation,before,limit+1,unreadOnly),0};
        if(result.items.size()>limit){
            result.items.resize(limit);
            result.nextCursor=result.items.back().root.id;
        }
        for(auto& item:result.items)redactRecalled(item.root);
        return result;
    }
    bool ChatWorkspaceService::readThread(UserId actor,ConversationId conversation,MessageId root,std::uint64_t through){
        if(!through || through>std::uint64_t(std::numeric_limits<std::int64_t>::max()))
            throw ApplicationError(ErrorCode::InvalidArgument,"thread read cursor outside allowed range");
        auto transaction=db_.beginTransaction();
        member(actor,conversation);
        requireThreadRoot(conversation,root);
        const auto read=workspace_.readThread(actor,conversation,root,through);
        transaction->commit();
        return read;
    }
    bool ChatWorkspaceService::setThreadFollow(UserId actor,ConversationId conversation,MessageId root,bool follow){
        auto transaction=db_.beginTransaction();
        member(actor,conversation);
        requireThreadRoot(conversation,root);
        workspace_.setThreadFollow(actor,conversation,root,follow);
        transaction->commit();
        return follow;
    }
    ConversationPreference ChatWorkspaceService::setPreferences(UserId actor,SetConversationPreference input,TimePoint now){
        const auto[conversation,muted]=input;
        auto transaction=db_.beginTransaction();
        member(actor,conversation);
        const auto result=workspace_.writePreference(actor,conversation,muted);
        if(result.changed){
            const auto payload="{\"type\":\"conversation.preferences\",\"conversationId\":\""+std::to_string(conversation)+"\",\"notificationsMuted\":"+(muted?"true":"false")+",\"version\":\""+std::to_string(result.value.version)+"\"}";
            outbox_.appendOutbox({
                0,"conversation.preferences","user",actor,payload,now,{
                }
            }
            );
        }
        transaction->commit();
        return result.value;
    }
    MessageContext ChatWorkspaceService::context(UserId actor,MessageContextQuery input)const{
        const auto[conversation,message,radius]=input;
        member(actor,conversation);
        pageSize(radius,50);
        const auto target=messages_.findMessage(message);
        if(!target||target->conversationId!=conversation)throw ApplicationError(ErrorCode::NotFound,"message not found in this conversation");
        MessageContext result{
            *target,messages_.messagesBefore(conversation,target->sequence,radius)
        };
        result.items.push_back(*target);
        const auto after=messages_.messagesAfter(conversation,target->sequence,radius);
        result.items.insert(result.items.end(),after.begin(),after.end());
        // Repository may retain audit data. Public use-case output never exposes a recalled body/media.
        redactRecalled(result.target);
        for(auto&message:result.items)redactRecalled(message);
        return result;
    }
}
