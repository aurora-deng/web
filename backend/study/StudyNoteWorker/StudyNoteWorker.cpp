#include "backend/study/StudyNoteWorkflow/StudyNoteWorkflow.h"
#include "backend/systems/SqliteWorkflowJournal/SqliteWorkflowJournal.h"
#include "backend/application/modules/shared/transport/FlatJson/FlatJson.h"

#include <charconv>
#include <iostream>
#include <mutex>

namespace {
using namespace nebula::study;
using namespace nebula::workflow;
namespace json = webserver::phase11::transport;
using Packet = json::FlatStringObject;
std::mutex wire;

std::string line() {
    std::string value;
    for (char c; std::cin.get(c);) {
        if (c == '\n') return value;
        if (value.size() >= 8192) throw std::runtime_error("protocol_limit");
        value.push_back(c);
    }
    throw std::runtime_error("protocol_closed");
}
void send(const Packet& packet) {
    std::cout << '{'; bool comma = false;
    for (const auto& [key, value] : packet) {
        if (comma) std::cout << ',';
        comma = true;
        std::cout << json::quoteJson(key) << ':' << json::quoteJson(value);
    }
    std::cout << "}\n" << std::flush;
}
std::string state(NoteState value) {
    switch (value) {
        case NoteState::awaitingConfirmation: return "awaiting_confirmation";
        case NoteState::succeeded: return "succeeded";
        case NoteState::failed: return "failed";
        case NoteState::cancelled: return "cancelled";
        default: return "needs_reconciliation";
    }
}

class Port final : public NoteWorkflowPort {
public:
    Packet call(std::string method, const NoteIdentity& identity, const NodeContext& context,
                std::string_view draft = {}, std::string_view approval = {}) {
        std::lock_guard lock(wire);
        const auto seq = std::to_string(++sequence_);
        const auto remaining = std::chrono::duration_cast<Milliseconds>(context.deadline - Clock::now()).count();
        if (remaining <= 0 || context.stop.stop_requested()) throw std::runtime_error("port_expired");
        send({{"type","port"},{"seq",seq},{"method",std::move(method)},
              {"actor",identity.actor},{"run",identity.runId},{"revision",identity.revision},
              {"draft",std::string(draft)},{"approval",std::string(approval)},
              {"key",std::string(context.idempotencyKey)},{"remainingMs",std::to_string(remaining)}});
        auto reply = json::parseFlatStringObject(line());
        if (reply.size() != 9 || reply.at("seq") != seq ||
            (reply.at("status") != "ok" && reply.at("status") != "missing")) throw std::runtime_error("port_rejected");
        return reply;
    }
    static NoteDraft draftValue(const Packet& p) {
        return {{p.at("actor"),p.at("run"),p.at("revision")},p.at("draft")};
    }
    static NoteReceipt receiptValue(const Packet& p) {
        return {{p.at("actor"),p.at("run"),p.at("revision")},p.at("receipt"),p.at("draft"),p.at("approval")};
    }
    bool selectionCurrent(const NoteIdentity& i, const NodeContext& c) override {
        return call("selection",i,c).at("decision") == "current";
    }
    NoteDraft stageDraft(const NoteIdentity& i, const NodeContext& c) override { return draftValue(call("stage",i,c)); }
    std::optional<NoteDraft> draft(const NoteIdentity& i, const NodeContext& c) override {
        const auto p = call("draft",i,c); return p.at("status") == "missing" ? std::nullopt : std::optional{draftValue(p)};
    }
    NoteApproval approval(const NoteDraft& d, std::string_view a, const NodeContext& c) override {
        const auto value=call("approval",d.identity,c,d.id,a).at("decision");
        if(value=="approved")return NoteApproval::approved;
        if(value=="rejected")return NoteApproval::rejected;
        if(value=="revoked")return NoteApproval::revoked;
        if(value=="expired")return NoteApproval::expired;
        if(value=="pending")return NoteApproval::pending;
        throw std::runtime_error("invalid_approval");
    }
    NoteReceipt saveOnce(const NoteDraft& d, std::string_view a, const NodeContext& c) override {
        return receiptValue(call("save",d.identity,c,d.id,a));
    }
    std::optional<NoteReceipt> receipt(const NoteDraft& d, std::string_view a, const NodeContext& c) override {
        const auto p=call("receipt",d.identity,c,d.id,a);
        return p.at("status")=="missing" ? std::nullopt : std::optional{receiptValue(p)};
    }
private:
    unsigned sequence_{};
};
}

int main(int argc, char* argv[]) {
    std::string mode;
    try {
        if(argc!=2 || std::string_view(argv[1])!="--stdio")return 2;
        const auto input=json::parseFlatStringObject(line());
        if(input.size()!=9 || input.at("version")!="1")throw std::runtime_error("invalid_initial_packet");
        mode=input.at("mode");
        if(mode!="prepare" && mode!="commit" && mode!="reconcile")throw std::runtime_error("invalid_mode");
        int milliseconds{};const auto& raw=input.at("budgetMs");
        const auto parsed=std::from_chars(raw.data(),raw.data()+raw.size(),milliseconds);
        if(parsed.ec!=std::errc{} || parsed.ptr!=raw.data()+raw.size() || milliseconds<100 || milliseconds>10000)
            throw std::runtime_error("invalid_budget");
        const NoteIdentity identity{input.at("actor"),input.at("run"),input.at("revision")};
        std::u8string unicode;
        for(unsigned char byte:input.at("journal"))unicode.push_back(static_cast<char8_t>(byte));
        const std::filesystem::path path{unicode};
        if(!path.is_absolute() || std::filesystem::is_symlink(path))throw std::runtime_error("invalid_journal");
        nebula::systems::SqliteWorkflowJournal journal(path,{}, {1024,16*1024*1024});
        Port port;StudyNoteWorkflow flow(journal,port);
        RunOptions options{.runId=identity.runId,.timeout=Milliseconds{milliseconds}};
        options.traceId=input.at("trace");
        // The journal correlates successive attempts within each durable phase.
        options.onEvent=[](const Event& e) {
            std::lock_guard lock(wire);
            send({{"type","event"},{"workflow",std::string(e.workflow)},{"run",std::string(e.runId)},
                  {"trace",std::string(e.traceId)},{"node",std::string(e.nodeId)},
                  {"state",std::string(stateName(e.state))},{"attempt",std::to_string(e.attempt)}});
        };
        const auto result=mode=="prepare" ? flow.prepare(identity,options) :
            mode=="commit" ? flow.commit(identity,input.at("approval"),options) :
            flow.reconcile(identity,input.at("approval"),options);
        send({{"type","result"},{"state",state(result.state)},{"draft",result.draftId},
              {"receipt",result.receiptId},{"error",result.errorCode}});
        return 0;
    } catch(...) {
        send({{"type","result"},{"state",mode=="prepare"?"failed":"needs_reconciliation"},
              {"draft",""},{"receipt",""},{"error","unavailable"}});
        return 1;
    }
}
