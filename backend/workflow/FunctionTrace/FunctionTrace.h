#pragma once

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <exception>
#include <locale>
#include <memory>
#include <mutex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace nebula::workflow {

// Fixed names prevent function arguments, source paths or arbitrary text from
// accidentally entering an exported trace. Correlation values are identifiers.
enum class TraceFunction { dagRun, dispatchNode, executeNode, adapterRead };
enum class TraceOutcome { success, failed, cancelled, timeout, uncertain };
struct TraceCorrelation {
    std::string workflowId, runId, traceId, nodeId, browserSessionId, jobId;
};
struct FunctionSpan {
    std::uint64_t id{}, parent{}, thread{}, startUs{}, durationUs{};
    TraceFunction function{};
    TraceOutcome outcome{};
    TraceCorrelation correlation;
    bool complete{};
};

class FunctionTrace {
    using Clock = std::chrono::steady_clock;
    struct State {
        std::mutex mutex;
        const Clock::time_point origin = Clock::now();
        const std::size_t capacity;
        std::vector<FunctionSpan> spans;
        std::size_t dropped{};
        explicit State(std::size_t limit) : capacity(limit) { spans.reserve(limit); }
    };
    std::shared_ptr<State> state_;
    inline static std::atomic<std::uint64_t> threads_{0};
    static std::uint64_t threadId() noexcept {
        thread_local const auto id = threads_.fetch_add(1, std::memory_order_relaxed) + 1;
        return id;
    }
    static bool identifier(std::string_view text, bool empty = true) noexcept {
        return (empty || !text.empty()) && text.size() <= 80 &&
            std::all_of(text.begin(), text.end(), [](unsigned char ch) {
                return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
                       (ch >= '0' && ch <= '9') || ch == '_' || ch == '-' || ch == '.';
            });
    }
    static bool valid(const TraceCorrelation& value) noexcept {
        return identifier(value.workflowId, false) && identifier(value.runId, false) &&
            identifier(value.traceId) && identifier(value.nodeId) &&
            identifier(value.browserSessionId) && identifier(value.jobId);
    }
    static std::string_view name(TraceFunction value) noexcept {
        switch (value) {
        case TraceFunction::dagRun: return "DagExecutor::run";
        case TraceFunction::dispatchNode: return "Run::launch";
        case TraceFunction::executeNode: return "workflow::execute";
        case TraceFunction::adapterRead: return "adapter::read";
        }
        return "unknown";
    }
    static std::string_view outcome(TraceOutcome value) noexcept {
        switch (value) {
        case TraceOutcome::success: return "success";
        case TraceOutcome::failed: return "failed";
        case TraceOutcome::cancelled: return "cancelled";
        case TraceOutcome::timeout: return "timeout";
        case TraceOutcome::uncertain: return "uncertain";
        }
        return "unknown";
    }
public:
    class Scope {
        friend class FunctionTrace;
        std::shared_ptr<State> state_;
        std::size_t index_{};
        int exceptions_{};
        TraceOutcome outcome_ = TraceOutcome::success;
        Scope(std::shared_ptr<State> state, std::size_t index) noexcept
            : state_(std::move(state)), index_(index), exceptions_(std::uncaught_exceptions()) {}
        void finish() noexcept {
            if (!state_) return;
            try {
                std::lock_guard lock(state_->mutex);
                auto& row = state_->spans[index_];
                const auto now = std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - state_->origin).count();
                row.durationUs = static_cast<std::uint64_t>(std::max<std::int64_t>(0, now - static_cast<std::int64_t>(row.startUs)));
                row.outcome = std::uncaught_exceptions() > exceptions_ ? TraceOutcome::failed : outcome_;
                row.complete = true;
            } catch (...) { /* Diagnostics cannot throw from resource cleanup. */ }
            state_.reset();
        }
    public:
        Scope() noexcept = default;
        Scope(const Scope&) = delete;
        Scope& operator=(const Scope&) = delete;
        Scope(Scope&& other) noexcept
            : state_(std::move(other.state_)), index_(other.index_), exceptions_(other.exceptions_), outcome_(other.outcome_) {}
        Scope& operator=(Scope&& other) noexcept {
            if (this != &other) { finish();state_ = std::move(other.state_);index_ = other.index_;exceptions_ = other.exceptions_;outcome_ = other.outcome_; }
            return *this;
        }
        ~Scope() { finish(); }
        std::uint64_t id() const noexcept { return state_ ? index_ + 1 : 0; }
        void result(TraceOutcome value) noexcept { outcome_ = value; }
    };

    explicit FunctionTrace(std::size_t capacity = 512) {
        if (capacity < 1 || capacity > 4096) throw std::invalid_argument("invalid function trace capacity");
        state_ = std::make_shared<State>(capacity);
    }
    Scope enter(TraceFunction function, const TraceCorrelation& correlation, std::uint64_t parent = 0) noexcept {
        try {
            std::lock_guard lock(state_->mutex);
            if (static_cast<unsigned>(function) > static_cast<unsigned>(TraceFunction::adapterRead) || !valid(correlation) || state_->spans.size() == state_->capacity || parent > state_->spans.size()) {
                ++state_->dropped;return {};
            }
            if (parent) {
                const auto& above = state_->spans[parent-1].correlation;
                if (above.runId != correlation.runId || above.traceId != correlation.traceId) { ++state_->dropped;return {}; }
            }
            const auto index = state_->spans.size();
            const auto start = std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - state_->origin).count();
            state_->spans.push_back({index + 1, parent, threadId(), static_cast<std::uint64_t>(start), 0,
                                    function, TraceOutcome::success, correlation, false});
            return Scope(state_, index);
        } catch (...) { return {}; }
    }
    std::vector<FunctionSpan> snapshot() const {
        std::lock_guard lock(state_->mutex);return state_->spans;
    }
    std::size_t dropped() const {
        std::lock_guard lock(state_->mutex);return state_->dropped;
    }
    std::string chromeTraceJson() const {
        const auto rows = snapshot();std::ostringstream out;out.imbue(std::locale::classic());
        out << R"({"displayTimeUnit":"ms","traceEvents":[)";
        bool comma = false;
        for (const auto& row : rows) {
            if (!row.complete) continue;
            if (comma) out << ',';
            comma = true;
            out << R"({"name":")" << name(row.function) << R"(","cat":"nebula.workflow.cpp","ph":"X","pid":1,"tid":)"
                << row.thread << R"(,"ts":)" << row.startUs << R"(,"dur":)" << row.durationUs
                << R"(,"args":{"callId":)" << row.id << R"(,"parentCallId":)" << row.parent
                << R"(,"state":")" << outcome(row.outcome) << '"';
            const auto& c = row.correlation;
            const std::pair<std::string_view, std::string_view> values[]{
                {"workflowId", c.workflowId}, {"runId", c.runId}, {"traceId", c.traceId},
                {"nodeId", c.nodeId}, {"browserSessionId", c.browserSessionId}, {"jobId", c.jobId}};
            for (const auto& [key, value] : values) if (!value.empty()) out << ",\"" << key << "\":\"" << value << '"';
            out << "}}";
        }
        out << R"(],"droppedSpans":)" << dropped() << '}';return out.str();
    }
};
} // namespace nebula::workflow
