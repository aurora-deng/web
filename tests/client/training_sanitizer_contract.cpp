#include "backend/application/storage/InMemoryStore/InMemoryStore.h"
#include "backend/ai/training/data/TrainingDataService/TrainingDataService.h"
#include <iostream>
#include <stdexcept>
using namespace webserver::phase11;
int main(){try{
    InMemoryStore store;TrainingDataService training(store,store,store,store,store);
    const auto now=std::chrono::system_clock::now();User person;person.username="synthetic_owner";person.displayName="Synthetic";person.createdAt=now;
    const auto owner=store.create(person);person.username="synthetic_model";person.aiAccount=true;const auto model=store.create(person);
    Conversation conversation;conversation.kind=ConversationKind::Direct;conversation.state=ConversationState::Active;
    ConversationMember a,b;a.userId=owner.id;b.userId=model.id;
    const auto room=store.createConversation(conversation,{a,b});
    Message message;message.senderId=model.id;message.conversationId=room.id;message.clientMessageId="sanitizer-source";message.body="Synthetic response";
    const auto source=store.appendMessage(message);
    const auto candidate=training.submitTrainingCandidate({owner.id,source.message.id,"联系 learner@example.test", "电话 19900000000", "synthetic-consent",true},now);
    const auto stored=store.findTrainingCandidate(candidate.id);
    if(!stored||stored->sanitizedPrompt.find("learner@example.test")!=std::string::npos||stored->sanitizedResponse.find("19900000000")!=std::string::npos)
        throw std::runtime_error("server must repeat redaction before repository writes");
    std::cout<<"PASS server training sanitizer and persisted synthetic candidate\n";return 0;
}catch(const std::exception&){std::cerr<<"FAIL training sanitizer contract\n";return 1;}}
