#pragma once
// Release identity; Windows code signing is managed separately.
#define NEBULA_CLIENT_VERSION "3.8.1"
#define NEBULA_CLIENT_VERSION_NUMERIC 3,8,1,0
#ifndef RC_INVOKED
namespace nebula::client {
inline constexpr char clientVersion[] = NEBULA_CLIENT_VERSION;
inline constexpr unsigned clientProtocolVersion = 1;
}
#endif
