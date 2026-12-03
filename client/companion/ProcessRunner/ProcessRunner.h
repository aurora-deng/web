#pragma once

#include <chrono>
#include <filesystem>
#include <functional>
#include <span>
#include <string>

namespace nebula::client {

struct ProcessOptions {
    std::chrono::milliseconds timeout;
    std::size_t memoryLimit;
    unsigned processLimit;
};

int runLocalProcess(const std::filesystem::path& executable, std::span<const std::wstring> arguments,
                    const std::filesystem::path& directory, ProcessOptions options,
                    const std::function<bool()>& cancelled = {});
}
