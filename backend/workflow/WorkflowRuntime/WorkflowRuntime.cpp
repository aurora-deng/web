#include "WorkflowRuntime.h"

#include <algorithm>
#include <utility>

namespace nebula::workflow {

WorkflowRuntime::WorkflowRuntime(std::size_t concurrentRuns, std::size_t workersPerRun)
    : totalWorkers_(0) {
    if (concurrentRuns < 1 || concurrentRuns > 8 || workersPerRun < 1 || workersPerRun > 16 ||
        concurrentRuns > 16 / workersPerRun) {
        throw std::invalid_argument("workflow runtime requires 1-8 runs and at most 16 total workers");
    }
    totalWorkers_ = concurrentRuns * workersPerRun;
    slots_.reserve(concurrentRuns);
    for (std::size_t i = 0; i < concurrentRuns; ++i) {
        slots_.push_back({std::make_unique<DagExecutor>(workersPerRun), false});
    }
}

WorkflowRuntime::Lease::~Lease() {
    std::lock_guard lock(runtime.admission_);
    runtime.activeIds_.erase(runId);
    runtime.slots_[slot].active = false;
}

std::size_t WorkflowRuntime::activeRuns() const {
    std::lock_guard lock(admission_);
    return activeIds_.size();
}

RunResult WorkflowRuntime::run(const WorkflowGraph& graph, RunOptions options) {
    if (!validIdentifier(options.runId, 64) || options.timeout < Milliseconds{1} ||
        options.timeout > Milliseconds{600000} ||
        (!options.traceId.empty() && !validTraceId(options.traceId))) {
        throw std::invalid_argument("invalid workflow run");
    }
    const auto runId = options.runId;
    std::size_t index;
    {
        std::lock_guard lock(admission_);
        if (activeIds_.contains(runId)) throw WorkflowAdmissionError(true);
        const auto slot = std::ranges::find_if(slots_, [](const auto& item) { return !item.active; });
        if (slot == slots_.end()) throw WorkflowAdmissionError(false);
        // Insert may allocate; do it before reserving a worker slot.
        activeIds_.insert(runId);
        index = static_cast<std::size_t>(slot - slots_.begin());
        slot->active = true;
    }
    const Lease release{*this, index, runId};
    return slots_[index].executor->run(graph, std::move(options));
}
}
