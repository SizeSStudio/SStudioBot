--------------------------- MODULE TaskLifecycle ---------------------------
(*
 * Formal TLA+ Specification of UnTread Distributed Task Engine & Node Session
 * Models: hub/src/tasks/{engine,engine-session,engine-events,engine-finish}.ts
 *       + node/src/sessions.ts
 *
 * BugMode values:
 *   "fixed" : All 7 verified state-machine fixes enabled (must pass TLC with 0 errors)
 *   "bug01" : openTaskSession ignores cancelTask during in-flight POST /node/v1/sessions
 *   "bug02" : sendTaskTurn catch rolls back status without AND status='running' guard
 *   "bug03" : cleanupTaskWorktree allows concurrent re-entry while wtState = 'deleting'
 *   "bug04" : quota resume sets status='done' before sendTaskTurn; failure rolls back to 'done'
 *   "bug05a": handleNodeReconcile overrides nodeSess='idle' with was='waiting'
 *   "bug05b": handleNodeReconcile runs while sendTaskTurn is in-flight, prematurely marking unexecuted turn 'done'!
 *   "bug06" : deliverApprovalAnswer / steer overwrites status using stale pre-await snapshot
 *   "bug07" : node/src/sessions.ts startTurn throw leaves s.state='running'; stale reject leaves 'waiting'
 *)
EXTENDS Naturals, TLC

CONSTANT BugMode

VARIABLES
  taskStatus,        \* "queued" | "running" | "waiting" | "waiting_node" | "done" | "interrupted" | "cancelled"
  wasCancelled,      \* BOOLEAN: monotonic latch set once cancelTask executes
  sessionRef,        \* "none" | "ref1"
  procState,         \* "none" | "live" | "released"
  wtState,           \* "none" | "in_use" | "kept" | "deleting" | "deleted"
  nodeOnline,        \* BOOLEAN
  nodeSess,          \* "none" | "running" | "waiting" | "idle" | "released"
  nodeLive,          \* BOOLEAN
  nodePendingPerm,   \* BOOLEAN
  openInFlight,      \* BOOLEAN
  turnInFlight,      \* "none" | "normal" | "quota"
  cleanupInFlight,   \* 0..2
  cleanup1Saved,     \* "none" | "kept" | "deleting"
  cleanup2Saved,     \* "none" | "kept" | "deleting"
  permInFlight,      \* "none" | "waiting_snap"
  quotaFailed,       \* BOOLEAN
  nodeTurnFailed,    \* BOOLEAN
  stalePermRejected  \* BOOLEAN

vars == <<taskStatus, wasCancelled, sessionRef, procState, wtState,
          nodeOnline, nodeSess, nodeLive, nodePendingPerm,
          openInFlight, turnInFlight, cleanupInFlight, cleanup1Saved, cleanup2Saved,
          permInFlight, quotaFailed, nodeTurnFailed, stalePermRejected>>

TypeOK ==
  /\ taskStatus \in {"queued", "running", "waiting", "waiting_node", "done", "interrupted", "cancelled"}
  /\ wasCancelled \in BOOLEAN
  /\ sessionRef \in {"none", "ref1"}
  /\ procState \in {"none", "live", "released"}
  /\ wtState \in {"none", "in_use", "kept", "deleting", "deleted"}
  /\ nodeOnline \in BOOLEAN
  /\ nodeSess \in {"none", "running", "waiting", "idle", "released"}
  /\ nodeLive \in BOOLEAN
  /\ nodePendingPerm \in BOOLEAN
  /\ openInFlight \in BOOLEAN
  /\ turnInFlight \in {"none", "normal", "quota"}
  /\ cleanupInFlight \in 0..2
  /\ cleanup1Saved \in {"none", "kept", "deleting"}
  /\ cleanup2Saved \in {"none", "kept", "deleting"}
  /\ permInFlight \in {"none", "waiting_snap"}
  /\ quotaFailed \in BOOLEAN
  /\ nodeTurnFailed \in BOOLEAN
  /\ stalePermRejected \in BOOLEAN

Init ==
  /\ taskStatus = "queued"
  /\ wasCancelled = FALSE
  /\ sessionRef = "none"
  /\ procState = "none"
  /\ wtState = "none"
  /\ nodeOnline = TRUE
  /\ nodeSess = "none"
  /\ nodeLive = FALSE
  /\ nodePendingPerm = FALSE
  /\ openInFlight = FALSE
  /\ turnInFlight = "none"
  /\ cleanupInFlight = 0
  /\ cleanup1Saved = "none"
  /\ cleanup2Saved = "none"
  /\ permInFlight = "none"
  /\ quotaFailed = FALSE
  /\ nodeTurnFailed = FALSE
  /\ stalePermRejected = FALSE

\* ── 1. openTaskSession (engine-session.ts:215-285) ──────────────────────────
StartOpenSession ==
  /\ taskStatus = "queued"
  /\ nodeOnline
  /\ ~openInFlight
  /\ taskStatus' = "running"
  /\ openInFlight' = TRUE
  /\ UNCHANGED <<wasCancelled, sessionRef, procState, wtState, nodeOnline,
                 nodeSess, nodeLive, nodePendingPerm, turnInFlight,
                 cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                 quotaFailed, nodeTurnFailed, stalePermRejected>>

FinishOpenSessionOk ==
  /\ openInFlight
  /\ openInFlight' = FALSE
  /\ IF BugMode = "bug01"
     THEN \* Buggy: ignores taskStatus='cancelled' after await POST /node/v1/sessions
       /\ sessionRef' = "ref1"
       /\ procState' = "live"
       /\ wtState' = "in_use"
       /\ nodeSess' = "running"
       /\ nodeLive' = TRUE
       /\ UNCHANGED <<taskStatus, wasCancelled, nodeOnline, nodePendingPerm, turnInFlight,
                      cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                      quotaFailed, nodeTurnFailed, stalePermRejected>>
     ELSE \* Fixed: re-check tasks.status in DB tx; if cancelled, tear down node session & mark wt kept
       IF taskStatus = "cancelled"
       THEN
         /\ sessionRef' = "ref1"
         /\ procState' = "released"
         /\ wtState' = "kept"
         /\ nodeSess' = "idle"
         /\ nodeLive' = FALSE
         /\ UNCHANGED <<taskStatus, wasCancelled, nodeOnline, nodePendingPerm, turnInFlight,
                        cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                        quotaFailed, nodeTurnFailed, stalePermRejected>>
       ELSE
         /\ sessionRef' = "ref1"
         /\ procState' = "live"
         /\ wtState' = "in_use"
         /\ nodeSess' = "running"
         /\ nodeLive' = TRUE
         /\ UNCHANGED <<taskStatus, wasCancelled, nodeOnline, nodePendingPerm, turnInFlight,
                        cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                        quotaFailed, nodeTurnFailed, stalePermRejected>>

\* ── 2. cancelTask (engine-finish.ts:113-131) ────────────────────────────────
CancelTask ==
  /\ taskStatus \in {"queued", "running", "waiting", "waiting_node"}
  /\ taskStatus' = "cancelled"
  /\ wasCancelled' = TRUE
  /\ IF sessionRef = "ref1" /\ procState = "live"
     THEN /\ procState' = "released"
          /\ nodeLive' = FALSE
          /\ nodeSess' = IF nodeSess \in {"running", "waiting"} THEN "idle" ELSE nodeSess
          /\ nodePendingPerm' = FALSE
          /\ wtState' = IF wtState = "in_use" THEN "kept" ELSE wtState
     ELSE /\ UNCHANGED <<procState, nodeLive, nodeSess, nodePendingPerm, wtState>>
  /\ UNCHANGED <<sessionRef, nodeOnline, openInFlight, turnInFlight,
                 cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                 quotaFailed, nodeTurnFailed, stalePermRejected>>

\* ── 3. Node turn completes -> idle / done ───────────────────────────────────
NodeTurnFinish ==
  /\ nodeLive
  /\ nodeSess = "running"
  /\ ~nodeTurnFailed
  /\ nodeSess' = "idle"
  /\ nodePendingPerm' = FALSE
  /\ IF ~wasCancelled /\ taskStatus \in {"running", "waiting"}
     THEN /\ taskStatus' = "done"
          /\ wtState' = IF wtState = "in_use" THEN "kept" ELSE wtState
     ELSE UNCHANGED <<taskStatus, wtState>>
  /\ UNCHANGED <<wasCancelled, sessionRef, procState, nodeOnline, nodeLive,
                 openInFlight, turnInFlight, cleanupInFlight, cleanup1Saved, cleanup2Saved,
                 permInFlight, quotaFailed, nodeTurnFailed, stalePermRejected>>

\* ── 4. sendTaskTurn & quota resume (engine-session.ts:305-329, 365-368; engine-finish.ts:249-253) ─
StartNormalTurn ==
  /\ taskStatus = "done"
  /\ sessionRef = "ref1"
  /\ nodeOnline
  /\ turnInFlight = "none"
  /\ ~openInFlight
  /\ taskStatus' = "running"
  /\ turnInFlight' = "normal"
  /\ UNCHANGED <<wasCancelled, sessionRef, procState, wtState, nodeOnline,
                 nodeSess, nodeLive, nodePendingPerm, openInFlight,
                 cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                 quotaFailed, nodeTurnFailed, stalePermRejected>>

StartQuotaResume ==
  /\ taskStatus = "waiting_node"
  /\ sessionRef = "ref1"
  /\ nodeOnline
  /\ turnInFlight = "none"
  /\ ~openInFlight
  /\ IF BugMode = "bug04"
     THEN \* Buggy: engine-finish.ts:250 sets status='done' BEFORE calling sendTaskTurn
       /\ taskStatus' = "running"
       /\ turnInFlight' = "quota"
     ELSE \* Fixed: passes explicit rollback status 'interrupted' (not 'done')
       /\ taskStatus' = "running"
       /\ turnInFlight' = "quota"
  /\ UNCHANGED <<wasCancelled, sessionRef, procState, wtState, nodeOnline,
                 nodeSess, nodeLive, nodePendingPerm, openInFlight,
                 cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                 quotaFailed, nodeTurnFailed, stalePermRejected>>

FinishTurnFail ==
  /\ turnInFlight \in {"normal", "quota"}
  /\ turnInFlight' = "none"
  /\ IF turnInFlight = "quota"
     THEN /\ quotaFailed' = TRUE
          /\ IF BugMode = "bug04"
             THEN taskStatus' = "done" \* Buggy: rolled back to pre-set 'done'!
             ELSE IF taskStatus = "running"
                  THEN taskStatus' = "interrupted"
                  ELSE UNCHANGED taskStatus
     ELSE /\ UNCHANGED quotaFailed
          /\ IF BugMode = "bug02"
             THEN taskStatus' = "done" \* Buggy: unconditional rollback resurrects cancelled task!
             ELSE IF taskStatus = "running"
                  THEN taskStatus' = "done"
                  ELSE UNCHANGED taskStatus
  /\ UNCHANGED <<wasCancelled, sessionRef, procState, wtState, nodeOnline,
                 nodeSess, nodeLive, nodePendingPerm, openInFlight,
                 cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                 nodeTurnFailed, stalePermRejected>>

\* ── 5. Node permission request & stale auto-reject + deliverApprovalAnswer / steer (BUG-06 & BUG-07) ─
NodeRaisePermission ==
  /\ nodeLive
  /\ nodeSess = "running"
  /\ ~nodePendingPerm
  /\ ~nodeTurnFailed
  /\ nodeSess' = "waiting"
  /\ nodePendingPerm' = TRUE
  /\ IF taskStatus = "running" THEN taskStatus' = "waiting" ELSE UNCHANGED taskStatus
  /\ UNCHANGED <<wasCancelled, sessionRef, procState, wtState, nodeOnline, nodeLive,
                 openInFlight, turnInFlight, cleanupInFlight, cleanup1Saved, cleanup2Saved,
                 permInFlight, quotaFailed, nodeTurnFailed, stalePermRejected>>

StartDeliverPermOrSteer ==
  /\ taskStatus = "waiting"
  /\ permInFlight = "none"
  /\ permInFlight' = "waiting_snap"
  /\ UNCHANGED <<taskStatus, wasCancelled, sessionRef, procState, wtState,
                 nodeOnline, nodeSess, nodeLive, nodePendingPerm, openInFlight,
                 turnInFlight, cleanupInFlight, cleanup1Saved, cleanup2Saved,
                 quotaFailed, nodeTurnFailed, stalePermRejected>>

FinishDeliverPermGoneOrOk ==
  /\ permInFlight = "waiting_snap"
  /\ permInFlight' = "none"
  /\ IF BugMode = "bug06"
     THEN \* Buggy: uses stale pre-await t.status='waiting' -> resurrects cancelled/done task!
       taskStatus' = "running"
     ELSE \* Fixed: conditional UPDATE ... WHERE id=? AND status='waiting'
       IF taskStatus = "waiting" THEN taskStatus' = "running" ELSE UNCHANGED taskStatus
  /\ UNCHANGED <<wasCancelled, sessionRef, procState, wtState, nodeOnline,
                 nodeSess, nodeLive, nodePendingPerm, openInFlight, turnInFlight,
                 cleanupInFlight, cleanup1Saved, cleanup2Saved,
                 quotaFailed, nodeTurnFailed, stalePermRejected>>

NodeStalePermissionAutoReject ==
  /\ nodeLive
  /\ nodeSess = "waiting"
  /\ nodePendingPerm
  /\ nodePendingPerm' = FALSE
  /\ stalePermRejected' = TRUE
  /\ IF BugMode = "bug07"
     THEN \* Buggy: node/src/sessions.ts:472 auto-rejects without resetting s.state -> 'running'
       UNCHANGED nodeSess
     ELSE \* Fixed: clears s.state back to 'running' when no pending permissions remain
       nodeSess' = "running"
  /\ UNCHANGED <<taskStatus, wasCancelled, sessionRef, procState, wtState,
                 nodeOnline, nodeLive, openInFlight, turnInFlight,
                 cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                 quotaFailed, nodeTurnFailed>>

NodeStartTurnThrows ==
  /\ nodeLive
  /\ nodeSess = "idle"
  /\ ~nodeTurnFailed
  /\ nodeTurnFailed' = TRUE
  /\ IF BugMode = "bug07"
     THEN \* Buggy: node/src/sessions.ts:315-318 sets s.state='running' before await startTurn; throw leaves it stuck!
       nodeSess' = "running"
     ELSE \* Fixed: catch restores s.state='idle' when a.startTurn throws
       nodeSess' = "idle"
  /\ UNCHANGED <<taskStatus, wasCancelled, sessionRef, procState, wtState,
                 nodeOnline, nodeLive, nodePendingPerm, openInFlight, turnInFlight,
                 cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                 quotaFailed, stalePermRejected>>

\* ── 6. Node disconnect & handleNodeReconcile (engine-finish.ts:208, BUG-05) ──
NodeDisconnect ==
  /\ nodeOnline
  /\ sessionRef = "ref1"
  /\ taskStatus \in {"running", "waiting"}
  /\ nodeOnline' = FALSE
  \* While offline, agent on node may complete its turn and become idle
  /\ nodeSess' = IF nodeSess = "waiting" THEN "idle" ELSE nodeSess
  /\ nodePendingPerm' = FALSE
  /\ UNCHANGED <<taskStatus, wasCancelled, sessionRef, procState, wtState, nodeLive,
                 openInFlight, turnInFlight, cleanupInFlight, cleanup1Saved, cleanup2Saved,
                 permInFlight, quotaFailed, nodeTurnFailed, stalePermRejected>>

NodeReconnectReconcile ==
  /\ ~nodeOnline
  /\ nodeOnline' = TRUE
  /\ IF ~wasCancelled /\ taskStatus \in {"running", "waiting", "waiting_node"} /\ nodeLive
     THEN IF BugMode = "bug05a"
          THEN \* Buggy: engine-finish.ts:208 `s?.state === 'waiting' || was === 'waiting'`
            taskStatus' = IF nodeSess = "waiting" \/ taskStatus = "waiting"
                          THEN "waiting"
                          ELSE IF nodeSess = "idle" THEN "done" ELSE "running"
          ELSE IF BugMode = "bug05b"
          THEN \* Buggy: does NOT skip tasks with in-flight sendTaskTurn -> marks unexecuted turn 'done'!
            taskStatus' = IF nodeSess = "waiting"
                          THEN "waiting"
                          ELSE IF nodeSess = "idle" THEN "done" ELSE "running"
          ELSE \* Fixed: skip reconcile when turnInFlight # "none" (let in-flight RPC settle), & trust nodeSess!
            IF turnInFlight # "none"
            THEN UNCHANGED taskStatus
            ELSE taskStatus' = IF nodeSess = "waiting"
                               THEN "waiting"
                               ELSE IF nodeSess = "idle" THEN "done" ELSE "running"
     ELSE UNCHANGED taskStatus
  /\ UNCHANGED <<wasCancelled, sessionRef, procState, wtState, nodeSess, nodeLive,
                 nodePendingPerm, openInFlight, turnInFlight, cleanupInFlight,
                 cleanup1Saved, cleanup2Saved, permInFlight, quotaFailed,
                 nodeTurnFailed, stalePermRejected>>

\* ── 7. cleanupTaskWorktree concurrency (engine-finish.ts:152-164, BUG-03) ───
StartCleanup1 ==
  /\ wtState = "kept"
  /\ cleanupInFlight = 0
  /\ cleanupInFlight' = 1
  /\ cleanup1Saved' = wtState
  /\ wtState' = "deleting"
  /\ UNCHANGED <<taskStatus, wasCancelled, sessionRef, procState, nodeOnline,
                 nodeSess, nodeLive, nodePendingPerm, openInFlight, turnInFlight,
                 cleanup2Saved, permInFlight, quotaFailed, nodeTurnFailed, stalePermRejected>>

StartCleanup2 ==
  /\ cleanupInFlight = 1
  /\ IF BugMode = "bug03"
     THEN \* Buggy: engine-finish.ts:152 allows re-entry when w.state = 'deleting'
       /\ wtState = "deleting"
       /\ cleanupInFlight' = 2
       /\ cleanup2Saved' = wtState \* captures "deleting"!
       /\ wtState' = "deleting"
     ELSE \* Fixed: atomic CAS UPDATE ... WHERE state = 'kept' rejects 2nd concurrent cleanup!
       /\ FALSE
       /\ UNCHANGED <<cleanupInFlight, cleanup2Saved, wtState>>
  /\ UNCHANGED <<taskStatus, wasCancelled, sessionRef, procState, nodeOnline,
                 nodeSess, nodeLive, nodePendingPerm, openInFlight, turnInFlight,
                 cleanup1Saved, permInFlight, quotaFailed, nodeTurnFailed, stalePermRejected>>

FinishCleanup1Fail ==
  /\ cleanupInFlight >= 1
  /\ cleanup1Saved # "none"
  /\ wtState' = cleanup1Saved
  /\ cleanup1Saved' = "none"
  /\ cleanupInFlight' = cleanupInFlight - 1
  /\ UNCHANGED <<taskStatus, wasCancelled, sessionRef, procState, nodeOnline,
                 nodeSess, nodeLive, nodePendingPerm, openInFlight, turnInFlight,
                 cleanup2Saved, permInFlight, quotaFailed, nodeTurnFailed, stalePermRejected>>

FinishCleanup2Fail ==
  /\ cleanupInFlight >= 1
  /\ cleanup2Saved # "none"
  /\ wtState' = cleanup2Saved \* In bug03, rolls back to "deleting" forever!
  /\ cleanup2Saved' = "none"
  /\ cleanupInFlight' = cleanupInFlight - 1
  /\ UNCHANGED <<taskStatus, wasCancelled, sessionRef, procState, nodeOnline,
                 nodeSess, nodeLive, nodePendingPerm, openInFlight, turnInFlight,
                 cleanup1Saved, permInFlight, quotaFailed, nodeTurnFailed, stalePermRejected>>

\* Pause for quota (to reach waiting_node legitimately; quota ends the active node turn -> nodeSess = 'idle')
HitQuotaPause ==
  /\ taskStatus = "running"
  /\ sessionRef = "ref1"
  /\ ~openInFlight
  /\ turnInFlight = "none"
  /\ taskStatus' = "waiting_node"
  /\ nodeSess' = "idle"
  /\ nodePendingPerm' = FALSE
  /\ UNCHANGED <<wasCancelled, sessionRef, procState, wtState, nodeOnline,
                 nodeLive, openInFlight, turnInFlight,
                 cleanupInFlight, cleanup1Saved, cleanup2Saved, permInFlight,
                 quotaFailed, nodeTurnFailed, stalePermRejected>>

Next ==
  \/ StartOpenSession
  \/ FinishOpenSessionOk
  \/ CancelTask
  \/ NodeTurnFinish
  \/ StartNormalTurn
  \/ StartQuotaResume
  \/ FinishTurnFail
  \/ NodeRaisePermission
  \/ StartDeliverPermOrSteer
  \/ FinishDeliverPermGoneOrOk
  \/ NodeStalePermissionAutoReject
  \/ NodeStartTurnThrows
  \/ NodeDisconnect
  \/ NodeReconnectReconcile
  \/ StartCleanup1
  \/ StartCleanup2
  \/ FinishCleanup1Fail
  \/ FinishCleanup2Fail
  \/ HitQuotaPause

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ───────────────────────────────────────────────────────
Inv_CancelledClean ==
  wasCancelled => (taskStatus = "cancelled" /\ procState # "live" /\ wtState # "in_use")

Inv_WorktreeNotStuckDeleting ==
  (cleanupInFlight = 0) => (wtState # "deleting")

Inv_QuotaFailureNotDone ==
  quotaFailed => (taskStatus # "done")

Inv_NoReconcileWaitingDeadlock ==
  (nodeOnline /\ ~openInFlight /\ turnInFlight = "none" /\ permInFlight = "none"
   /\ nodeSess = "idle" /\ ~nodePendingPerm) => (taskStatus # "waiting")

Inv_NodeSessionConsistent ==
  /\ (nodeLive /\ nodeTurnFailed) => (nodeSess # "running")
  /\ (~nodePendingPerm /\ stalePermRejected) => (nodeSess # "waiting")

Safety ==
  /\ TypeOK
  /\ Inv_CancelledClean
  /\ Inv_WorktreeNotStuckDeleting
  /\ Inv_QuotaFailureNotDone
  /\ Inv_NoReconcileWaitingDeadlock
  /\ Inv_NodeSessionConsistent

=============================================================================
