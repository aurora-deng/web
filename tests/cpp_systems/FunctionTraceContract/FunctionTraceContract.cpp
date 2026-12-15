#include "backend/workflow/DagExecutor/DagExecutor.h"
#include <atomic>
#include <fstream>
#include <iostream>
#include <set>
#include <thread>
#include <utility>

using namespace nebula::workflow;
using namespace std::chrono_literals;
static unsigned checks{};
static void check(bool valid, const char* text) {
    if (!valid) throw std::runtime_error(text);++checks;
}
int main(int argc, char** argv) {
    try {
        const TraceCorrelation scope{"synthetic.workflow", "synthetic-run", "a1234567890123456789012345678901", "synthetic-node", "synthetic-browser", "synthetic-job"};
        auto trace = std::make_shared<FunctionTrace>(64);
        {
            auto parent = trace->enter(TraceFunction::dagRun, scope);
            auto child = trace->enter(TraceFunction::adapterRead, scope, parent.id());
            std::this_thread::sleep_for(2ms);
            auto moved = std::move(child);
            check(child.id() == 0 && moved.id() != 0, "scope move transfers ownership exactly once");
        }
        auto rows = trace->snapshot();
        check(rows.size() == 2 && rows[0].complete && rows[1].complete && rows[1].parent == rows[0].id, "RAII finalizes actual parented spans");
        check(rows[1].durationUs >= 1000, "duration measures the actual function lifetime");
        const auto text = trace->chromeTraceJson();
        check(text.find("\"ph\":\"X\"") != text.npos && text.find("synthetic-browser") != text.npos && text.find("synthetic-job") != text.npos, "Chrome trace exports bounded correlation metadata");
        auto invalid = scope;invalid.jobId = "private path/secret-content";
        check(trace->enter(TraceFunction::adapterRead, invalid).id() == 0 && trace->dropped() == 1, "unrestricted payloads cannot enter trace fields");
        check(trace->chromeTraceJson().find("secret-content") == std::string::npos, "rejected text never appears in export");
        check(trace->enter(TraceFunction::adapterRead, scope, 999).id() == 0, "nonexistent parents are rejected");
        try { auto call = trace->enter(TraceFunction::adapterRead, scope);throw std::runtime_error("private exception detail"); } catch (...) {}
        check(trace->snapshot().back().outcome == TraceOutcome::failed && trace->chromeTraceJson().find("private exception") == std::string::npos, "exception unwinding records failure without exception content");
        FunctionTrace::Scope survivor;
        { FunctionTrace temporary;survivor = temporary.enter(TraceFunction::adapterRead, scope); }
        check(survivor.id() != 0, "active scope keeps its bounded collector alive");survivor = {};
        FunctionTrace bounded(8);std::vector<std::jthread> writers;
        for (int i = 0; i < 8; ++i) writers.emplace_back([&] { for (int j = 0; j < 20; ++j) { auto call = bounded.enter(TraceFunction::adapterRead, scope); } });
        writers.clear();rows = bounded.snapshot();
        check(rows.size() == 8 && bounded.dropped() == 152 && std::ranges::all_of(rows, [](const auto& row) { return row.complete; }), "concurrent recording stays bounded and counts overflow");
        std::set<std::uint64_t> ids;for (const auto& row : rows) ids.insert(row.id);
        check(ids.size() == rows.size(), "concurrent span identifiers remain unique");
        DagExecutor executor(2);
        WorkflowGraph graph("traced.workflow", {
            Node{"first", {}, [](const NodeContext& context) { FunctionTrace::Scope read;if(context.functionTrace&&context.functionCorrelation)read=context.functionTrace->enter(TraceFunction::adapterRead,*context.functionCorrelation,context.functionCallId);std::this_thread::sleep_for(2ms);return WorkResult{}; }},
            Node{"second", {}, [](const NodeContext&) { std::this_thread::sleep_for(2ms);return WorkResult{}; }},
            Node{"join", {"first", "second"}, [](const NodeContext&) { return WorkResult{}; }}
        });
        trace = std::make_shared<FunctionTrace>();RunOptions options{"traced-run"};options.functionTrace = trace;options.browserSessionId = "browser-correlation";options.jobId = "job-correlation";
        auto result = executor.run(graph, options);rows = trace->snapshot();
        check(result.state == State::success && rows.size() == 8 && std::ranges::all_of(rows, [](const auto& row) { return row.complete; }), "actual DAG tracing is complete before run returns");
        const auto root = rows.front().id;bool linked = true;std::set<std::uint64_t> threads;
        for (const auto& row : rows) {
            threads.insert(row.thread);
            if (row.function == TraceFunction::dispatchNode) linked &= row.parent == root;
            if (row.function == TraceFunction::executeNode) linked &= row.parent && rows[row.parent-1].function == TraceFunction::dispatchNode;
            linked &= row.correlation.runId == options.runId && row.correlation.traceId == result.traceId && row.correlation.browserSessionId == options.browserSessionId && row.correlation.jobId == options.jobId;
        }
        check(linked && threads.size() > 1, "cross-thread execution preserves causal parents and one run context");
        const auto adapter = std::ranges::find_if(rows,[](const auto& row){return row.function==TraceFunction::adapterRead;});
        check(adapter!=rows.end()&&adapter->correlation.nodeId=="first"&&rows[adapter->parent-1].function==TraceFunction::executeNode, "adapter callbacks extend the actual worker call tree using borrowed context");
        const auto concurrentTrace = trace->chromeTraceJson();
        WorkflowGraph bad("failure.workflow", {Node{"failing", {}, [](const NodeContext&) -> WorkResult { throw std::runtime_error("private node arguments"); }}});
        trace = std::make_shared<FunctionTrace>();options.functionTrace = trace;result = executor.run(bad, options);rows = trace->snapshot();
        check(result.state == State::failed && rows.front().outcome == TraceOutcome::failed && rows.back().outcome == TraceOutcome::failed && trace->chromeTraceJson().find("private node arguments") == std::string::npos, "real callback failure reaches trace without private exception text");
        std::stop_source cancelled;cancelled.request_stop();options.stop = cancelled.get_token();trace = std::make_shared<FunctionTrace>();options.functionTrace = trace;result = executor.run(graph, options);
        check(result.state == State::cancelled && trace->snapshot().size() == 1 && trace->snapshot()[0].outcome == TraceOutcome::cancelled, "pre-cancelled runs never create worker calls");
        options.stop = {};options.functionTrace.reset();result = executor.run(graph, options);
        check(result.state == State::success && !options.functionTrace, "default-off tracing preserves ordinary execution");
        WorkflowGraph late("late.workflow", {Node{"late", {}, [](const NodeContext&) { std::this_thread::sleep_for(15ms);return WorkResult{}; }, Effect::read, 2ms}});
        trace = std::make_shared<FunctionTrace>();options.functionTrace = trace;result = executor.run(late, options);rows = trace->snapshot();
        check(result.state == State::timeout && rows.front().outcome == TraceOutcome::timeout && rows.back().outcome == TraceOutcome::timeout && std::ranges::all_of(rows, [](const auto& row) { return row.complete; }), "late timed-out functions finish tracing before the executor returns");
        FunctionTrace active;{auto call = active.enter(TraceFunction::adapterRead, scope);check(active.snapshot().size() == 1 && active.chromeTraceJson().find("adapter::read") == std::string::npos, "active functions are not exported with invented end times");}
        if (argc == 2) {std::ofstream output(argv[1], std::ios::binary);output << concurrentTrace;if (!output) throw std::runtime_error("synthetic trace output unavailable");}
        std::cout << "{\"passed\":true,\"checks\":" << checks << ",\"externalNetwork\":false}\n";return 0;
    } catch (const std::exception& error) { std::cerr << error.what() << '\n';return 1; }
}
