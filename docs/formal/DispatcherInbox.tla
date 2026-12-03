-------------------------- MODULE DispatcherInbox --------------------------
(*
 * Formal TLA+ Specification of Hub Inbox <-> Dispatcher <-> /new Barrier & Pre-Try Crash
 * Models: hub/src/dispatch.ts (#tick, #command /new, #steer, #start, #execute)
 *
 * BugMode values:
 *   "fixed" : All 3 fixes enabled (0 invariant violations)
 *   "bug08a": #steer() ignores pending /new command barrier (id < cmd)
 *   "bug08b": #command(/new) jumps ahead of earlier queued received msg1 (id < cmd) when lane is idle!
 *   "bug09" : #execute pre-try setup throws, dropping #active while leaving inbox='processing' & run='running'
 *)
EXTENDS Naturals, TLC

CONSTANT BugMode

VARIABLES
  gen,            \* sessions.generation (1 or 2)
  activeRun,      \* "none" | "gen1" | "gen2"
  runStatus,      \* "none" | "running" | "done" | "error"
  cmdNewStatus,   \* "absent" | "received" | "done"  (id = 2)
  msg1Status,     \* "received" | "processing" | "done" (id = 1, before /new)
  msg3Status,     \* "absent" | "received" | "steered_gen1" | "processing_gen2" | "done" (id = 3, AFTER /new!)
  execPhase       \* "idle" | "pre_try" | "in_try"

vars == <<gen, activeRun, runStatus, cmdNewStatus, msg1Status, msg3Status, execPhase>>

TypeOK ==
  /\ gen \in {1, 2}
  /\ activeRun \in {"none", "gen1", "gen2"}
  /\ runStatus \in {"none", "running", "done", "error"}
  /\ cmdNewStatus \in {"absent", "received", "done"}
  /\ msg1Status \in {"received", "processing", "done"}
  /\ msg3Status \in {"absent", "received", "steered_gen1", "processing_gen2", "done"}
  /\ execPhase \in {"idle", "pre_try", "in_try"}

Init ==
  /\ gen = 1
  /\ activeRun = "none"
  /\ runStatus = "none"
  /\ cmdNewStatus = "absent"
  /\ msg1Status = "received"
  /\ msg3Status = "absent"
  /\ execPhase = "idle"

\* User sends /new (id = 2)
UserSendNew ==
  /\ cmdNewStatus = "absent"
  /\ cmdNewStatus' = "received"
  /\ UNCHANGED <<gen, activeRun, runStatus, msg1Status, msg3Status, execPhase>>

\* User sends follow-up message (id = 3) AFTER /new (id = 2)
UserSendMsgAfterNew ==
  /\ cmdNewStatus \in {"received", "done"}
  /\ msg3Status = "absent"
  /\ msg3Status' = "received"
  /\ UNCHANGED <<gen, activeRun, runStatus, cmdNewStatus, msg1Status, execPhase>>

\* #start() picks msg1 (id=1 < cmdNew id=2), sets inbox='processing', runs='running', #active='gen1'
StartMsg1 ==
  /\ activeRun = "none"
  /\ msg1Status = "received"
  /\ activeRun' = "gen1"
  /\ runStatus' = "running"
  /\ msg1Status' = "processing"
  /\ execPhase' = "pre_try"
  /\ UNCHANGED <<gen, cmdNewStatus, msg3Status>>

\* #execute() enters try block normally
EnterTry ==
  /\ execPhase = "pre_try"
  /\ execPhase' = "in_try"
  /\ UNCHANGED <<gen, activeRun, runStatus, cmdNewStatus, msg1Status, msg3Status>>

\* #execute() throws BEFORE try block (dispatch.ts:418-442: replyTurn/issueToken/stream/getBlob)
PreTryThrow ==
  /\ execPhase = "pre_try"
  /\ activeRun # "none"
  /\ IF BugMode = "bug09"
     THEN \* Buggy: .finally() deletes #active, but inbox stays 'processing' & run stays 'running'!
       /\ activeRun' = "none"
       /\ execPhase' = "idle"
       /\ UNCHANGED <<runStatus, msg1Status, msg3Status, gen, cmdNewStatus>>
     ELSE \* Fixed: entire #execute body wrapped in try/catch -> settles run='error' and inbox='done'/'received'
       /\ activeRun' = "none"
       /\ runStatus' = "error"
       /\ msg1Status' = IF msg1Status = "processing" THEN "done" ELSE msg1Status
       /\ msg3Status' = IF msg3Status = "processing_gen2" THEN "done" ELSE msg3Status
       /\ execPhase' = "idle"
       /\ UNCHANGED <<gen, cmdNewStatus>>

\* #steer() while gen1 is active (dispatch.ts:372-379)
SteerWhileActive ==
  /\ activeRun = "gen1"
  /\ execPhase = "in_try"
  /\ msg3Status = "received"
  /\ IF BugMode = "bug08a"
     THEN \* Buggy: #steer() queries ALL received user rows WITHOUT `AND id < cmd`!
       /\ msg3Status' = "steered_gen1"
       /\ UNCHANGED <<gen, activeRun, runStatus, cmdNewStatus, msg1Status, execPhase>>
     ELSE \* Fixed: respects pending /new barrier (only steers id < cmdNew)
       /\ cmdNewStatus # "received"
       /\ msg3Status' = "steered_gen1"
       /\ UNCHANGED <<gen, activeRun, runStatus, cmdNewStatus, msg1Status, execPhase>>

\* Normal finish of active run
FinishRun ==
  /\ activeRun # "none"
  /\ execPhase = "in_try"
  /\ activeRun' = "none"
  /\ runStatus' = "done"
  /\ msg1Status' = IF msg1Status = "processing" THEN "done" ELSE msg1Status
  /\ msg3Status' = IF msg3Status = "processing_gen2" THEN "done" ELSE msg3Status
  /\ execPhase' = "idle"
  /\ UNCHANGED <<gen, cmdNewStatus>>

\* #command(/new) runs when lane is idle (dispatch.ts:350-356)
ExecuteCmdNew ==
  /\ cmdNewStatus = "received"
  /\ activeRun = "none"
  /\ IF BugMode = "bug08b"
     THEN TRUE \* Buggy: #tick runs commands before #start without checking earlier queued msg1 (id < cmd)!
     ELSE msg1Status = "done" \* Fixed: wait until earlier received non-command inputs (id < r.id) finish!
  /\ gen' = 2
  /\ cmdNewStatus' = "done"
  /\ UNCHANGED <<activeRun, runStatus, msg1Status, msg3Status, execPhase>>

\* #start() picks msg3 in gen2 after /new completed
StartMsg3InGen2 ==
  /\ activeRun = "none"
  /\ cmdNewStatus = "done"
  /\ gen = 2
  /\ msg3Status = "received"
  /\ activeRun' = "gen2"
  /\ runStatus' = "running"
  /\ msg3Status' = "processing_gen2"
  /\ execPhase' = "pre_try"
  /\ UNCHANGED <<gen, cmdNewStatus, msg1Status>>

Next ==
  \/ UserSendNew
  \/ UserSendMsgAfterNew
  \/ StartMsg1
  \/ EnterTry
  \/ PreTryThrow
  \/ SteerWhileActive
  \/ FinishRun
  \/ ExecuteCmdNew
  \/ StartMsg3InGen2

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ───────────────────────────────────────────────────────
\* A message sent AFTER /new must NEVER be steered into pre-/new session (gen1),
\* AND /new must NEVER jump ahead of an earlier queued pre-/new message (msg1)!
Inv_NewBarrierRespected ==
  /\ msg3Status # "steered_gen1"
  /\ (cmdNewStatus = "done") => (msg1Status = "done")

\* Whenever #active has no run on this lane, no inbox row may be orphaned in 'processing'
\* and no run row may be orphaned in 'running'!
Inv_NoOrphanProcessing ==
  (activeRun = "none") =>
    /\ runStatus # "running"
    /\ msg1Status # "processing"
    /\ msg3Status # "processing_gen2"

Safety ==
  /\ TypeOK
  /\ Inv_NewBarrierRespected
  /\ Inv_NoOrphanProcessing

=============================================================================
