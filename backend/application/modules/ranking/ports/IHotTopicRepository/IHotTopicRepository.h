#pragma once

#include "backend/application/modules/shared/domain/BusinessContext/BusinessContext.h"
#include <cstddef>
#include <vector>

namespace webserver::function3 {

struct HotTopic {
    Id category{};
    std::string name;
    std::uint64_t rank{};
    std::uint64_t heatTenths{};
};

struct HotTopics {
    Milliseconds refreshedAt{};
    bool stale{};
    std::vector<HotTopic> items;
};

class IHotTopicRepository {
public:
    virtual ~IHotTopicRepository() = default;
    virtual HotTopics load(Id user, std::size_t limit) const = 0;
    virtual bool recordClick(Id user, Id category) = 0;
    virtual bool dismiss(Id user, Id category) = 0;
};

}
