#pragma once
#include "client/storage/StorageDefaults/StorageDefaults.h"
#include <map>
#include <string>
namespace nebula::client {
struct StorageLocation {std::filesystem::path path;bool available{};};
struct StorageSnapshot {
    std::filesystem::path root;
    std::map<std::string,StorageLocation> locations;
    bool readOnly{},legacy{};
    std::string reason;
};
/** Metadata only: opening a pointer never creates a data DB or moves data. */
class StoragePointer final {
public:
    explicit StoragePointer(std::filesystem::path control):control_(std::move(control)){}
    StorageSnapshot read()const;
    StorageSnapshot registerLegacy(const std::filesystem::path& root);
    static StorageSnapshot defaults(const std::filesystem::path& root);
    void switchVerified(const StorageSnapshot& snapshot);
private:std::filesystem::path control_;
};
}
