#pragma once
// Development version only; this does not declare a signed release.
#define NEBULA_CLIENT_VERSION "0.1.0-dev"
#define NEBULA_CLIENT_VERSION_NUMERIC 0,1,0,0
#ifndef RC_INVOKED
namespace nebula::client {
inline constexpr char clientVersion[] = NEBULA_CLIENT_VERSION;
inline constexpr unsigned clientProtocolVersion = 1;
}
#endif
