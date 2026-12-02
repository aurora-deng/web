#include "backend/application/modules/contacts/bootstrap/ContactsRuntime/ContactsRuntime.h"
#include "backend/application/modules/chat/bootstrap/RealtimeRuntime/RealtimeRuntime.h"
#include "backend/application/bootstrap/BootstrapSettings/BootstrapSettings.h"
#include "backend/application/bootstrap/StorageRuntime/StorageRuntime.h"
#include "backend/application/modules/chat/bootstrap/ChatRuntime/ChatRuntime.h"

#include "backend/ai/bootstrap/AiRuntime/AiRuntime.h"
#include "backend/application/storage/postgres/PostgresStore/PostgresStore.h"
#include "backend/application/modules/contacts/application/SocialService/SocialService.h"
#include "backend/application/modules/chat/application/ChatService/ChatService.h"
#include "backend/application/modules/chat/application/RealtimeRelay/RealtimeRelay.h"
#include "backend/application/modules/bootstrap/Function3Runtime/Function3Runtime.h"
#include "backend/application/modules/messaging/infrastructure/ChatOutboxWriter/ChatOutboxWriter.h"
#include "backend/application/modules/chat/transport/Phase11Realtime/Phase11Realtime.h"
#include "backend/application/modules/chat/transport/DirectCallSignals/DirectCallSignals.h"
#include "backend/server/Runtime/ServerRuntime.h"
#include <optional>
#include <stdexcept>
namespace webserver::bootstrap {
struct RealtimeRuntime::Impl {
    struct DeliveryLifetime {
        function3::Function3Runtime* runtime;
        ~DeliveryLifetime(){if(runtime)runtime->stopMessaging();}
    };
    phase11::transport::Phase11RealtimeOutboxSink sink;
    // Members are destroyed in reverse order, including on partial construction:
    // stop the outbox pump, then broker callbacks, then destroy the borrowed sink.
    DeliveryLifetime deliveryLifetime;
    std::optional<phase11::RealtimeRelay> relay;
    std::unique_ptr<phase11::transport::Phase11OutboxPump> pump;
    std::unique_ptr<phase11::transport::Phase11Realtime> commands;
    std::unique_ptr<phase11::transport::DirectCallSignals> calls;
    std::unique_ptr<phase11::transport::Phase11PresenceBridge> presence;
    bool notifyEnabled=!flag("WEB_PHASE11_OUTBOX_POLL_ONLY");
    std::function<void()> notifier(){return [this]{if(notifyEnabled)pump->notifyCommitted();};}
    Impl(StorageRuntime&s,ContactsRuntime&contacts,ChatRuntime&c,AiRuntime&a,ServerRuntime&net,function3::Function3Runtime*community)
    :sink(s.delivery(),s.delivery(),s.delivery(),net.wsManager(),net.sseManager()),deliveryLifetime{community}{
        const char* endpoint=std::getenv("WEB_FUNCTION3_MQ_ENDPOINT");
        const bool useRelay = flag("WEB_PHASE11_REALTIME_RELAY");
        const auto batchWindow = std::chrono::milliseconds{
            endpoint && *endpoint ? 0 : size("WEB_PHASE11_OUTBOX_COMMIT_BATCH_MS", 0, 0, 20)};
        if (useRelay && endpoint && *endpoint)
            throw std::invalid_argument("WEB_PHASE11_REALTIME_RELAY cannot share the RocketMQ chat outbox path");
        if(community&&endpoint&&*endpoint)s.store().setOutboxWriter(std::make_shared<function3::ChatOutboxWriter>(community->commitNotifier()));
        auto& destination=community?community->startMessaging(sink,s.delivery()):static_cast<phase11::IOutboxEventSink&>(sink);
        if (useRelay) {
            relay.emplace(s.delivery(), destination);
            pump = std::make_unique<phase11::transport::Phase11OutboxPump>([this](std::size_t limit, phase11::TimePoint now) {
                return relay->dispatchPending(limit, now);
            }, batchWindow);
        } else {
            pump = std::make_unique<phase11::transport::Phase11OutboxPump>(s.store(), destination, batchWindow);
        }
        commands=std::make_unique<phase11::transport::Phase11Realtime>(c.chat(),s.executor(),&a.chat(),notifier());
        commands->registerHandlers(net.wsDispatcher());
        calls=std::make_unique<phase11::transport::DirectCallSignals>(c.chat(),s.executor());
        calls->registerHandlers(net.wsDispatcher());
        presence=std::make_unique<phase11::transport::Phase11PresenceBridge>(contacts.service(),s.executor(),net.wsManager(),notifier());
    }
};
RealtimeRuntime::RealtimeRuntime(StorageRuntime&s,ContactsRuntime&contacts,ChatRuntime&c,AiRuntime&a,ServerRuntime&n,function3::Function3Runtime*f):impl_(std::make_unique<Impl>(s,contacts,c,a,n,f)){}
RealtimeRuntime::~RealtimeRuntime(){detachPresence();stop();}
std::function<void()> RealtimeRuntime::notifier(){return impl_->notifier();}
phase11::transport::Phase11OutboxPump& RealtimeRuntime::pump(){return *impl_->pump;}
void RealtimeRuntime::detachPresence()noexcept{impl_->presence.reset();}
void RealtimeRuntime::stop()noexcept{if(impl_->pump)impl_->pump->stop();}
}
