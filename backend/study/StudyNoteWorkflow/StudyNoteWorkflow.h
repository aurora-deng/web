#pragma once

#include "backend/workflow/DurableWorkflow/DurableWorkflow.h"

#include <optional>

namespace nebula::study {

// revision is computed by the trusted business adapter from the immutable
// selection, source versions and draft parameters, never accepted from a model.
struct NoteIdentity {
    std::string actor, runId, revision;
};

struct NoteDraft {
    NoteIdentity identity;
    std::string id;
};

struct NoteReceipt {
    NoteIdentity identity;
    std::string id, draftId, approvalId;
};

enum class NoteApproval { pending, approved, rejected, revoked, expired };
enum class NoteState { awaitingConfirmation, succeeded, failed, cancelled, needsReconciliation };

// Business ownership, live source permission/version checks and the existing
// approval ledger stay behind this port. No text, credentials, SQL or paths
// are stored in the workflow journal or exported by this application.
class NoteWorkflowPort {
public:
    virtual ~NoteWorkflowPort() = default;
    virtual bool selectionCurrent(const NoteIdentity&, const workflow::NodeContext&) = 0;
    virtual NoteDraft stageDraft(const NoteIdentity&, const workflow::NodeContext&) = 0;
    virtual std::optional<NoteDraft> draft(const NoteIdentity&, const workflow::NodeContext&) = 0;
    virtual NoteApproval approval(const NoteDraft&, std::string_view approvalId,
                                  const workflow::NodeContext&) = 0;
    // Must atomically recheck ownership, selection, exact draft and approval,
    // then save the note and its receipt in the same business transaction.
    // A repeated stable operation key returns that exact receipt or conflicts.
    virtual NoteReceipt saveOnce(const NoteDraft&, std::string_view approvalId,
                                 const workflow::NodeContext&) = 0;
    // Read an existing business receipt only; absence is not proof of failure.
    virtual std::optional<NoteReceipt> receipt(const NoteDraft&, std::string_view approvalId,
                                              const workflow::NodeContext&) = 0;
};

struct NoteResult {
    NoteState state{NoteState::failed};
    std::string draftId, receiptId, errorCode;
    workflow::RunResult execution;
};

class StudyNoteWorkflow final {
public:
    StudyNoteWorkflow(workflow::WorkflowJournal&, NoteWorkflowPort&);
    NoteResult prepare(const NoteIdentity&, workflow::RunOptions);
    NoteResult commit(const NoteIdentity&, std::string_view approvalId, workflow::RunOptions);
    // An explicit authenticated reconciliation action. Never a startup replay.
    NoteResult reconcile(const NoteIdentity&, std::string_view approvalId, workflow::RunOptions);
private:
    workflow::WorkflowJournal& journal_;
    workflow::DurableWorkflow durable_;
    NoteWorkflowPort& port_;
};

} // namespace nebula::study
