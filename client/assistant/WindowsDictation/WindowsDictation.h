#pragma once
#include <functional>
#include <span>
#include <string>
namespace nebula::client {
struct DictationCapability {bool available{};std::string engine,reason;};
/** Uses only an already installed Microsoft Chinese SAPI desktop engine.
 * Audio stays in memory; no cloud fallback, files, downloads or language installs.
 */
DictationCapability windowsDictationCapability();
std::string transcribeWindowsWave(std::span<const char> wave,const std::function<bool()>&cancelled);
}
