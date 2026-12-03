#pragma once

#include <boost/json.hpp>
#include <string>
#include <string_view>

namespace nebula::client {
class SqliteStore;

class LocalSkills final {
public:
    explicit LocalSkills(SqliteStore& store);
    boost::json::array list() const;
    void configure(std::string_view id, std::string_view action);
    std::string authorizedTool(std::string_view id) const;
private:
    SqliteStore& store_;
};
}
