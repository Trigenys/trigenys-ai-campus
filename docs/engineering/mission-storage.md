# CAMPUS-04/05 — mission persistence and first coordinator primitives

Stacked on #19 to preserve its exact reviewed candidate. Retarget to main only after the base is integrated; no independent merge authorization inferred. Implements a subset of #5 and #6.

## Design / reuse

Reviewed Graphile Worker (MIT) and pg-boss for durable job queues; both address asynchronous work but are not the human-supervised mission lifecycle authority. Learn from them and defer adoption for internal outbox dispatch until a workload/lease/restart POC. Use the existing PostgreSQL transaction and journal, not a second source of truth. No new dependencies or infrastructure.

Five tables: agent (same ID as agent-kind principal), project-scoped session, mission, dependency and attempt. Composite references prevent cross-project session/room/prerequisite coupling. Unique running attempt and per-mission fence prevent concurrent ownership. Draft-only dependency edits are serialized by a project write lock; recursive reachability rejects cycles. Terminal attempt rows and attempt identities are immutable under ordinary mutation. Project-local writes are serialized deliberately for V1; benchmark contention before considering finer-grained locking.

Claim and heartbeat are internal SQL invoker-rights primitives with PUBLIC execution revoked. Claim verifies version/state/capabilities/active session, accepted prerequisites, non-high risk (high blocked until an explicit approval gate exists). It allocates a new fence and attempt, transitions to running, writes the event and outbox within one transaction. Heartbeat checks exact current fence, mission/attempt/session ancestry, enabled agent and non-expired lease/session. Both use PostgreSQL clock time after obtaining locks; leases are bounded to 1–300 s and session expiry. A stale holder cannot renew.

Lock order: project write lock, mission, session, agent, attempt, event. Future queue/cancel/reap/submit/dependency mutations must preserve that order; no direct runtime table write privileges without review. Direct owner SQL used by fixture is not an authorization boundary. Project cursor no-op update is explicitly to force concurrent dependency editors to serialize; higher isolation can reject a conflicting writer, requiring safe application transaction handling.

## Limits

No HTTP/MCP or live identity wiring, no machine principal/session ownership verification by caller credential yet, no user-facing API change; no runtime grants. SQL functions cannot be exposed as privileged RPC merely because they check session IDs. Agent/session registration and state transition validation still need application authorization. No retry/reaper/result submission/review/decision, full idempotency response replay, storage refs or outbox dispatch: an expired attempt remains running in this increment (but cannot heartbeat), and cannot be reclaimed until reaping is implemented. No high-risk claim until approval enforcement. Do not infer external exactly-once semantics. No deployment.

## Qualification

Existing foundation CI remains intact (including backup/restore); migration ledger expects 2 applied migrations. Synthetic SQL tests: principal kind, cyclic edge, frozen dependency, cross-project session, unresolved prerequisite, wrong capability, high risk, atomic claim rollback, single running attempt, stale/foreign/expired heartbeat and journal/outbox invariants. Separate real PostgreSQL sessions compete for same mission and insert opposite dependency edges; one winner in each case, expected loser error code and persisted state. PGlite supports local single-session assertions only; PostgreSQL CI must prove concurrency. Independent review and end-to-end acceptance remain required.
