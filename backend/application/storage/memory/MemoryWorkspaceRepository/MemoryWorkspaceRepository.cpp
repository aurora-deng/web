#include "backend/application/storage/memory/MemoryWorkspaceRepository/MemoryWorkspaceRepository.h"
#include "backend/application/storage/memory/MemoryContactsRepository/MemoryContactsRepository.h"
#include "backend/application/storage/memory/MemoryMessageWriteRepository/MemoryMessageWriteRepository.h"
#include <algorithm>
#include <cctype>
#include <stdexcept>
#include <utility>
namespace webserver::phase11 {
using storage_detail::orderedUsers;
using storage_detail::UserPair;
using storage_detail::MemberKey;
using storage_detail::IdempotencyKey;
namespace { std::string lowerText(std::string_view text){std::string value(text);for(char&c:value)c=static_cast<char>(std::tolower(static_cast<unsigned char>(c)));return value;} }
std::vector<webserver::chat::UserCard> MemoryWorkspaceRepository::searchUsers(const storage_detail::MemoryState &memory, UserId viewer, std::string_view query, UserId after, std::size_t limit)
{std::vector<webserver::chat::UserCard>result;const auto prefix=lowerText(std::string(query));
 for(const auto&[id,user]:memory.users){if(user.disabled||id==viewer||id<=after||MemoryContactsRepository::blockedEitherDirection(memory, viewer,id))continue;
 if(!lowerText(user.username).starts_with(prefix)&&!lowerText(user.displayName).starts_with(prefix))continue;
 bool pending=false;for(const auto&[_,request]:memory.friendRequests)if(request.state==FriendRequestState::Pending&&((request.senderId==viewer&&request.receiverId==id)||(request.senderId==id&&request.receiverId==viewer)))pending=true;
 // Search is a minimal directory, not permission to expose profile media.
 result.push_back({id,user.username,user.displayName,std::nullopt,user.aiAccount,MemoryContactsRepository::areFriends(memory, viewer,id),pending});}
 std::sort(result.begin(),result.end(),[](const auto&a,const auto&b){return a.id<b.id;});if(result.size()>limit)result.resize(limit);return result;
}

std::vector<Message> MemoryWorkspaceRepository::searchVisibleMessages(const storage_detail::MemoryState &memory, UserId viewer, ConversationId conversation, std::string_view query, MessageId before, std::size_t limit)
{std::vector<Message>result;const auto needle=lowerText(std::string(query));
 for(const auto&[id,message]:memory.messages){if((before&&id>=before)||(conversation&&message.conversationId!=conversation)||message.state!=MessageState::Active||!memory.members.contains({message.conversationId,viewer}))continue;
 if(memory.conversations.at(message.conversationId).state!=ConversationState::Active||lowerText(message.body).find(needle)==std::string::npos)continue;result.push_back(MemoryMessageWriteRepository::hydrateMessageLocked(memory, message));}
 std::sort(result.begin(),result.end(),[](const auto&a,const auto&b){return a.id>b.id;});if(result.size()>limit)result.resize(limit);return result;
}

webserver::chat::ConversationPreference MemoryWorkspaceRepository::preference(const storage_detail::MemoryState &memory, UserId user, ConversationId conversation)
{if(auto i=memory.conversationPreferences.find({conversation,user});i!=memory.conversationPreferences.end())return i->second;
 bool muted=false;auto c=memory.conversations.find(conversation);if(c!=memory.conversations.end()&&c->second.kind==ConversationKind::Direct)for(const auto&[key,member]:memory.members)if(key.first==conversation&&key.second!=user)muted=MemoryContactsRepository::contactSettings(memory, user,member.userId).notificationsMuted;
 return{conversation,user,muted,0};
}

webserver::chat::PreferenceWrite MemoryWorkspaceRepository::writePreference(storage_detail::MemoryState &memory, UserId user, ConversationId conversation, bool muted)
{if(!memory.members.contains({conversation,user}))throw std::runtime_error("preference requires membership");
 auto it=memory.conversationPreferences.find({conversation,user});if(it!=memory.conversationPreferences.end()&&it->second.muted==muted)return{it->second,false};
 auto&value=memory.conversationPreferences[{conversation,user}];value={conversation,user,muted,value.version+1};return{value,true};
}

std::vector<Message> MemoryWorkspaceRepository::threadReplies(const storage_detail::MemoryState& memory, UserId user,
    ConversationId conversation, MessageId root, std::uint64_t before, std::size_t limit)
{
    std::vector<Message> result;
    const auto ids=memory.messageIds.find(conversation);
    if (!memory.members.contains({conversation,user}) || ids==memory.messageIds.end()) return result;
    for (auto id=ids->second.rbegin();id!=ids->second.rend() && result.size()<limit;++id)
    {
        const auto& message=memory.messages.at(*id);
        if (message.threadRootId==root && (!before || message.sequence<before))
            result.push_back(MemoryMessageWriteRepository::hydrateMessageLocked(memory,message));
    }
    return result;
}

namespace {
template<class Predicate>
bool anyThreadReply(const storage_detail::MemoryState& memory, ConversationId conversation, MessageId root,
                    std::uint64_t after, Predicate predicate)
{
    const auto ids=memory.messageIds.find(conversation);
    if(ids==memory.messageIds.end()) return false;
    for(auto id=ids->second.rbegin();id!=ids->second.rend();++id){
        const auto& message=memory.messages.at(*id);
        if(message.sequence<=after) break;
        if(message.threadRootId==root && predicate(message)) return true;
    }
    return false;
}
}

std::vector<chat::FollowedThread> MemoryWorkspaceRepository::followedThreads(const storage_detail::MemoryState& memory,
    UserId user, ConversationId conversation, MessageId before, std::size_t limit, bool unreadOnly)
{
    std::vector<chat::FollowedThread> result;
    for(const auto& [key,roots]:memory.threadFollows){
        const auto [room,member]=key;
        if(member!=user || (conversation && conversation!=room) || !memory.members.contains(key) ||
            memory.conversations.at(room).state!=ConversationState::Active) continue;
        auto next=before?roots.lower_bound(before):roots.end();
        std::size_t accepted=0;
        while(next!=roots.begin() && accepted<limit){
            const auto [root,readThrough]=*--next;
            const auto unread=anyThreadReply(memory,room,root,readThrough,[&](const Message& message){
                return message.senderId!=user && message.state==MessageState::Active;
            });
            if(unreadOnly && !unread) continue;
            result.push_back({memory.messages.at(root),unread});
            ++accepted;
        }
    }
    std::sort(result.begin(),result.end(),[](const auto& a,const auto& b){return a.root.id>b.root.id;});
    if(result.size()>limit) result.resize(limit);
    for(auto& row:result) row.root=MemoryMessageWriteRepository::hydrateMessageLocked(memory,row.root);
    return result;
}

bool MemoryWorkspaceRepository::followsThread(const storage_detail::MemoryState& memory, UserId user, ConversationId conversation, MessageId root)
{
    const auto followed=memory.threadFollows.find({conversation,user});
    return followed!=memory.threadFollows.end() && followed->second.contains(root);
}

void MemoryWorkspaceRepository::setThreadFollow(storage_detail::MemoryState& memory, UserId user, ConversationId conversation, MessageId root, bool follow)
{
    const MemberKey key{conversation,user};
    if(follow){
        std::uint64_t newest=0;
        anyThreadReply(memory,conversation,root,0,[&](const Message& message){newest=message.sequence;return true;});
        memory.threadFollows[key].try_emplace(root,newest);
    }else if(auto found=memory.threadFollows.find(key);found!=memory.threadFollows.end()){
        found->second.erase(root);
        if(found->second.empty()) memory.threadFollows.erase(found);
    }
}

bool MemoryWorkspaceRepository::readThread(storage_detail::MemoryState& memory, UserId user, ConversationId conversation,
                                           MessageId root,std::uint64_t through)
{
    const auto followed=memory.threadFollows.find({conversation,user});
    if(!through || followed==memory.threadFollows.end()) return false;
    const auto cursor=followed->second.find(root);
    if(cursor==followed->second.end() || !anyThreadReply(memory,conversation,root,through-1,
        [&](const Message& message){return message.sequence==through;})) return false;
    cursor->second=std::max(cursor->second,through);
    return true;
}

}
