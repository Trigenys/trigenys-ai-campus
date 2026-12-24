# CAMPUS-05 lifecycle persistence (next part of #5/#6)

Stacked on #20, itself stacked on #19. No runtime permissions, application endpoints or deployment. Retarget after the base is merged, rerun exact revision CI and obtain independent review.

## Reuse decision

Learn from [XState](https://github.com/statelyai/xstate) for explicit deterministic transitions; defer adopting its runtime because PostgreSQL is currently the durable state/transaction authority and duplicating transition truth is dangerous. [Temporal TypeScript SDK](https://github.com/temporalio/sdk-typescript) offers mature durable workflows but introduces an additional orchestration plane outside ratified V1, so defer. Build only bounded PostgreSQL primitives using existing locks, fencing, events and outbox. No new dependencies.

## Semantics

- A result requires current running mission, attempt, fence, active owning session and live lease at the serialized transition. A malformed result or event write failure rolls back all result/attachment/state facts. Result references are inert metadata, never fetched by this code. Bound references (64 / 256 KiB aggregate), shape and digest; locator allowlisting and redaction still required by adapter (#10). Limit is an internal provisional guardrail; align documented API limits before freeze.
- Failure/blocked report has same active-holder validation. Reaping requires a system principal and an expired current attempt, marks it expired and the mission blocked and increments fence. There is no periodic scanner yet. Queue/retry requires active human operator/admin grant and current version, explicit reason and accepted prerequisites. Reconciliation is a documented human requirement; no external effects are automatically retried. Cancelling a running mission terminalizes the attempt and invalidates its fence; accepted/canceled missions are terminal.
- Independent review refers to the current submitted attempt only. Human reviewer needs workspace/project reviewer grant; agent reviewer needs active project-bound session, must not be result author and cannot impersonate another actor. Evidence must belong to that exact attempt. Each reviewer gets one immutable review per attempt. Review increments version; final decision must reference latest version and an existing independent review. Human operator/admin alone decides; negative recommendations are advisory, not automatic vetoes; explicit reason retained. Rework produces a new attempt, never overwrites prior result. True separate-engine identity/independence remains to be verified in #7/pilot.
- Four append-only tables hold results, artifacts, reviews and decisions. State and event/outbox changes are atomic. Internal helpers and lifecycle functions are invoker-rights with PUBLIC EXECUTE revoked. Use short caller transactions; lease eligibility is judged at the locked transition, not physical WAL commit time (a caller can hold a transaction open). Do not expose SQL privileges to external sessions. Owner can bypass ordinary triggers, so no tamper-proof claim.
- Lock project first, mission then session/agent then attempt. Human grant verification uses row-share locks on principal and active matching workspace and project grant. Token claims, org/subject/session binding, permission recheck, and least-privilege roles remain backend adapter responsibilities. No arbitrary external side effects. Correlation/reason/summary must be sanitized at runtime.

## Evidence

PGlite local fixture exercises three migrations and the full synthetic lifecycle: stale/foreign result refused; live lease cannot reap; expired attempt blocks; authorized queue and new fence; artifact rollback; independent current review; stale/agent decision refused; rework and acceptance preserve history; canceled/failed late results rejected; immutable decision and outbox. Real PostgreSQL CI repeats previous migration, restore, competing claims and cycle tests, then exercises lifecycle fixture and concurrent cancellation vs result using two sessions. Only one authorized state transition wins. No real model, provider spend or private data.

## Remaining before issue closure

Runtime transaction adapter + scoped permissions/RLS or equivalent secure query predicates, atomic idempotency/replay/conflicts, actual authorization and credential binding, API/MCP handlers, worker expiry scan and outbox dispatch/reconciliation, external storage allowlist, operational restore of full lifecycle state, real two-engine smoke and independent review. High-risk claim remains blocked. General main CI must rerun when retargeted.
