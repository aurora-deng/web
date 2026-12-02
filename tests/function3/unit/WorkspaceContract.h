#pragma once
#include "backend/application/modules/chat/application/ChatWorkspaceService/ChatWorkspaceService.h"
#include "backend/application/modules/chat/application/ChatService/ChatService.h"
#include "backend/application/modules/shared/domain/ApplicationError/ApplicationError.h"
#include "backend/application/observability/metrics/BusinessMetrics.h"
#include <stdexcept>

namespace webserver::chat::test {
inline void require(bool result, const char* message) {
    if (!result) throw std::runtime_error(std::string("workspace contract: ") + message);
}
template<class F> void rejects(F action, ErrorCode expected) {
    try { action(); } catch (const ApplicationError& e) { require(e.code()==expected,"wrong rejection"); return; }
    throw std::runtime_error("workspace contract: access unexpectedly allowed");
}
/** Same use cases run against both drivers; transaction and membership rules cannot drift. */
template<class Store> void runWorkspaceContract(Store& store) {
    const auto now = std::chrono::system_clock::now();
    const auto a = store.create({0,"workspace-a","共同 Alice",{},"hash",false,false,now});
    const auto b = store.create({0,"workspace-b","共同 Bob",{},"hash",false,false,now});
    const auto c = store.create({0,"workspace-c","共同 Carol",{},"hash",false,false,now});
    const auto percent = store.create({0,"workspace-pct","共同%literal",{},"hash",false,false,now});
    ChatWorkspaceService app(store,store,store,store,store,store);
    auto page = app.users(a.id,"共同",0,1);
    const auto typedPage=app.users(a.id,UserDirectoryQuery{"共同",0,1});
    require(typedPage.items.size()==page.items.size()&&typedPage.nextCursor==page.nextCursor,"typed directory query differs from compatibility call");
    require(page.items.size()==1 && page.nextCursor==b.id,"user cursor first page");
    require(app.users(a.id,"共同",page.nextCursor,10).items.size()==2,"user next page/self exclusion");
    require(app.users(a.id,"共同%",0,10).items.front().id==percent.id,"literal percent prefix");
    store.blockUser(a.id,c.id,now);
    require(app.users(a.id,"workspace-c",0,10).items.empty(),"blocked user exposed");
    const auto group=store.createConversation({0,ConversationKind::Group,"Workspace",a.id,1,now},
        {{0,a.id,MemberRole::Owner,0,0,now},{0,b.id,MemberRole::Member,0,0,now}});
    const auto secret=store.createConversation({0,ConversationKind::Group,"Secret",c.id,1,now},
        {{0,c.id,MemberRole::Owner,0,0,now}});
    const auto first=store.appendMessage({0,group.id,0,a.id,"w-1","hello 100% literal",{},now}).message;
    const auto second=store.appendMessage({0,group.id,0,b.id,"w-2","hello 100_ literal",{},now}).message;
    store.appendMessage({0,secret.id,0,c.id,"w-secret","hello private",{},now});
    auto search=app.search(b.id,0,"hello",0,1);
    require(search.items.size()==1 && search.items.front().id==second.id && search.nextCursor==second.id,"global stable cursor");
    require(app.search(b.id,0,"hello",search.nextCursor,10).items.front().id==first.id,"next search page");
    require(app.search(b.id,0,"100%",0,10).items.size()==1,"SQL wildcard interpreted as syntax");
    rejects([&]{app.context(c.id,group.id,first.id,10);},ErrorCode::Forbidden);
    rejects([&]{app.context(b.id,group.id,store.messagesAfter(secret.id,0,10).front().id,10);},ErrorCode::NotFound);
    require(app.context(b.id,group.id,first.id,1).items.size()==2,"bounded context");
    require(app.context(b.id,MessageContextQuery{group.id,first.id,1}).items.size()==2,"typed bounded context");
    store.recallMessage(first.id,a.id,now);
    require(app.search(b.id,0,"100%",0,10).items.empty(),"recalled body searchable");
    require(app.context(b.id,group.id,first.id,1).target.body.empty(),"recalled context leaked body");
    auto pref=app.setPreferences(b.id,group.id,true,now);
    require(pref.muted && pref.version==1,"first mute revision");
    require(app.setPreferences(b.id,group.id,true,now).version==1,"same value not idempotent");
    require(!app.preferences(a.id,group.id).muted,"other member preference changed");
    const auto outbox=store.pendingOutbox(10000).size();
    {
        auto tx=store.beginTransaction();
        store.writePreference(b.id,group.id,false);
        store.appendOutbox({0,"conversation.preferences","user",b.id,"rollback",now,{}});
        // No commit: both state and its event must roll back together.
    }
    require(app.preferences(b.id,group.id).muted && store.pendingOutbox(10000).size()==outbox,"preference/outbox rollback split");
    require(app.setPreferences(b.id,group.id,false,now).version==2,"unmute revision");

    ChatService chat(store,store,store,store,store,store,store);
    const auto reply1=chat.sendThreadReply(a.id,group.id,first.id,"thread-1","thread a",now);
    const auto reply2=chat.sendThreadReply(b.id,group.id,first.id,"thread-2","thread b",now);
    const auto replay=chat.sendThreadReply(a.id,group.id,first.id,"thread-1","thread a",now);
    require(reply1.inserted && !replay.inserted && replay.message.id==reply1.message.id,"thread reply not idempotent");
    rejects([&]{chat.sendThreadReply(a.id,group.id,second.id,"thread-1","thread a",now);},ErrorCode::Conflict);
    rejects([&]{chat.sendThreadReply(a.id,group.id,reply1.message.id,"thread-nested","nested",now);},ErrorCode::NotFound);
    rejects([&]{chat.sendThreadReply(a.id,group.id,store.messagesAfter(secret.id,0,10).front().id,"thread-foreign","foreign",now);},ErrorCode::NotFound);
    const auto thread=app.thread(b.id,group.id,first.id,0,1);
    require(thread.root.body.empty() && thread.replies.size()==1 && thread.replies.front().threadRootId==first.id,"thread root or recall scope failed");
    require(thread.replies.front().id==reply2.message.id && thread.nextCursor==reply2.message.sequence,"thread cursor");
    require(app.thread(b.id,group.id,first.id,thread.nextCursor,1).replies.front().id==reply1.message.id,"thread older page");
    require(app.setThreadFollow(b.id,group.id,first.id,true),"follow thread failed");
    require(app.setThreadFollow(b.id,group.id,first.id,true) && app.followedThreads(b.id,group.id,0,30).items.size()==1,"repeated follow duplicated row");
    require(app.thread(b.id,group.id,first.id,0,20).following && !app.thread(a.id,group.id,first.id,0,20).following,"follow not isolated by member");
    const auto another=store.createConversation({0,ConversationKind::Group,"Another",a.id,1,now},
        {{0,a.id,MemberRole::Owner,0,0,now},{0,b.id,MemberRole::Member,0,0,now}});
    const auto anotherRoot=store.appendMessage({0,another.id,0,a.id,"another-root","second room root",{},now}).message;
    app.setThreadFollow(b.id,another.id,anotherRoot.id,true);
    require(app.followedThreads(b.id,0,0,10,true).items.empty(),"historical replies became unread on follow");
    const auto unread1=chat.sendThreadReply(a.id,group.id,first.id,"thread-3","new first reply",now).message;
    chat.sendThreadReply(a.id,another.id,anotherRoot.id,"another-reply","new second reply",now);
    app.setThreadFollow(b.id,group.id,first.id,true);
    const auto inbox=app.followedThreads(b.id,0,0,1,true);
    require(inbox.items.size()==1 && inbox.items.front().root.id==anotherRoot.id && inbox.nextCursor==anotherRoot.id,"cross-room unread page");
    require(app.followedThreads(b.id,0,inbox.nextCursor,5,true).items.front().root.id==first.id,"cross-room unread next page");
    require(!app.readThread(b.id,group.id,first.id,unread1.sequence+100),"nonexistent reply advanced cursor");
    require(app.readThread(b.id,group.id,first.id,unread1.sequence),"read cursor did not advance");
    require(app.readThread(b.id,group.id,first.id,reply2.message.sequence),"prior reply read retry failed");
    require(app.followedThreads(b.id,0,0,10,true).items.size()==1,"read retry rewound cursor or cleared both threads");
    require(app.followedThreads(a.id,0,0,10,true).items.empty(),"thread inbox leaked a follow");
    rejects([&]{app.readThread(c.id,group.id,first.id,unread1.sequence);},ErrorCode::Forbidden);
    store.removeMember(another.id,b.id);
    require(app.followedThreads(b.id,0,0,10).items.size()==1,"membership removal leaked through global inbox");
    rejects([&]{app.thread(c.id,group.id,first.id,0,20);},ErrorCode::Forbidden);
    rejects([&]{app.setThreadFollow(c.id,group.id,first.id,true);},ErrorCode::Forbidden);
    require(!app.setThreadFollow(b.id,group.id,first.id,false) && app.followedThreads(b.id,group.id,0,30).items.empty(),"unfollow should remove row");
    store.removeMember(group.id,b.id);
    require(app.search(b.id,0,"hello",0,10).items.empty(),"departed membership still searchable");
    rejects([&]{app.preferences(b.id,group.id);},ErrorCode::Forbidden);
    rejects([&]{app.followedThreads(b.id,group.id,0,30);},ErrorCode::Forbidden);
    // A page of twenty attachments must not execute twenty extra queries.
    for(int i=0;i<20;++i){
        const auto message=store.appendMessage({0,group.id,0,a.id,"batch-"+std::to_string(i),"attachment batch",{},now}).message;
        const auto file=store.createFile({0,a.id,"batch.txt","text/plain",1,1,"",FileState::Pending,now,{}});
        require(store.completeFile(file.id,a.id,std::string(64,'a'),now),"complete fixture failed");
        require(store.attachFile(message.id,file.id),"attach fixture failed");
    }
    const auto beforeQueries=business_metrics::counters[business_metrics::Database].count.load();
    const auto batch=store.messagesBefore(group.id,0,20);
    const auto queryCount=business_metrics::counters[business_metrics::Database].count.load()-beforeQueries;
    require(batch.size()==20,"batch history size");
    for(const auto&message:batch)require(message.attachments.size()==1,"attachment batch mapping");
    if constexpr(requires{store.poolSnapshot();})require(queryCount==2,"history N+1 regression (expected two driver queries)");
}
}
