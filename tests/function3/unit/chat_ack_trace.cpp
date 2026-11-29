#include "backend/application/observability/tracing/ChatAckTrace.h"

#include <charconv>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>

// 本单元测试只替代三项遥测外围依赖，直接测试生产跟踪头文件。
namespace webserver::telemetry
{
bool metricsEnabled() noexcept { return false; }
void observe(Series, std::int64_t) noexcept {}
std::int64_t QueueWait::current() noexcept { return -1; }
}

namespace
{
using Trace = webserver::application::ChatAckTrace;

void require(bool condition)
{
    if (!condition)
        throw std::runtime_error("ACK numeric trace contract failed");
}

std::int64_t number(const std::string &record, std::string key)
{
    key = "\"" + key + "\":";
    const auto at = record.find(key);
    require(at != std::string::npos);
    std::int64_t value = 0;
    const auto result = std::from_chars(record.data() + at + key.size(),
                                        record.data() + record.size(), value);
    require(result.ec == std::errc{});
    return value;
}

void executeSql() { const Trace::SqlScope observation; }

void finish(Trace &trace, std::uint64_t message)
{
    const auto started = Trace::committing([] { return 42; });
    executeSql(); // COMMIT 不得再次计入提交前 SQL。
    Trace::committed(started);
    trace.ackReady(message);
}

void sampled(std::ostringstream &output)
{
    {
        Trace trace;
        const Trace::DatabaseScope database(trace);
        executeSql();
        std::thread other([] { executeSql(); });
        other.join(); // 其他线程没有继承当前 ACK，不能串入其 SQL 计数。
        executeSql();
        finish(trace, 1);
    }
    auto record = output.str();
    require(number(record, "preCommitSqlCalls") == 2);
    require(number(record, "preCommitSqlTotalUs") >= number(record, "preCommitSqlMaxUs"));
    require(record.find("\"preCommitSqlTruncated\":false") != std::string::npos);
#ifdef __linux__
    require(number(record, "preCommitThreadCpuUs") >= 0);
#else
    require(number(record, "preCommitThreadCpuUs") == -1);
#endif
    output.str({});
    {
        Trace trace;
        const Trace::DatabaseScope database(trace);
        for (unsigned i = 0; i < 65; ++i)
            executeSql();
        finish(trace, 2);
    }
    record = output.str();
    require(number(record, "preCommitSqlCalls") == 64);
    require(record.find("\"preCommitSqlTruncated\":true") != std::string::npos);
    output.str({});
    {
        Trace outer;
        const Trace::DatabaseScope database(outer);
        executeSql();
        {
            Trace inner;
            const Trace::DatabaseScope nested(inner);
            executeSql();
            finish(inner, 3);
        }
        executeSql();
        finish(outer, 4);
    }
    record = output.str();
    const auto split = record.find('\n');
    require(split != std::string::npos);
    require(number(record.substr(0, split), "preCommitSqlCalls") == 1);
    require(number(record.substr(split + 1), "preCommitSqlCalls") == 2);
    output.str({});
    {
        Trace trace;
        const Trace::DatabaseScope database(trace);
#ifdef __linux__
        // 同一条跟踪重入时，不能丢失外层已经消耗的线程 CPU 时间。
        timespec first{}, now{};
        require(::clock_gettime(CLOCK_THREAD_CPUTIME_ID, &first) == 0);
        do
        {
            require(::clock_gettime(CLOCK_THREAD_CPUTIME_ID, &now) == 0);
        } while ((now.tv_sec - first.tv_sec) * 1'000'000'000LL +
                 now.tv_nsec - first.tv_nsec < 2'000'000);
#endif
        {
            const Trace::DatabaseScope reentered(trace);
            executeSql();
        }
        executeSql();
        finish(trace, 5);
    }
    record = output.str();
    require(number(record, "preCommitSqlCalls") == 2);
#ifdef __linux__
    require(number(record, "preCommitThreadCpuUs") >= 2000);
#endif
}
}

int main(int argc, char **argv)
{
    std::ostringstream output;
    auto *previous = std::clog.rdbuf(output.rdbuf());
    int result = 0;
    try
    {
        require(argc == 2);
        if (std::string_view(argv[1]) == "sampled")
            sampled(output);
        else
        {
            require(std::string_view(argv[1]) == "disabled");
            Trace trace;
            const Trace::DatabaseScope database(trace);
            executeSql();
            finish(trace, 1);
            require(output.str().empty());
        }
    }
    catch (...) { result = 1; }
    std::clog.rdbuf(previous);
    return result;
}
