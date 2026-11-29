#include "backend/workflow/WorkflowRuntime/WorkflowRuntime.h"

#include <atomic>
#include <exception>
#include <iostream>
#include <semaphore>
#include <thread>

using namespace nebula::workflow;
using namespace std::chrono_literals;

namespace {
void require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}

WorkflowGraph quick(std::string name = "quick.v1") {
    return WorkflowGraph(std::move(name), {{"same_node", {}, [](const NodeContext& c) {
        return WorkResult{WorkStatus::success, std::string(c.idempotencyKey), {}};
    }}});
}

void expectBusy(WorkflowRuntime& runtime, const WorkflowGraph& graph, std::string run,
                std::string_view expected) {
    try { runtime.run(graph, {.runId = std::move(run)}); }
    catch (const WorkflowAdmissionError& error) {
        require(error.code() == expected, "incorrect admission error");
        return;
    }
    throw std::runtime_error("runtime admitted an overflowing or duplicate run");
}

void capacityAndIsolation() {
    WorkflowRuntime runtime(2, 1);
    require(runtime.runCapacity() == 2 && runtime.workerCapacity() == 2, "capacity metadata");
    std::binary_semaphore firstStarted{0}, secondStarted{0};
    std::atomic_bool release{false};
    std::atomic_int active{0}, peak{0};
    const auto definition = [&](std::string name, std::binary_semaphore& entered) {
        return WorkflowGraph(std::move(name), {{"same_node", {}, [&, start = &entered](const NodeContext& c) {
            const auto count = ++active;
            auto prior = peak.load();
            while (prior < count && !peak.compare_exchange_weak(prior, count)) {}
            start->release();
            while (!release && !c.stop.stop_requested() && Clock::now() < c.deadline) std::this_thread::yield();
            --active;
            return WorkResult{WorkStatus::success, std::string(c.idempotencyKey), {}};
        }}});
    };
    const auto first = definition("catalog.first.v1", firstStarted);
    const auto second = definition("catalog.second.v1", secondStarted);
    RunResult a, b;
    std::exception_ptr aError, bError;
    std::string aEvents, bEvents;
    std::jthread runA([&](std::stop_token stop) {
        try { a = runtime.run(first, {.runId = "first-run", .stop = stop, .onEvent = [&](const Event& event) {
            require(event.workflow == "catalog.first.v1" && event.runId == "first-run", "first event mixed");
            if (event.kind == EventKind::run) aEvents += std::string(stateName(event.state)) + ";";
        }}); } catch (...) { aError = std::current_exception(); }
    });
    std::jthread runB([&](std::stop_token stop) {
        try { b = runtime.run(second, {.runId = "second-run", .stop = stop, .onEvent = [&](const Event& event) {
            require(event.workflow == "catalog.second.v1" && event.runId == "second-run", "second event mixed");
            if (event.kind == EventKind::run) bEvents += std::string(stateName(event.state)) + ";";
        }}); } catch (...) { bError = std::current_exception(); }
    });
    require(firstStarted.try_acquire_for(2s) && secondStarted.try_acquire_for(2s), "workflows failed to overlap");
    require(peak == 2 && runtime.activeRuns() == 2, "runtime did not execute both definitions concurrently");
    const auto other = quick();
    expectBusy(runtime, other, "third-run", "workflow_busy");
    expectBusy(runtime, other, "first-run", "workflow_run_active");
    runA.request_stop();
    runA.join();
    if (aError) std::rethrow_exception(aError);
    require(a.state == State::cancelled && runtime.activeRuns() == 1, "cancelled lease was not released");
    require(runtime.run(other, {.runId = "replacement"}).state == State::success, "free slot not reusable");
    require(runtime.activeRuns() == 1, "replacement leaked its lease");
    release = true;
    runB.join();
    if (bError) std::rethrow_exception(bError);
    require(b.state == State::success && b.nodes.front().value == "catalog.second.v1:second-run:same_node",
            "result or operation identity crossed workflows");
    require(aEvents == "started;cancelled;" && bEvents == "started;success;", "terminal events mixed");
    require(active == 0 && runtime.activeRuns() == 0, "workers leaked after completion");
}

void lateWorkersHoldAdmission() {
    WorkflowRuntime runtime(1, 1);
    std::binary_semaphore entered{0};
    std::atomic_bool leave{false}, finished{false};
    const WorkflowGraph slow("late.v1", {{"same_node", {}, [&](const NodeContext&) {
        entered.release();
        const auto limit = Clock::now() + 3s;
        while (!leave && Clock::now() < limit) std::this_thread::yield();
        return WorkResult{};
    }}});
    RunResult result;
    std::jthread run([&](std::stop_token stop) {
        result = runtime.run(slow, {.runId = "late-run", .stop = stop});
        finished = true;
    });
    require(entered.try_acquire_for(2s), "late worker did not start");
    run.request_stop();
    require(!finished && runtime.activeRuns() == 1, "late worker released admission early");
    expectBusy(runtime, quick(), "blocked", "workflow_busy");
    leave = true;
    run.join();
    require(result.state == State::cancelled && runtime.activeRuns() == 0, "late worker did not drain");
    require(runtime.run(quick(), {.runId = "after-late"}).state == State::success, "runtime did not recover");
}

void invalidAndFailedRunsReleaseCapacity() {
    for (const auto [runs, workers] : {std::pair{0U, 1U}, {9U, 1U}, {2U, 9U}, {1U, 0U}}) {
        bool rejected = false;
        try { WorkflowRuntime invalid(runs, workers); }
        catch (const std::invalid_argument&) { rejected = true; }
        require(rejected, "unbounded runtime capacity accepted");
    }
    WorkflowRuntime runtime(1, 1);
    const auto graph = quick();
    bool rejected = false;
    try { runtime.run(graph, {.runId = "invalid", .traceId = "not-a-trace"}); }
    catch (const std::invalid_argument&) { rejected = true; }
    require(rejected && runtime.activeRuns() == 0, "invalid request consumed a slot");
    const WorkflowGraph failed("failed.v1", {{"same_node", {}, [](const NodeContext&) -> WorkResult {
        throw std::runtime_error("private detail");
    }}});
    require(runtime.run(failed, {.runId = "failed"}).state == State::failed && runtime.activeRuns() == 0,
            "failed workflow leaked capacity");
    std::stop_source stopped;
    stopped.request_stop();
    require(runtime.run(graph, {.runId = "stopped", .stop = stopped.get_token()}).state == State::cancelled,
            "pre-cancelled workflow ran");
    require(runtime.run(graph, {.runId = "healthy"}).state == State::success && runtime.activeRuns() == 0,
            "runtime was not reusable after rejection or failure");
}
}

int main() {
    try {
        capacityAndIsolation();
        lateWorkersHoldAdmission();
        invalidAndFailedRunsReleaseCapacity();
        std::cout << "Workflow runtime passed: parallel definitions, bounded admission, identity isolation, cancellation and drain\n";
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
