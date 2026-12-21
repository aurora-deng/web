#include "backend/study/StudyNoteWorkflow/StudyNoteWorkflow.h"
#include "backend/systems/SqliteWorkflowJournal/SqliteWorkflowJournal.h"

#include <atomic>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <latch>
#include <thread>

using namespace nebula::study;
using namespace nebula::workflow;
namespace sql = nebula::fleet::sqlite;
using namespace std::chrono_literals;

namespace {
void require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}
NoteIdentity identity() { return {"7", "note-run", std::string(64, 'a')}; }
RunOptions options() { return {.runId="note-run", .timeout=5s}; }

// Test-only adapter with real SQLite transactions. No production account,
// browser, model, approval service or file outside the supplied fixture root.
class Port final : public NoteWorkflowPort {
public:
    explicit Port(const std::filesystem::path& directory)
        : db(directory / "business.sqlite", "study-note-fixture", "7") {
        db.exec("CREATE TABLE IF NOT EXISTS drafts(actor TEXT,run TEXT,revision TEXT,id TEXT,body TEXT,PRIMARY KEY(actor,run));"
                "CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,draft TEXT,body TEXT);"
                "CREATE TABLE IF NOT EXISTS receipts(actor TEXT,run TEXT,revision TEXT,id TEXT,draft TEXT,approval TEXT,operation TEXT UNIQUE)");
    }
    bool allowed{true}, revokeAtSave{}, throwAfterSave{}, badReceipt{}, crashAfterSave{}, crashAfterDraft{}, failReceipt{}, receiptUnavailable{};
    NoteApproval decision{NoteApproval::pending};
    int stageCalls{}, saveCalls{}, selectionCalls{};
    std::stop_source* stopAfterSave{};
    std::atomic<long long>* clockAfterSave{};
    std::latch* entered{};
    std::latch* release{};
    sql::Database db;

    bool selectionCurrent(const NoteIdentity& value, const NodeContext&) override {
        ++selectionCalls;
        return value.actor == "7" && allowed;
    }
    NoteDraft stageDraft(const NoteIdentity& value, const NodeContext&) override {
        ++stageCalls;
        if (entered) { entered->count_down(); release->wait(); }
        require(value.actor == "7" && allowed, "source denied during staging");
        sql::Transaction transaction(db);
        sql::Statement insert(db, "INSERT OR IGNORE INTO drafts VALUES(?,?,?,'draft-1','private source fixture')");
        insert.bind(1,value.actor).bind(2,value.runId).bind(3,value.revision).run();
        const auto result = readDraft(value);
        require(result && result->identity.revision == value.revision, "draft transaction conflict");
        transaction.commit();
        if (crashAfterDraft) std::_Exit(87);
        return *result;
    }
    std::optional<NoteDraft> draft(const NoteIdentity& value, const NodeContext&) override { return readDraft(value); }
    NoteApproval approval(const NoteDraft& value, std::string_view, const NodeContext&) override {
        require(value.identity.actor == "7", "approval ownership");
        return decision;
    }
    NoteReceipt saveOnce(const NoteDraft& value, std::string_view approvalId, const NodeContext& context) override {
        ++saveCalls;
        if (revokeAtSave) allowed = false;
        require(value.identity.actor == "7" && allowed && decision == NoteApproval::approved &&
                !context.stop.stop_requested(), "atomic save guard");
        sql::Transaction transaction(db);
        const auto current = readDraft(value.identity);
        require(current && current->id == value.id && current->identity.revision == value.identity.revision,
                "atomic draft guard");
        sql::Statement previous(db, "SELECT actor,run,revision,id,draft,approval FROM receipts WHERE operation=?");
        previous.bind(1, context.idempotencyKey);
        if (previous.next()) {
            const auto prior = fromRow(previous);
            require(prior.identity.actor == value.identity.actor && prior.identity.runId == value.identity.runId &&
                    prior.identity.revision == value.identity.revision && prior.draftId == value.id && prior.approvalId == approvalId,
                    "idempotency conflict");
            transaction.commit();
            return prior;
        }
        db.exec("INSERT INTO notes SELECT 'note-1',id,body FROM drafts");
        if (failReceipt) throw std::runtime_error("receipt transaction failure");
        sql::Statement insert(db, "INSERT INTO receipts VALUES(?,?,?,'receipt-1',?,?,?)");
        insert.bind(1,value.identity.actor).bind(2,value.identity.runId).bind(3,value.identity.revision)
              .bind(4,value.id).bind(5,approvalId).bind(6,context.idempotencyKey).run();
        transaction.commit();
        if (crashAfterSave) std::_Exit(86);
        if (throwAfterSave) throw std::runtime_error("response lost after commit");
        if (stopAfterSave) stopAfterSave->request_stop();
        if (clockAfterSave) *clockAfterSave += 10000;
        auto result = NoteReceipt{value.identity, "receipt-1", value.id, std::string(approvalId)};
        if (badReceipt) result.identity.actor = "9";
        return result;
    }
    std::optional<NoteReceipt> receipt(const NoteDraft& value, std::string_view approvalId, const NodeContext&) override {
        require(value.identity.actor == "7", "receipt ownership");
        if (receiptUnavailable) throw std::runtime_error("receipt read unavailable");
        sql::Statement query(db, "SELECT r.actor,r.run,r.revision,r.id,r.draft,r.approval FROM receipts r "
                                "JOIN notes n ON n.draft=r.draft WHERE r.actor=? AND r.run=? AND r.approval=?");
        query.bind(1,value.identity.actor).bind(2,value.identity.runId).bind(3,approvalId);
        if (!query.next()) return {};
        return fromRow(query);
    }
    int notes() {
        sql::Statement count(db, "SELECT COUNT(*) FROM notes");
        require(count.next(), "missing note count");
        return static_cast<int>(count.integer(0));
    }
private:
    std::optional<NoteDraft> readDraft(const NoteIdentity& value) {
        sql::Statement query(db, "SELECT actor,run,revision,id FROM drafts WHERE actor=? AND run=?");
        query.bind(1,value.actor).bind(2,value.runId);
        if (!query.next()) return {};
        return NoteDraft{{query.string(0),query.string(1),query.string(2)},query.string(3)};
    }
    static NoteReceipt fromRow(sql::Statement& query) {
        return {{query.string(0),query.string(1),query.string(2)},query.string(3),query.string(4),query.string(5)};
    }
};

std::filesystem::path fixture(const std::filesystem::path& root, const char* name) {
    const auto path = root / name;
    if (!std::filesystem::create_directory(path)) throw std::runtime_error("fixture already exists");
    return path;
}

void approvedReplay(const std::filesystem::path& root) {
    const auto path = fixture(root,"replay");
    {
        nebula::systems::SqliteWorkflowJournal journal(path/"workflow.sqlite");
        Port port(path);
        StudyNoteWorkflow flow(journal,port);
        const auto first=flow.prepare(identity(),options());
        require(first.state==NoteState::awaitingConfirmation && first.draftId=="draft-1", "draft not prepared");
        require(flow.prepare(identity(),options()).draftId==first.draftId && port.stageCalls==1,"draft replay staged twice");
        require(flow.commit(identity(),"approval-1",options()).state==NoteState::awaitingConfirmation && port.notes()==0,"pending approval wrote");
        port.decision=NoteApproval::approved;
        const auto saved=flow.commit(identity(),"approval-1",options());
        require(saved.state==NoteState::succeeded && saved.receiptId=="receipt-1" && port.notes()==1,"approved save failed");
        require(flow.commit(identity(),"approval-1",options()).receiptId==saved.receiptId && port.saveCalls==1,"save replayed");
        bool conflict=false;
        try { flow.commit(identity(),"approval-2",options()); } catch(const std::invalid_argument&) { conflict=true; }
        require(conflict && port.notes()==1 && port.saveCalls==1,"different approval borrowed old result");
        port.db.exec("UPDATE drafts SET id='changed-draft'");
        conflict=false;
        try { flow.commit(identity(),"approval-1",options()); } catch(const std::invalid_argument&) { conflict=true; }
        require(conflict && port.saveCalls==1,"changed draft borrowed old result");
        port.db.exec("UPDATE drafts SET id='draft-1'");
    }
    nebula::systems::SqliteWorkflowJournal journal(path/"workflow.sqlite");
    Port port(path);
    port.decision=NoteApproval::approved;
    StudyNoteWorkflow flow(journal,port);
    require(flow.prepare(identity(),options()).draftId=="draft-1" && port.stageCalls==0,"restart regenerated draft");
    require(flow.commit(identity(),"approval-1",options()).state==NoteState::succeeded && port.saveCalls==0 && port.notes()==1,"restart rewrote note");
}

void liveGuards(const std::filesystem::path& root) {
    const auto path=fixture(root,"live-guards");
    nebula::systems::SqliteWorkflowJournal journal(path/"workflow.sqlite");
    Port port(path);
    StudyNoteWorkflow flow(journal,port);
    flow.prepare(identity(),options());
    port.allowed=false;
    require(flow.prepare(identity(),options()).errorCode=="selection_changed","cached authorization reused");
    require(flow.commit(identity(),"approval-1",options()).errorCode=="selection_changed" && port.notes()==0,"revoked source saved");
    port.allowed=true;
    for (const auto decision : {NoteApproval::rejected,NoteApproval::revoked,NoteApproval::expired}) {
        port.decision=decision;
        require(flow.commit(identity(),"approval-1",options()).errorCode=="approval_denied","invalid approval saved");
    }
    auto other=identity();other.actor="8";
    require(flow.prepare(other,options()).errorCode=="selection_changed","foreign owner prepared");
    auto changed=identity();changed.revision=std::string(64,'b');
    bool conflict=false;
    try { flow.prepare(changed,options()); } catch(const std::invalid_argument&) { conflict=true; }
    require(conflict && port.stageCalls==1 && port.notes()==0,"revision conflict replayed");
    std::stop_source stop;stop.request_stop();auto opts=options();opts.stop=stop.get_token();
    const auto calls=port.selectionCalls;
    require(flow.prepare(identity(),opts).state==NoteState::cancelled && port.selectionCalls==calls,"pre-aborted selection ran");
    auto invalid=identity();invalid.runId=std::string(49,'x');
    conflict=false;
    try { flow.prepare(invalid,options()); } catch(const std::invalid_argument&) { conflict=true; }
    require(conflict,"oversize identity allowed");
}

void uncertain(const std::filesystem::path& root,const char* name,int fault) {
    const auto path=fixture(root,name);
    nebula::systems::SqliteWorkflowJournal journal(path/"workflow.sqlite");
    Port port(path);StudyNoteWorkflow flow(journal,port);
    flow.prepare(identity(),options());port.decision=NoteApproval::approved;
    std::stop_source stop;std::atomic<long long> clock{0};auto opts=options();
    if(fault==0)port.throwAfterSave=true;
    if(fault==1)port.badReceipt=true;
    if(fault==2){port.stopAfterSave=&stop;opts.stop=stop.get_token();}
    if(fault==3){port.clockAfterSave=&clock;opts.now=[&]{return Clock::time_point{}+Milliseconds{clock.load()};};}
    if(fault==4)port.failReceipt=true;
    if(fault==5)port.revokeAtSave=true;
    if(fault==6)port.receiptUnavailable=true;
    const auto saved=flow.commit(identity(),"approval-1",opts);
    require(saved.state==NoteState::needsReconciliation && port.saveCalls==1,"unknown effect reported as ordinary failure");
    port.throwAfterSave=false;port.badReceipt=false;port.stopAfterSave=nullptr;port.clockAfterSave=nullptr;
    port.failReceipt=false;port.revokeAtSave=false;port.allowed=true;
    if(fault==6) require(flow.reconcile(identity(),"approval-1",options()).errorCode=="receipt_unavailable","receipt read failure invented success");
    port.receiptUnavailable=false;
    const auto again=flow.commit(identity(),"approval-1",options());
    const auto checkpoint=journal.node("note-run.save","save.approval-1");
    // A late cancellation can race with a fully persisted success. Reading and
    // verifying that receipt is safe; invoking the business write again is not.
    require(port.saveCalls==1 && (checkpoint.result ?
        again.state==NoteState::succeeded && again.receiptId=="receipt-1" :
        again.state==NoteState::needsReconciliation),"unknown write repeated");
    if(!checkpoint.result) {
        port.allowed=false;
        require(flow.commit(identity(),"approval-1",options()).state==NoteState::needsReconciliation && port.saveCalls==1,
                "revocation hid an unresolved write");
        port.allowed=true;
    }
    const auto reconciled=flow.reconcile(identity(),"approval-1",options());
    if(fault==4 || fault==5) {
        require(reconciled.state==NoteState::needsReconciliation && reconciled.errorCode=="receipt_not_observed" && port.notes()==0,"missing receipt invented success");
    } else {
        require(reconciled.state==NoteState::succeeded && reconciled.receiptId=="receipt-1" && port.notes()==1,"verified receipt not reconciled");
        require(flow.commit(identity(),"approval-1",options()).receiptId==reconciled.receiptId && port.saveCalls==1,"reconciled effect repeated");
    }
}

void journalAdmission(const std::filesystem::path& root) {
    const auto path=fixture(root,"admission");
    nebula::systems::SqliteWorkflowJournal journal(path/"workflow.sqlite");
    Port first(path);std::latch entered(1),release(1);
    first.entered=&entered;first.release=&release;
    StudyNoteWorkflow one(journal,first),two(journal,first);
    std::atomic<bool> succeeded{false};
    std::jthread running([&]{succeeded=one.prepare(identity(),options()).state==NoteState::awaitingConfirmation;});
    entered.wait();bool refused=false;
    try { two.prepare(identity(),options()); } catch(const std::runtime_error&) { refused=true; }
    release.count_down();running.join();
    require(refused && succeeded && first.stageCalls==1,"journal admission bypassed");
}
}

int main(int argc,char* argv[]) {
    try {
        if(argc!=3)return 2;
        const std::string_view mode=argv[1];const std::filesystem::path root=argv[2];
        if(mode=="contracts") {
            approvedReplay(root);liveGuards(root);journalAdmission(root);
            uncertain(root,"response-lost",0);uncertain(root,"bad-receipt",1);
            uncertain(root,"cancel-after-save",2);uncertain(root,"deadline-after-save",3);
            uncertain(root,"receipt-rollback",4);uncertain(root,"revoke-at-save",5);
            uncertain(root,"receipt-unavailable",6);
            std::cout<<"{\"passed\":true,\"groups\":10,\"syntheticOnly\":true}\n";
            return 0;
        }
        nebula::systems::SqliteWorkflowJournal journal(root/"workflow.sqlite");
        Port port(root);StudyNoteWorkflow flow(journal,port);port.decision=NoteApproval::approved;
        if(mode=="crash-draft") {
            port.crashAfterDraft=true;flow.prepare(identity(),options());return 3;
        }
        if(mode=="resume-draft") {
            require(flow.prepare(identity(),options()).draftId=="draft-1" && port.stageCalls==1 && port.notes()==0,"draft recovery failed");
            std::cout<<"{\"passed\":true,\"notes\":0,\"syntheticOnly\":true}\n";return 0;
        }
        if(mode=="crash") {
            require(flow.prepare(identity(),options()).state==NoteState::awaitingConfirmation,"process draft");
            port.crashAfterSave=true;
            flow.commit(identity(),"approval-1",options());return 3;
        }
        if(mode=="resume") {
            require(flow.commit(identity(),"approval-1",options()).state==NoteState::needsReconciliation && port.notes()==1 && port.saveCalls==0,"process replayed uncertain write");
        } else if(mode=="reconcile") {
            require(flow.reconcile(identity(),"approval-1",options()).state==NoteState::succeeded,"process receipt not reconciled");
            require(flow.commit(identity(),"approval-1",options()).receiptId=="receipt-1" && port.notes()==1 && port.saveCalls==0,"process replay after reconcile");
        } else if(mode=="settled") {
            require(flow.commit(identity(),"approval-1",options()).receiptId=="receipt-1" && port.notes()==1 && port.saveCalls==0,"settled process replay");
        } else return 2;
        std::cout<<"{\"passed\":true,\"notes\":1,\"writeCalls\":0,\"syntheticOnly\":true}\n";return 0;
    } catch(const std::exception& error) { std::cerr<<error.what()<<'\n';return 1; }
}
