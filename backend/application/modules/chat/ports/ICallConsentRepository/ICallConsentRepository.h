#pragma once

#include "backend/application/modules/chat/domain/DirectCallMedia/DirectCallMedia.h"

namespace webserver::phase11 {

class ICallConsentRepository {
public:
    virtual ~ICallConsentRepository() = default;
    virtual DirectCallPolicy callPolicy(ConversationId conversation, UserId actor, UserId peer) const = 0;
    virtual bool setCallConsent(ConversationId conversation, UserId actor, DirectCallConsent consent) = 0;
};

}
