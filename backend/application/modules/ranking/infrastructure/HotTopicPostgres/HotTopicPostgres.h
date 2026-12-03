#pragma once

#include "backend/application/modules/ranking/ports/IHotTopicRepository/IHotTopicRepository.h"

namespace webserver::function3 {

class SqlContext;

class HotTopicPostgres final : public IHotTopicRepository {
public:
    explicit HotTopicPostgres(SqlContext &sql) : sql_(sql) {}
    HotTopics load(Id user, std::size_t limit) const override;
    bool recordClick(Id user, Id category) override;
    bool dismiss(Id user, Id category) override;
    void refresh();

private:
    SqlContext &sql_;
};

}
