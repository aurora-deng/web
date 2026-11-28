// Keep the codec first: this translation unit must not supply transitive domain includes.
#include "backend/application/modules/shared/transport/BusinessHttpCodec/BusinessHttpCodec.h"

#include <iostream>
#include <stdexcept>
#include <string>

namespace {
void require(bool condition, const char *message)
{
    if (!condition) throw std::runtime_error(message);
}
}

int main()
{
    try
    {
        using namespace webserver::phase11;
        using transport::http_codec::memberJson;
        ConversationParticipant participant;
        participant.membership.userId = 7;
        participant.user.username = "member";
        participant.user.displayName = "Member";
        participant.user.passwordHash = "internal-field-must-not-be-serialized";
        require(memberJson(participant) ==
                    "{\"userId\":7,\"username\":\"member\",\"displayName\":\"Member\","
                    "\"aiAccount\":false,\"avatarUrl\":null,\"role\":\"member\","
                    "\"lastDeliveredSequence\":0,\"lastReadSequence\":0,\"joinedAt\":0,"
                    "\"mutedUntil\":null}",
                "default member contract changed");

        participant.membership.role = MemberRole::Administrator;
        participant.membership.lastDeliveredSequence = 12;
        participant.membership.lastReadSequence = 9;
        participant.membership.joinedAt = TimePoint{std::chrono::milliseconds{1234}};
        participant.membership.mutedUntil = TimePoint{std::chrono::milliseconds{5678}};
        participant.user.avatarFileId = 42;
        participant.user.aiAccount = true;
        participant.user.displayName = "A\"B\\C";
        require(memberJson(participant) ==
                    "{\"userId\":7,\"username\":\"member\",\"displayName\":\"A\\\"B\\\\C\","
                    "\"aiAccount\":true,\"avatarUrl\":\"/api/files/42\",\"role\":\"administrator\","
                    "\"lastDeliveredSequence\":12,\"lastReadSequence\":9,\"joinedAt\":1234,"
                    "\"mutedUntil\":5678}",
                "populated member contract or escaping changed");
        participant.membership.role = MemberRole::Owner;
        require(memberJson(participant).find("\"role\":\"owner\"") != std::string::npos,
                "owner role contract changed");
        std::cout << "PHASE11_BUSINESS_HTTP_CODEC_OK\n";
        return 0;
    }
    catch (const std::exception &error)
    {
        std::cerr << "business HTTP codec test failed: " << error.what() << '\n';
        return 1;
    }
}
