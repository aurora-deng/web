#pragma once

#include <boost/json.hpp>
#include <filesystem>
#include <functional>
#include <mutex>
#include <string_view>

namespace nebula::client {
class StudyOcr final {
public:
    explicit StudyOcr(std::filesystem::path script):script_(std::move(script)) {}
    bool available() const;
    boost::json::object read(const std::filesystem::path& account, std::string_view type,
                             std::string_view bytes, const std::function<bool()>& cancelled);
private:
    std::filesystem::path script_;
    std::mutex worker_;
};
}
