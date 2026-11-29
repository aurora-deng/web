#pragma once

#include "../DagExecutor/DagExecutor.h"

#include <memory>
#include <set>
#include <stdexcept>

namespace nebula::workflow {

class WorkflowAdmissionError : public std::runtime_error {
public:
    explicit WorkflowAdmissionError(bool duplicate)
        : std::runtime_error(duplicate ? "workflow run is already active" : "workflow capacity is full"),
          duplicate_(duplicate) {}
    std::string_view code() const noexcept { return duplicate_ ? "workflow_run_active" : "workflow_busy"; }

private:
    bool duplicate_;
};

// Synchronous calls may run on different caller threads. Definitions and their
// captures must outlive run(); adapters shared between runs must be thread-safe.
// There is no unbounded queue: each admitted run owns one executor until every
// accepted job (including late results) has drained.
class WorkflowRuntime {
public:
    WorkflowRuntime(std::size_t concurrentRuns, std::size_t workersPerRun);
    RunResult run(const WorkflowGraph& graph, RunOptions options);
    std::size_t runCapacity() const noexcept { return slots_.size(); }
    std::size_t workerCapacity() const noexcept { return totalWorkers_; }
    std::size_t activeRuns() const;

private:
    struct Slot {
        std::unique_ptr<DagExecutor> executor;
        bool active{false};
    };
    struct Lease {
        WorkflowRuntime& runtime;
        std::size_t slot;
        const std::string& runId;
        ~Lease();
    };
    mutable std::mutex admission_;
    std::vector<Slot> slots_;
    std::set<std::string, std::less<>> activeIds_;
    std::size_t totalWorkers_;
};
}
