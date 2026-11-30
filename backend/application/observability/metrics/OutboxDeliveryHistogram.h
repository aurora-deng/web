#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <string>

namespace webserver::business_metrics
{
inline constexpr std::array<unsigned long long, 18> outboxAgeBounds{
    250, 500, 1000, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 12000,
    15000, 20000, 30000, 50000, 100000, 250000, 1000000};
inline std::array<std::atomic_ullong, outboxAgeBounds.size() + 1> outboxAgeBins{};

inline void observeOutboxDeliveryAge(unsigned long long microseconds)
{
    const auto bin = std::lower_bound(outboxAgeBounds.begin(), outboxAgeBounds.end(), microseconds)
        - outboxAgeBounds.begin();
    outboxAgeBins[static_cast<std::size_t>(bin)].fetch_add(1, std::memory_order_relaxed);
}

inline std::string outboxDeliveryMetrics()
{
    unsigned long long count = 0;
    std::string result;
    for (std::size_t index = 0; index < outboxAgeBins.size(); ++index)
    {
        count += outboxAgeBins[index].load(std::memory_order_relaxed);
        const auto bound = index == outboxAgeBounds.size() ? "+Inf" : std::to_string(outboxAgeBounds[index]);
        result += "webserver_business_outbox_event_age_microseconds_bucket{le=\"" + bound +
                  "\"} " + std::to_string(count) + '\n';
    }
    return result;
}
}
