#include "backend/application/modules/accounts/infrastructure/InMemoryLoginRateLimiter/InMemoryLoginRateLimiter.h"

#include <stdexcept>

namespace webserver::phase11
{

InMemoryLoginRateLimiter::InMemoryLoginRateLimiter(LoginRateLimitPolicy policy)
    : policy_(policy)
{
    if (policy_.accountFailures == 0 || policy_.originFailures == 0 ||
        policy_.window <= std::chrono::seconds::zero() ||
        policy_.blockDuration <= std::chrono::seconds::zero() ||
        policy_.maxAccountBuckets == 0 || policy_.maxOriginBuckets == 0 ||
        policy_.maxAccountBuckets > 65536 || policy_.maxOriginBuckets > 65536 ||
        policy_.accountFailures > 1000000 / policy_.maxAccountBuckets ||
        policy_.originFailures > 1000000 / policy_.maxOriginBuckets)
        throw std::invalid_argument("invalid login rate-limit policy");
}

bool InMemoryLoginRateLimiter::validKeys(std::string_view username,
                                         std::string_view origin)
{
    return !username.empty() && username.size() <= 256 && origin.size() <= 256;
}

void InMemoryLoginRateLimiter::sweep(TimePoint now)
{
    // At most one bounded scan per second, including when new keys are rejected.
    if (lastSweep_ && now - *lastSweep_ < std::chrono::seconds(1))
        return;
    lastSweep_ = now;
    for (auto *buckets : {&accounts_, &origins_})
    {
        for (auto it = buckets->begin(); it != buckets->end();)
        {
            prune(it->second, now);
            if (!it->second.blockedUntil && it->second.failures.empty() &&
                now - it->second.lastSeen >= policy_.window)
                it = buckets->erase(it);
            else
                ++it;
        }
    }
}

bool InMemoryLoginRateLimiter::hasCapacity(std::string_view username,
                                           std::string_view origin) const
{
    return (accounts_.contains(std::string(username)) || accounts_.size() < policy_.maxAccountBuckets) &&
           (origin.empty() || origins_.contains(std::string(origin)) || origins_.size() < policy_.maxOriginBuckets);
}

void InMemoryLoginRateLimiter::prune(Bucket &bucket, TimePoint now)
{
    while (!bucket.failures.empty() &&
           now - bucket.failures.front() >= policy_.window)
        bucket.failures.pop_front();
    if (bucket.blockedUntil && now >= *bucket.blockedUntil)
    {
        bucket.blockedUntil.reset();
        bucket.failures.clear();
    }
}

bool InMemoryLoginRateLimiter::allowed(Bucket &bucket,
                                       std::size_t threshold,
                                       TimePoint now)
{
    prune(bucket, now);
    return !bucket.blockedUntil && bucket.failures.size() < threshold;
}

void InMemoryLoginRateLimiter::addFailure(Bucket &bucket,
                                          std::size_t threshold,
                                          TimePoint now)
{
    prune(bucket, now);
    bucket.lastSeen = now;
    if (bucket.blockedUntil)
        return; // A rejected retry neither grows the deque nor extends the ban.
    bucket.failures.push_back(now);
    if (bucket.failures.size() >= threshold)
        bucket.blockedUntil = now + policy_.blockDuration;
}

bool InMemoryLoginRateLimiter::allowLogin(std::string_view username,
                                          std::string_view origin,
                                          TimePoint now)
{
    std::lock_guard lock(mutex_);
    if (!validKeys(username, origin))
        return false;
    sweep(now);
    auto account = accounts_.find(std::string(username));
    auto source = origins_.find(std::string(origin));
    if ((account != accounts_.end() && !allowed(account->second, policy_.accountFailures, now)) ||
        (!origin.empty() && source != origins_.end() && !allowed(source->second, policy_.originFailures, now)) ||
        !hasCapacity(username, origin))
        return false;
    // Reserve both dimensions together. Capacity pressure never evicts an active ban.
    accounts_[std::string(username)].lastSeen = now;
    if (!origin.empty())
        origins_[std::string(origin)].lastSeen = now;
    return true;
}

void InMemoryLoginRateLimiter::recordFailure(std::string_view username,
                                             std::string_view origin,
                                             TimePoint now)
{
    std::lock_guard lock(mutex_);
    if (!validKeys(username, origin))
        return;
    sweep(now);
    if (!hasCapacity(username, origin))
        return;
    addFailure(accounts_[std::string(username)], policy_.accountFailures, now);
    if (!origin.empty())
        addFailure(origins_[std::string(origin)], policy_.originFailures, now);
}

void InMemoryLoginRateLimiter::recordSuccess(std::string_view username,
                                             std::string_view,
                                             TimePoint)
{
    std::lock_guard lock(mutex_);
    // 成功登录证明账号凭证正确，可以清空账号桶；来源桶保留，避免攻击者用一个已知账号
    // 穿插成功登录来洗掉对其他账号的枚举记录。
    accounts_.erase(std::string(username));
}

} // namespace webserver::phase11
