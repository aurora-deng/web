#include "backend/systems/SqliteWorkflowJournal/SqliteWorkflowJournal.h"
#include "backend/workflow/DurableWorkflow/DurableWorkflow.h"
#include "backend/fleet/application/EdgeWorker/EdgeWorker.h"
#include "backend/fleet/infrastructure/SqliteEdgeLedger/SqliteEdgeLedger.h"

#include <atomic>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <latch>
#include <stdexcept>
#include <thread>
#include <utility>

using namespace nebula::workflow;
using nebula::systems::SqliteWorkflowJournal;
using nebula::systems::JournalLimits;
namespace {
void require(bool value, const char* reason) { if (!value) throw std::runtime_error(reason); }
std::string read(const std::filesystem::path& path) {
    std::ifstream file(path, std::ios::binary);
    return {std::istreambuf_iterator<char>{file}, std::istreambuf_iterator<char>{}};
}
void countEffect() {
    std::ofstream log("effects.txt", std::ios::app);
    log << "effect\n"; log.flush(); require(static_cast<bool>(log), "effect receipt unavailable");
}
bool completedCheckpoints(WorkflowJournal& storage, std::string_view run) {
    for (const auto* node : {"prepare", "effect"}) {
        const auto checkpoint = storage.node(run, node);
        if (!checkpoint.result || checkpoint.result->status != WorkStatus::success) return false;
    }
    return true;
}
void archive(const std::string& phase) {
    SqliteWorkflowJournal storage("archive.sqlite", "archive.snapshot.json");
    DurableWorkflow runner(storage, 2);
    const WorkflowGraph graph("capacity.v1", {
        {"prepare", {}, [](const NodeContext&) { return WorkResult{WorkStatus::success, "seed", {}}; }},
        {"effect", {"prepare"}, [](const NodeContext& context) {
            require(context.inputs.front().value == "seed", "checkpoint input lost");
            countEffect(); return WorkResult{WorkStatus::success, "done", {}};
        }, Effect::external},
    });
    if (phase == "populate") {
        for (unsigned i = 0; i < 260; ++i) {
            const auto run = "run-" + std::to_string(i);
            auto result = runner.run(graph, "same-input", {.runId = run});
            // Durable settlement can complete just before the scheduler observes
            // a node deadline. Only two verified successful checkpoints permit
            // this bounded readback; an unresolved effect must never be replayed.
            if (result.state == State::timeout && completedCheckpoints(storage, run)) {
                std::cout << "verified_completed_readback " << i << '\n';
                result = runner.run(graph, "same-input", {.runId = run});
            }
            if (result.state != State::success) {
                std::cerr << "archive_run_state " << i << ' ' << stateName(result.state) << '\n';
                for (const auto& node : result.nodes) std::cerr << node.nodeId << ' ' << stateName(node.state) << ' ' << node.errorCode << '\n';
            }
            require(result.state == State::success,
                    "archive stopped at historical capacity");
        }
        storage.open("unknown", "uncertain-definition", "");
        storage.start("unknown", "effect", Effect::external, 1);
        // Neither a terminal checkpoint nor an unresolved external operation is evicted.
        require(storage.node("run-0", "effect").result.has_value(), "old checkpoint was discarded");
    } else {
        require(runner.run(graph, "same-input", {.runId = "run-0"}).state == State::success, "old run cannot replay");
        require(storage.node("run-0", "effect").attempts == 1, "old effect was executed again");
        try { runner.run(graph, "different-input", {.runId = "run-0"}); throw std::runtime_error("identity conflict accepted"); }
        catch (const std::invalid_argument&) {}
        require(storage.node("unknown", "effect").attempts == 1 && !storage.node("unknown", "effect").result,
                "unknown outcome checkpoint disappeared");
        try { storage.start("unknown", "effect", Effect::external, 2); throw std::runtime_error("unknown external effect retried"); }
        catch (const std::invalid_argument&) {}
        storage.settle("unknown", "effect", {WorkStatus::success, "verified", {}});
        try { storage.settle("unknown", "review", {}); throw std::runtime_error("settled a node without a start"); }
        catch (const std::invalid_argument&) {}
        storage.start("run-0", "inspect", Effect::read, 1);
        storage.settle("run-0", "inspect", {});
    }
}
class LateSettlementJournal final : public WorkflowJournal {
public:
    SqliteWorkflowJournal storage{"late-settlement.sqlite"};
    std::atomic_llong milliseconds{};
    bool delay{true};
    std::string open(std::string_view run, std::string_view definition, std::string_view trace) override {
        return storage.open(run, definition, trace);
    }
    Checkpoint node(std::string_view run, std::string_view id) override { return storage.node(run,id); }
    void start(std::string_view run, std::string_view id, Effect effect, unsigned attempt) override { storage.start(run,id,effect,attempt); }
    void settle(std::string_view run, std::string_view id, const WorkResult& result) override {
        storage.settle(run,id,result);
        if(id=="effect" && delay){delay=false;milliseconds=2000;}
    }
};
void lateSettlement() {
    LateSettlementJournal journal;
    DurableWorkflow runner(journal,1);
    std::atomic_uint effects{};
    const WorkflowGraph graph("late.settlement.v1",{
        {"prepare",{},[](const NodeContext&){return WorkResult{WorkStatus::success,"seed",{}};}},
        {"effect",{"prepare"},[&](const NodeContext&){++effects;return WorkResult{WorkStatus::success,"receipt",{}};},Effect::external},
    });
    RunOptions options{.runId="late-run"};
    options.now=[&]{return Clock::time_point{}+Milliseconds{journal.milliseconds.load()};};
    require(runner.run(graph,"same-input",options).state==State::timeout,"late settlement fixture did not time out");
    require(completedCheckpoints(journal,"late-run") && effects==1,"late settlement lost committed checkpoints");
    require(runner.run(graph,"same-input",options).state==State::success && effects==1,"verified late settlement repeated its effect");
    std::cout<<"late settlement verified without a repeated effect\n";
}
class Driver final : public nebula::fleet::NavigationSkill {
public:
    std::atomic_uint effects{};
    nebula::fleet::Capabilities stations() const noexcept override { return 1; }
    bool ready() override { return true; }
    nebula::fleet::NavigationResult navigate(nebula::fleet::Station, std::stop_token,
                                            std::chrono::steady_clock::time_point) override {
        ++effects; return nebula::fleet::NavigationResult::arrived;
    }
};
// Freeze the first empty inbox read while a later successful exchange's permit
// expires. This models delayed scheduling without changing the product clock.
class PausedEmptyLedger final : public nebula::fleet::EdgeLedger {
public:
    explicit PausedEmptyLedger(nebula::fleet::EdgeLedger& ledger) : ledger_(ledger) {}
    void stage(const nebula::fleet::Command& command) override { ledger_.stage(command); }
    std::optional<nebula::fleet::Receipt> pendingReceipt() override { return ledger_.pendingReceipt(); }
    void confirm(const nebula::fleet::Receipt& receipt) override { ledger_.confirm(receipt); }
    std::optional<nebula::fleet::Command> beginReady() override {
        if (begins.fetch_add(1) == 0) {
            require(!ledger_.beginReady(), "warmup unexpectedly found a ready command");
            entered.count_down();
            resume.wait();
            return std::nullopt;
        }
        return ledger_.beginReady();
    }
    void finish(const nebula::fleet::Command& command, nebula::fleet::Phase phase, std::string_view outcome) override {
        ledger_.finish(command, phase, outcome);
    }
    std::atomic_uint begins{};
    std::latch entered{1}, resume{1};
private:
    nebula::fleet::EdgeLedger& ledger_;
};
void permitRecovery() {
    using namespace nebula::fleet;
    using namespace std::chrono_literals;
    SqliteWorkflowJournal journal("permit.workflow.sqlite");
    SqliteEdgeLedger ledger("permit.sqlite", "alpha");
    PausedEmptyLedger paused(ledger);
    Driver driver; TaskWorkflow task(driver, 100ms, journal);
    EdgeWorker worker(paused, task, {});
    // Release before worker destruction on every failure path as well.
    struct Release {
        std::latch& gate; bool active{true};
        void now() { if (std::exchange(active, false)) gate.count_down(); }
        ~Release() { now(); }
    } release{paused.resume};
    const auto warmup = std::chrono::steady_clock::now() + 5s;
    while (!paused.entered.try_wait() && std::chrono::steady_clock::now() < warmup) {
        require(worker.healthy(), "permit fixture warmup lost its worker");
        worker.permit();
        std::this_thread::sleep_for(15ms);
    }
    require(paused.entered.try_wait(), "permit fixture warmup did not start");
    const Command command{"permit-recovery", "1234567890abcdef1234567890abcdef", Station::alpha, 1};
    ledger.stage(command);
    ledger.confirm(*ledger.pendingReceipt());
    worker.permit();
    std::this_thread::sleep_until(std::chrono::steady_clock::now() + 250ms);
    release.now();
    std::this_thread::sleep_for(100ms);
    require(driver.effects == 0 && paused.begins == 1 && worker.healthy(),
            "expired one-shot permit entered navigation");
    const auto deadline = std::chrono::steady_clock::now() + 5s;
    std::optional<Receipt> receipt;
    while (std::chrono::steady_clock::now() < deadline) {
        receipt = ledger.pendingReceipt();
        if (receipt && receipt->phase == Phase::succeeded) break;
        require(worker.healthy(), "fresh exchange killed the permit fixture worker");
        worker.permit();
        std::this_thread::sleep_for(15ms);
    }
    require(receipt && receipt->phase == Phase::succeeded && driver.effects == 1,
            "fresh exchange did not recover expired permit exactly once");
    std::cout << "expired permit refused; fresh exchanges recover one navigation\n";
}
void capacity() {
    // A tiny configured run budget rejects admission, but existing receipts survive.
    {
        SqliteWorkflowJournal storage("capped.sqlite", {}, {1, 4 * 1024 * 1024});
        storage.open("kept", "definition", "");
        storage.start("kept", "effect", Effect::external, 1);
        storage.settle("kept", "effect", {WorkStatus::success, "receipt", {}});
        try { storage.open("new", "definition", ""); throw std::runtime_error("run cap not enforced"); }
        catch (const JournalCapacityExceeded&) {}
        require(!storage.open("kept", "definition", "").empty(), "full archive blocked replay");
        require(storage.node("kept", "effect").result->value == "receipt", "capacity failure destroyed receipt");
    }
    {
        SqliteWorkflowJournal storage("capped.sqlite", {}, {1, 4 * 1024 * 1024});
        require(storage.node("kept", "effect").result->value == "receipt", "restart lost receipt at capacity");
    }
    // A byte budget is independent of the run count budget. No real database is used.
    {
        SqliteWorkflowJournal storage("bytes.sqlite", {}, {50000, 4 * 1024 * 1024});
        unsigned count = 0; bool exhausted = false;
        for (; count < 64; ++count) {
            try { storage.open("large-" + std::to_string(count), std::string(128 * 1024, 'x'), ""); }
            catch (const JournalCapacityExceeded&) { exhausted = true; break; }
        }
        require(exhausted && count > 0, "byte admission budget not enforced");
        require(!storage.open("large-0", std::string(128 * 1024, 'x'), "").empty(), "byte cap blocked old identity");
    }
    require(std::filesystem::file_size("bytes.sqlite") <= 4 * 1024 * 1024, "database exceeded byte cap");
    // The graph and journal both bound each run to 128 checkpoints.
    {
        SqliteWorkflowJournal storage("nodes.sqlite"); storage.open("run", "definition", "");
        for (unsigned i = 0; i < 128; ++i) storage.start("run", "node-" + std::to_string(i), Effect::read, 1);
        try { storage.start("run", "too-many", Effect::read, 1); throw std::runtime_error("node cap not enforced"); }
        catch (const std::invalid_argument&) {}
    }
    // Exhaustion is a pre-navigation terminal failure, not a dead Edge worker.
    {
        using namespace nebula::fleet;
        using namespace std::chrono_literals;
        SqliteWorkflowJournal storage("worker.workflow.sqlite", {}, {1, 4 * 1024 * 1024});
        SqliteEdgeLedger ledger("worker.sqlite", "alpha");
        Driver driver; TaskWorkflow task(driver, 100ms, storage);
        EdgeWorker worker(ledger, task, {});
        for (unsigned i = 0; i < 3; ++i) {
            const Command command{"worker-" + std::to_string(i), "1234567890abcdef1234567890abcdef", Station::alpha, i + 1};
            ledger.stage(command);
            const auto accepted = ledger.pendingReceipt();
            require(accepted && accepted->phase == Phase::accepted, "acceptance receipt missing");
            ledger.confirm(*accepted); worker.permit();
            const auto deadline = std::chrono::steady_clock::now() + 5s;
            std::optional<Receipt> receipt;
            while (std::chrono::steady_clock::now() < deadline) {
                receipt = ledger.pendingReceipt();
                if (receipt && (receipt->phase == Phase::succeeded || receipt->phase == Phase::failed)) break;
                require(worker.healthy(), "capacity killed Edge worker");
                // Production grants a fresh permit after every successful 15 ms
                // coordinator exchange. A one-shot 150 ms permit may correctly
                // expire before a loaded/sanitized worker is scheduled.
                worker.permit();
                std::this_thread::sleep_for(15ms);
            }
            if (!receipt || receipt->phase != (i ? Phase::failed : Phase::succeeded)) {
                std::cerr << "capacity_worker_observation " << i << ' '
                          << (receipt ? static_cast<int>(receipt->phase) : -1) << ' '
                          << driver.effects.load() << ' ' << worker.healthy() << '\n';
            }
            require(receipt && receipt->phase == (i ? Phase::failed : Phase::succeeded), "capacity outcome not recorded");
            if (i) require(receipt->outcome == "workflow_capacity_exhausted", "capacity failure not classified");
            ledger.confirm(*receipt);
        }
        require(worker.healthy() && driver.effects.load() == 1, "capacity triggered motion or stopped worker");
    }
    std::cout << "capacity budgets, replay, byte cap and healthy Edge verified\n";
}
}
int main(int argc, char** argv) {
    try {
        if (argc != 2) throw std::invalid_argument("expected populate, replay or capacity");
        const std::string phase = argv[1];
        if (phase == "permit-recovery") permitRecovery();
        else if (phase == "late-settlement") lateSettlement();
        else if (phase == "capacity") capacity();
        else if (phase == "populate" || phase == "replay") archive(phase);
        else throw std::invalid_argument("unknown test phase");
        return 0;
    } catch (const std::exception& error) { std::cerr << error.what() << '\n'; return 1; }
}
