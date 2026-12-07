#pragma once
namespace nebula::client {
/** Activation only, scoped to the current Windows user and logon session. */
class SingleInstance final {
public:
    SingleInstance();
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
