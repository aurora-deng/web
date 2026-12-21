#include "backend/application/modules/accounts/infrastructure/InMemoryLoginRateLimiter/InMemoryLoginRateLimiter.h"

#include <atomic>
#include <cstdlib>
#include <iostream>
#include <stdexcept>
#include <thread>
#include <vector>

using namespace webserver::phase11;
using namespace std::chrono_literals;

#define CHECK(expression) do { if (!(expression)) { \
    std::cerr << "CHECK failed: " #expression << " at line " << __LINE__ << '\n'; \
    std::abort(); } } while (false)

namespace {
const auto now = TimePoint{1000s};

LoginRateLimitPolicy policy(std::size_t accounts = 2, std::size_t origins = 2)
{
    return {2, 2, 10s, 20s, accounts, origins};
}

void activeBansSurviveCapacityPressure()
{
    InMemoryLoginRateLimiter limiter(policy());
    limiter.recordFailure("blocked", "", now);
    limiter.recordFailure("blocked", "", now);
    CHECK(limiter.allowLogin("reserved", "", now));
    for (int i = 0; i != 10000; ++i)
    {
        const auto key = "new-" + std::to_string(i);
        CHECK(!limiter.allowLogin(key, "", now + 1s));
        limiter.recordFailure(key, "", now + 1s);
    }
    CHECK(!limiter.allowLogin("blocked", "", now + 10s));
    CHECK(limiter.allowLogin("replacement", "", now + 10s));
    CHECK(!limiter.allowLogin("blocked", "", now + 19s));
    CHECK(limiter.allowLogin("blocked", "", now + 20s));
}

void emptyReservationsExpire()
{
    InMemoryLoginRateLimiter limiter(policy());
    CHECK(limiter.allowLogin("one", "source-one", now));
    CHECK(limiter.allowLogin("two", "source-two", now));
    CHECK(!limiter.allowLogin("three", "source-three", now + 9s));
    CHECK(limiter.allowLogin("three", "source-three", now + 10s));
    CHECK(limiter.allowLogin("four", "source-four", now + 10s));
    CHECK(!limiter.allowLogin("five", "source-five", now + 10s));
}

void dimensionsAreReservedTogether()
{
    InMemoryLoginRateLimiter originsFull(policy(2, 1));
    CHECK(originsFull.allowLogin("one", "source", now));
    CHECK(!originsFull.allowLogin("unused", "other", now));
    CHECK(originsFull.allowLogin("two", "source", now));
    InMemoryLoginRateLimiter accountsFull(policy(1, 2));
    CHECK(accountsFull.allowLogin("one", "source", now));
    CHECK(!accountsFull.allowLogin("unused", "other", now));
    CHECK(accountsFull.allowLogin("one", "other", now));
}

void blockedFailureFloodCannotExtendTheBan()
{
    InMemoryLoginRateLimiter limiter(policy(1, 1));
    limiter.recordFailure("one", "source", now);
    limiter.recordFailure("one", "source", now);
    for (int i = 0; i != 100000; ++i)
        limiter.recordFailure("one", "source", now + 19s);
    CHECK(!limiter.allowLogin("one", "source", now + 19s));
    CHECK(limiter.allowLogin("one", "source", now + 20s));
}

void successfulAccountCannotWashTheSourceBan()
{
    InMemoryLoginRateLimiter limiter(policy(4, 2));
    limiter.recordFailure("one", "source", now);
    limiter.recordFailure("two", "source", now);
    limiter.recordSuccess("one", "source", now);
    CHECK(!limiter.allowLogin("three", "source", now));
    CHECK(limiter.allowLogin("one", "", now));
}

void concurrentCardinalityIsBounded()
{
    InMemoryLoginRateLimiter limiter(policy(32, 32));
    std::atomic<int> admitted{};
    std::vector<std::thread> threads;
    for (int thread = 0; thread != 8; ++thread)
        threads.emplace_back([&, thread] {
            for (int key = 0; key != 256; ++key)
                if (limiter.allowLogin(std::to_string(thread) + "-" + std::to_string(key), "", now))
                    ++admitted;
        });
    for (auto &thread : threads)
        thread.join();
    CHECK(admitted.load() == 32);
    CHECK(limiter.allowLogin("after-expiry", "", now + 10s));
}

void oversizedKeysAndClockRollbackFailClosed()
{
    InMemoryLoginRateLimiter limiter(policy(1, 1));
    CHECK(!limiter.allowLogin(std::string(257, 'a'), "", now));
    CHECK(!limiter.allowLogin("one", std::string(257, 'b'), now));
    CHECK(!limiter.allowLogin("", "", now));
    limiter.recordFailure(std::string(257, 'a'), "", now);
    CHECK(limiter.allowLogin("one", "source", now));
    limiter.recordFailure("one", "source", now);
    limiter.recordFailure("one", "source", now);
    CHECK(!limiter.allowLogin("one", "source", now - 1s));
    CHECK(!limiter.allowLogin("replacement", "", now - 1s));
}

void invalidCapacityPoliciesAreRejected()
{
    for (const auto invalid : {LoginRateLimitPolicy{2, 2, 10s, 20s, 0, 1},
                              LoginRateLimitPolicy{2, 2, 10s, 20s, 1, 0},
                              LoginRateLimitPolicy{2, 2, 10s, 20s, 65537, 1},
                              LoginRateLimitPolicy{1000001, 2, 10s, 20s, 1, 1}})
    {
        bool rejected = false;
        try { InMemoryLoginRateLimiter limiter(invalid); }
        catch (const std::invalid_argument &) { rejected = true; }
        CHECK(rejected);
    }
}
} // namespace

int main()
{
    activeBansSurviveCapacityPressure();
    emptyReservationsExpire();
    dimensionsAreReservedTogether();
    blockedFailureFloodCannotExtendTheBan();
    successfulAccountCannotWashTheSourceBan();
    concurrentCardinalityIsBounded();
    oversizedKeysAndClockRollbackFailClosed();
    invalidCapacityPoliciesAreRejected();
    std::cout << "login rate limiter: 8 contract groups passed\n";
}
