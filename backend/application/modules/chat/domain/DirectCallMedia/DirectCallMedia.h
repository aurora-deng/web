#pragma once

#include "backend/application/modules/shared/domain/IdentityTypes/IdentityTypes.h"

#include <string_view>

namespace webserver::phase11 {

enum class DirectCallKind { Audio, Video };

struct DirectCallConsent {
    bool audio{};
    bool video{};

    [[nodiscard]] bool allows(DirectCallKind kind) const noexcept
    {
        return kind == DirectCallKind::Audio ? audio : video;
    }
};

struct DirectCallPolicy {
    UserId peer{};
    DirectCallConsent own;
    DirectCallConsent mutual;
};

// SDP is forwarded only for the media streams accepted by both call members.
inline bool acceptsDirectCallMedia(std::string_view sdp, DirectCallKind kind) noexcept
{
    unsigned audio = 0, video = 0;
    while (!sdp.empty())
    {
        const auto newline = sdp.find('\n');
        const auto line = sdp.substr(0, newline);
        if (line.starts_with("m="))
        {
            if (line.starts_with("m=audio ")) ++audio;
            else if (line.starts_with("m=video ")) ++video;
            else return false;
        }
        if (newline == std::string_view::npos) break;
        sdp.remove_prefix(newline + 1);
    }
    return audio == 1 && video == (kind == DirectCallKind::Audio ? 0u : 1u);
}

}
