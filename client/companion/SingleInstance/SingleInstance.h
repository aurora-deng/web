#pragma once
#include <filesystem>
namespace nebula::client {
/** Activation only, scoped to the current Windows user and logon session. */
class SingleInstance final {
public:
    SingleInstance();
    /** Opt-in isolation; aliases of the same private directory share a lock. */
    explicit SingleInstance(const std::filesystem::path& profile);
    ~SingleInstance();
    SingleInstance(const SingleInstance&)=delete;
    bool existing() const { return existing_; }
    bool consumeActivation() const;
private:
    void* mutex_{};
    void* activation_{};
    bool existing_{};
};
}
