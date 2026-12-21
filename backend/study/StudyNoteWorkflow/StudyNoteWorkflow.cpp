#include "StudyNoteWorkflow.h"

#include <algorithm>
#include <stdexcept>
#include <utility>

namespace nebula::study {
namespace {
using namespace workflow;

bool same(const NoteIdentity& a, const NoteIdentity& b) {
    return a.actor == b.actor && a.runId == b.runId && a.revision == b.revision;
}
bool opaque(std::string_view value) { return validIdentifier(value, 64); }
void checked(const NoteIdentity& value, const RunOptions& options) {
    if (value.actor.empty() || value.actor.size() > 20 || value.actor.front() == '0' ||
        !std::ranges::all_of(value.actor, [](char c) { return c >= '0' && c <= '9'; }) ||
        !validIdentifier(value.runId, 48) || value.revision.size() != 64 ||
        !std::ranges::all_of(value.revision, [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); }) ||
        (!options.runId.empty() && options.runId != value.runId) ||
        options.timeout < Milliseconds{1} || options.timeout > Milliseconds{30000}) {
        throw std::invalid_argument("invalid study workflow identity or deadline");
    }
}

struct Preflight {
    const RunOptions& options;
    Clock::time_point deadline;
    Clock::time_point now() const { return options.now ? options.now() : Clock::now(); }
    bool active() const { return !options.stop.stop_requested() && now() < deadline; }
    NodeContext context(const NoteIdentity& identity) const {
        return {identity.runId, options.traceId, {}, 1, deadline, options.stop, {}};
    }
};

NoteResult refused(std::string code, bool cancelled = false) {
    NoteResult result;
    result.state = cancelled ? NoteState::cancelled : NoteState::failed;
    result.errorCode = std::move(code);
    return result;
}
NoteResult stopped(const Preflight& preflight) {
    return refused(preflight.options.stop.stop_requested() ? "cancelled" : "deadline_exceeded",
                   preflight.options.stop.stop_requested());
}
Preflight budget(const RunOptions& options) {
    return {options, (options.now ? options.now() : Clock::now()) + options.timeout};
}
RunOptions phaseOptions(const NoteIdentity& identity, std::string_view phase,
                        const Preflight& preflight) {
    auto options = preflight.options;
    options.runId = identity.runId + "." + std::string(phase);
    options.timeout = std::max(Milliseconds{1}, std::chrono::duration_cast<Milliseconds>(preflight.deadline - preflight.now()));
    return options;
}
bool checkedDraft(const NoteDraft& draft, const NoteIdentity& identity) {
    return same(draft.identity, identity) && opaque(draft.id);
}
bool checkedReceipt(const NoteReceipt& receipt, const NoteDraft& draft, std::string_view approval) {
    return same(receipt.identity, draft.identity) && opaque(receipt.id) &&
           receipt.draftId == draft.id && receipt.approvalId == approval;
}
NoteResult outcome(RunResult execution, NoteState success) {
    NoteResult result;
    result.state = execution.state == State::success ? success :
        execution.state == State::cancelled ? NoteState::cancelled : NoteState::failed;
    for (const auto& node : execution.nodes) {
        if (node.errorCode == "requires_reconciliation" || node.errorCode == "checkpoint_outcome_unknown" ||
            node.errorCode == "checkpoint_stopped" || node.errorCode == "output_too_large") {
            result.state = NoteState::needsReconciliation;
        }
        if (result.errorCode.empty() && !node.errorCode.empty()) result.errorCode = node.errorCode;
    }
    result.execution = std::move(execution);
    return result;
}

} // namespace

StudyNoteWorkflow::StudyNoteWorkflow(WorkflowJournal& journal, NoteWorkflowPort& port)
    : journal_(journal), durable_(journal, 1), port_(port) {}

NoteResult StudyNoteWorkflow::prepare(const NoteIdentity& identity, RunOptions options) {
    checked(identity, options);
    const auto preflight = budget(options);
    if (!preflight.active()) return stopped(preflight);
    // Durable read checkpoints cannot stand in for today's permission checks.
    if (!port_.selectionCurrent(identity, preflight.context(identity))) return refused("selection_changed");
    if (!preflight.active()) return stopped(preflight);
    Node stage{"stage_draft", {}, [&](const NodeContext& context) {
        const auto draft = port_.stageDraft(identity, context);
        if (!checkedDraft(draft, identity)) return WorkResult{WorkStatus::failure, {}, "draft_identity_mismatch"};
        return WorkResult{WorkStatus::success, draft.id, {}};
    }, Effect::idempotent, Milliseconds{5000}, 3};
    auto result = outcome(durable_.run(WorkflowGraph("study.note.draft." + identity.actor, {std::move(stage)}),
                                      identity.revision, phaseOptions(identity, "draft", preflight)),
                          NoteState::awaitingConfirmation);
    if (result.state != NoteState::awaitingConfirmation) return result;
    if (!preflight.active()) return stopped(preflight);
    const auto draft = port_.draft(identity, preflight.context(identity));
    if (!preflight.active()) return stopped(preflight);
    if (!draft || !checkedDraft(*draft, identity) || result.execution.nodes.front().value != draft->id)
        return refused("draft_identity_mismatch");
    result.draftId = draft->id;
    return result;
}

NoteResult StudyNoteWorkflow::commit(const NoteIdentity& identity, std::string_view approvalId, RunOptions options) {
    checked(identity, options);
    if (!opaque(approvalId)) throw std::invalid_argument("invalid approval identity");
    const auto preflight = budget(options);
    if (!preflight.active()) return stopped(preflight);
    const auto draft = port_.draft(identity, preflight.context(identity));
    if (!preflight.active()) return stopped(preflight);
    if (!draft || !checkedDraft(*draft, identity)) return refused("draft_identity_mismatch");
    const auto bindingId = "draft." + draft->id, saveId = "save." + std::string(approvalId);
    const auto prior = journal_.node(identity.runId + ".save", saveId);
    if (prior.attempts && !prior.result) {
        NoteResult result;
        result.state = NoteState::needsReconciliation;
        result.draftId = draft->id;
        result.errorCode = "requires_reconciliation";
        return result;
    }
    if (!port_.selectionCurrent(identity, preflight.context(identity))) return refused("selection_changed");
    if (!preflight.active()) return stopped(preflight);
    const auto decision = port_.approval(*draft, approvalId, preflight.context(identity));
    if (!preflight.active()) return stopped(preflight);
    if (decision == NoteApproval::pending) {
        NoteResult result;
        result.state = NoteState::awaitingConfirmation;
        result.draftId = draft->id;
        return result;
    }
    if (decision != NoteApproval::approved) return refused("approval_denied");
    Node binding{bindingId, {}, [&](const NodeContext&) { return WorkResult{WorkStatus::success, draft->id, {}}; }};
    Node save{saveId, {bindingId}, [&](const NodeContext& context) {
        const auto receipt = port_.saveOnce(*draft, approvalId, context);
        // The business write may already have happened. Invalid/missing receipt
        // is uncertain, never a retryable failure or a second call to saveOnce.
        if (!checkedReceipt(receipt, *draft, approvalId)) return WorkResult{WorkStatus::uncertain, {}, "receipt_identity_mismatch"};
        return WorkResult{WorkStatus::success, receipt.id, {}};
    }, Effect::external, Milliseconds{5000}, 1};
    auto result = outcome(durable_.run(WorkflowGraph("study.note.save." + identity.actor, {std::move(binding), std::move(save)}),
                                      identity.revision, phaseOptions(identity, "save", preflight)), NoteState::succeeded);
    result.draftId = draft->id;
    const auto checkpoint = journal_.node(identity.runId + ".save", saveId);
    if (checkpoint.attempts && (!checkpoint.result || !preflight.active())) result.state = NoteState::needsReconciliation;
    if (result.state == NoteState::succeeded) {
        if (!preflight.active()) { result.state = NoteState::needsReconciliation; result.errorCode = "receipt_check_expired"; return result; }
        std::optional<NoteReceipt> receipt;
        try { receipt = port_.receipt(*draft, approvalId, preflight.context(identity)); }
        catch (...) { result.state = NoteState::needsReconciliation; result.errorCode = "receipt_unavailable"; return result; }
        if (!preflight.active() || !receipt || !checkedReceipt(*receipt, *draft, approvalId) ||
            !checkpoint.result || receipt->id != checkpoint.result->value) {
            result.state = NoteState::needsReconciliation;
            result.errorCode = "receipt_identity_mismatch";
        } else result.receiptId = receipt->id;
    }
    return result;
}

NoteResult StudyNoteWorkflow::reconcile(const NoteIdentity& identity, std::string_view approvalId, RunOptions options) {
    checked(identity, options);
    if (!opaque(approvalId)) throw std::invalid_argument("invalid approval identity");
    const auto preflight = budget(options);
    if (!preflight.active()) return stopped(preflight);
    const auto draft = port_.draft(identity, preflight.context(identity));
    if (!preflight.active()) return stopped(preflight);
    if (!draft || !checkedDraft(*draft, identity)) return refused("draft_identity_mismatch");
    const auto binding = journal_.node(identity.runId + ".save", "draft." + draft->id);
    if (!binding.result || binding.result->status != WorkStatus::success || binding.result->value != draft->id)
        return refused("draft_identity_mismatch");
    NoteResult result;
    result.state = NoteState::needsReconciliation;
    result.draftId = draft->id;
    std::optional<NoteReceipt> receipt;
    try { receipt = port_.receipt(*draft, approvalId, preflight.context(identity)); }
    catch (...) { result.errorCode = "receipt_unavailable"; return result; }
    if (!preflight.active()) return stopped(preflight);
    if (!receipt) { result.errorCode = "receipt_not_observed"; return result; }
    if (!checkedReceipt(*receipt, *draft, approvalId)) { result.errorCode = "receipt_identity_mismatch"; return result; }
    const auto saveId = "save." + std::string(approvalId);
    const auto saved = journal_.node(identity.runId + ".save", saveId);
    if (!preflight.active()) return stopped(preflight);
    if (saved.result) {
        if (saved.result->status != WorkStatus::success || saved.result->value != receipt->id) {
            result.errorCode = "receipt_checkpoint_conflict";
            return result;
        }
    } else durable_.reconcile(identity.runId + ".save", saveId, {WorkStatus::success, receipt->id, {}});
    result.state = NoteState::succeeded;
    result.receiptId = receipt->id;
    return result;
}

} // namespace nebula::study
