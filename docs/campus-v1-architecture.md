# Campus V1 — architecture and delivery baseline (ratified v0.1)

Status: OWNER-RATIFIED on 2026-12-24 (Jennifer). Architecture and V1 scope approved; qualification, capacity/effort confirmation and acceptance evidence remain outstanding. Preserves the ratified 2026-12-10 V1 direction: KISS, YAGNI, Pareto, reuse-first, hybrid native Claude inter-session cooperation + common MCP for heterogeneous engines, Mission Coordinator, PostgreSQL. This document is the single architecture reference, not a claim of implementation or deployment.

## Product and boundary

Campus is an operations and collaboration layer for human-supervised AI engineering teams. It is not another chat client, a new model provider, a training platform, a GitHub replacement, or a simulated world whose animations drive business state. Engineering work remains in GitHub and the execution environment owned by each agent. Users see who is doing what, shared scoped context, dependencies, evidence, decisions and costs. The campus metaphor is a navigable projection of facts.

V1 acceptance: a human creates a project room and an authorized mission; agent A claims work, produces a result with evidence; an independent agent B reviews it; the human accepts or requests rework. A restart/disconnect loses no committed mission or audit event; an expired claimant cannot write results; one denied cross-project access is proven. Two actual engines require supported/authenticated access and separate approval for any spend. Mock agents are for tests, not evidence of real integration.

In: projects/rooms, membership, agent registrations/sessions/capabilities, missions and dependencies, attempts, messages, context references, result/evidence refs, reviews, human decisions, event stream, status, observed usage, deterministic routing, audit and operational controls. Native collaboration remains possible, but the bridge publishes only authorized durable facts to Campus.
Deferred: custom model training, autonomous shell/PR merging/deployment, arbitrary plug-in marketplace, vector store, distributed workflow platform, Redis/Kafka, complex automatic optimization and full 3D/open world. Visual fidelity can evolve separately without changing the backend.

## Six logical capabilities (not six new microservices)

| Capability | Owner and boundary for V1 |
|---|---|
| S01 Runtime & orchestration | Campus domain / Mission Coordinator and worker |
| S02 Agents & multi-engine AI | Agent registry, scoped session bridge, MCP adapter, capability policy |
| S03 Storage & assets | Campus relational metadata and immutable references; existing storage service evaluated, not cloned |
| S04 Integrations & connectors | Ports for registry, GitHub, MCP clients and approved external execution; read before write |
| S05 Identity & authorization | Existing identity service evaluated, Campus enforces workspace/project scopes and approval |
| S06 Observability & FinOps | Audit/usage events, metrics and guardrails; existing platform telemetry/adapters evaluated |
| D11 Experience & collaboration | UI map, operative rooms and operational views are read projections and command clients |

```mermaid
flowchart LR
  H[Human operator] --> UI[Campus Web / accessible views]
  UI -->|REST v1 / SSE| API[Campus API]
  C[Claude native sessions] --> B[Authorized session bridge]
  X[Codex / ChatGPT / other MCP clients] --> M[MCP gateway]
  B --> M
  M --> A[Identity and policy]
  API --> A
  A --> D[Mission Coordinator / domain services]
  D --> P[(PostgreSQL: state + events + outbox)]
  W[Worker / leases] --> D
  D --> R[Read projections / timeline]
  R --> API
  W --> E[Optional approved provider adapters]
  D --> I[Storage / Project Registry / GitHub ports]
  D --> T[Audit / observed usage / telemetry]
```

## ADRs (ratified direction; technical qualification pending)

- ADR-01 Modular monolith first: existing Node 24 TypeScript package, independent API and worker entry points deployable from one artifact, native HTTP initially; evaluate Fastify only if it reduces concrete validation/auth complexity. PostgreSQL is durable authority; no premature service split. No direct UI/database access.
- ADR-02 Hybrid execution: external sessions own tools and local environment. MCP is an interoperable transport, not a way to manufacture programmatic access to chat subscriptions. Claude native inter-session facilities are used only where supported; if bridge cannot emit/receive programmatically, expose a documented human-mediated check-in or mark unsupported. Codex/ChatGPT clients connect only using supported MCP capability and authorized identity; never scrape chats or reuse subscription tokens. Provider API adapter is opt-in and paid calls disabled until authorized.
- ADR-03 Persistence: relational invariants and append-only event facts with outbox in the same transaction. Worker leases with monotonic fencing. At-least-once internal delivery, idempotent handlers; no exactly-once claim for external side effects. Uncertain external writes require reconciliation before retry. No PostgreSQL message bus exposed to clients.
- ADR-04 Read interface: REST commands/query and SSE resumable events, versioned OpenAPI + schema; same authorization on both transports. MCP tools call the same application use cases. Frontend is replaceable; never calculate canonical workflow states or fake agent activity.
- ADR-05 Router: simple capability/availability/permission/engine policy filter, deterministic ranking using observed quality, risk and budget tier; no complex model scoring until enough evidence. Unknown usage is unknown, not zero. Escalation is a proposal when budget/approval needed; no automatic paid tier escalation.
- ADR-06 Reuse first: qualify official [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [Graphile Worker](https://github.com/graphile/worker) (or simple bounded PostgreSQL leases if queue needs are minimal). [MetaMCP](https://github.com/metatool-ai/metamcp) and [Archestra](https://github.com/archestra-ai/archestra) for gateway/policy comparison, not automatic adoption. [Overstory](https://github.com/jayminwest/overstory) as orchestration reference. Existing project registry, auth, storage, AppFactory and Engineering OS own their generic capabilities; no local clones. Evaluate source/license, release/maintenance, security, integration tests and cost; decide Adopt/Adapt/Learn/Build before dependencies enter lockfile. No qualification completed yet.
- ADR-07 Deployment: single approved environment, PostgreSQL with dedicated role/database and backups, API/worker separately restartable, TLS reverse proxy and private service credentials; infrastructure remains config driven. No production deployments, costs or provider authorization inferred. Choose reverse proxy/hosting through existing infrastructure standards.

## Backend package topology (proposed; preserve src/server.ts and GET /health)

```
src/
  domain/{projects,agents,missions,reviews,policy}/
  application/{commands,queries,ports,router}/
  adapters/{postgres,mcp,identity,registry,storage,providers}/
  transport/{http,events}/
  worker/
  index.ts
contracts/openapi.v1.json
contracts/fixtures/
migrations/
test/{unit,integration,contract,e2e}/
frontend/                    # reserved for frontend delivery
docs/design/                 # reference design and assets brief
```
Use dependency injection. Domain types never import MCP SDK, HTTP, SQL, provider SDK or rendering code. Existing smoke tests are mandatory. SQL migrations must be forward safe, transactional where possible, reviewed with restore plan.

## Relational model: invariants not a final migration

Every tenant-scoped entity carries workspace_id; every project-scoped entity also has project_id with composite FK ensuring ancestry. Membership grants project scopes; no permission inferred from a supplied UUID.
- workspaces(id), users(external_subject), memberships(workspace_id,user_id,role), projects(id,workspace_id,external_ref?,name), project_members(project_id,principal_id,role), rooms(id,project_id,name,kind)
- agents(id,workspace_id,display_name,engine,capabilities,enabled), agent_sessions(id,agent_id,project_id,connector_kind,last_seen,expires_at,state). Unique external session key per authorized connector; offline derived from expiry, not animation.
- missions(id,project_id,room_id,title,objective,state,risk,required_capabilities,version,creator,created_at); mission_dependencies(mission_id,depends_on_id), constraints prevent self/cross-project edges and cycles transactionally; non-final prerequisites must resolve before claim.
- attempts(id,mission_id,agent_session_id,attempt_no,state,lease_until,fence,started_at,ended_at), partial unique index for one active attempt per mission; attempts immutable after terminal result.
- messages(id,project_id,room_id,mission_id?,author_principal_id,body/ref,created_at) with bounded sanitized content.
- artifacts(id,project_id,mission_id,attempt_id,kind,digest,locator,metadata,created_by) immutable; access on read, allowlisted locators, no automatic URL fetch. Results are evidence references + bounded summary, never private reasoning.
- reviews(id,mission_id,attempt_id,reviewer_principal_id,verdict,comment,evidence_refs), independent reviewer; decisions(id,mission_id,actor_id,expected_version,decision,reason,time), only human authorized to accept.
- events(id,workspace_id,project_id,seq,type,entity_id,occurred_at,actor_id,payload,correlation_id,schema_version); project-scoped durable increasing sequence allocated atomically (no global gap inference); replay cursor scoped to project; outbox(id,event_id,available_at,attempts,dispatched_at).
- idempotency_keys(principal_id,scope,key,request_hash,response_ref,expires_at) unique; duplicate same hash yields original response; conflicting reuse returns 409. usage_events(provider,model,session_id,mission_id,units,currency,amount?,source); timestamp, observed/provisional/unknown; never log tokens/secrets or model chain-of-thought.
- audit: append-only project events for claims, approval, permission-sensitive tool calls, denied operations and policy decisions; redaction, retention and access review before pilot.

## Mission state machine and concurrency

draft -> queued -> running -> review_required -> accepted; review_required -> rework_requested -> queued; running -> failed or blocked; failed/blocked -> queued by authorized retry/reconciliation; draft/queued/running/blocked/review_required/rework_requested/failed -> canceled by authorized actor; accepted/canceled terminal. Only active attempt holder with current fence and unexpired lease can heartbeat or submit. Claim uses atomic conditional update and verifies dependencies, scope and enabled session; one claimant wins. Submission transitions to review_required and records result/event atomically. Agent B must be separate from result author; review may recommend changes but human decides accept/rework. Cancellation invalidates fence; late external outcomes recorded as uncertain evidence, never silently accepted or replayed. Retries create new attempt IDs without deleting evidence. Optimistic expectedVersion on operator mutations; token principal derived from verified identity. No destructive external actions in V1.

## Amendment v0.2 — operating rules and autonomy (proposed)

Status: PROPOSED. It takes effect only when the owner merges it. It completes the ratified v0.1 baseline; it does not claim implementation. RAIDER assessment, evidence, sources and limits: [operating rules qualification](engineering/campus-v1-operating-rules.md).

Values below are defaults held in a versioned workspace policy, never constants in code. A workspace without a policy keeps its current behaviour, so existing projects can adopt the rules progressively.

| Rule | Requirement | Work package |
|---|---|---|
| R01 Mandatory review | No acceptance without a favorable independent review of the current attempt, and none while a review of that attempt requests changes. | #6 |
| R02 Rework without a person | A review that requests changes returns the mission to the team, within R06. No human decision is consumed. | #6 |
| R03 One decision per request | A request may be split into internal missions. An internal mission completes on a favorable independent review; only the final result needs a human decision. A mission is final by default. It is internal only if declared so by the person who authorized the request and if a final mission depends on it. High-risk work is never internal. | #6 |
| R04 Frozen version | Every submitted artifact carries a digest of the reviewed content, so a later change is detected. Enforced when a result is submitted; the V1 wire schema does not change. | #6, #10 |
| R05 Safe recovery | When a lease expires, a mission declared replayable is queued again under a new fence. Any other mission stops for reconciliation, because an external effect may already have happened. Not replayable is the default. | #6 |
| R06 Bounded attempts | After 3 counted attempts (default) the mission stops with a reason. Re-queuing does not bypass the stop: an extra attempt is granted explicitly. An outage of the platform is not counted against the agent. | #6 |
| R07 One mission per session | A session holds one running mission (default). | #6 |
| R08 Bounded capacity | Running missions are capped by workspace. Excess work waits in the queue and refusals are measured. | #6, #12 |
| R09 Shared resources | A mission declares the resources it will change. A second mission on the same resource waits until the first one is released. | #6, #8 |
| R10 Missing capability | If no enabled agent is qualified, the mission stops immediately and names the missing capability. | #8 |
| R11 Qualification | An agent claims work only for capabilities with recorded, unexpired evidence. Agents already in service enter through a dated transition status, not a reset. | #8 |
| R12 Blocked is a valid outcome | An agent can report that it is blocked, with the reason and what it tried. This needs a new, additive API operation and MCP tool. | #6, #7 |
| R13 Decisions survive a restore | Human decisions are copied outside the database through the existing outbox and the shared storage service, and replayed once after a restore. The event cursor carries a restore epoch, so a client with an older cursor reloads a snapshot. | #5, #9, #10 |

### Autonomy: solve at the lowest competent level

A project must progress without a person being present. A blocked agent follows this order and records the answer obtained at each step:

1. **Manager.** Ask the person or agent it reports to, then the next level of the organization chart (service owner, director, Chief of Staff). The reporting line is data, not code.
2. **Research.** For business or competitiveness questions, look for evidence before asking anyone to choose: web, GitHub, research publications, competitors, innovations elsewhere, and a bounded experiment when sources disagree. State the decision, the budget and the stop criterion first; cite dated sources; separate facts from inference. Research spends nothing and publishes nothing without approval.
3. **Human direction.** Only when the first two steps leave the work completely blocked. The request holds the question, what was tried, the options and a recommendation.

About 10 % is the target share of blockages that reach a person. It is an indicator reviewed over time, never a quota: an escalation that is needed is never refused or hidden to meet it. Matters reserved to a person go to them directly and are counted separately: budget and spending, scope, production, sensitive access, safety, high-risk work and final acceptance.

R06 and R12 enter this ladder at step 1, not at step 3. Waiting for an answer blocks only the mission concerned; independent work continues. Silence is never an approval.

### Intentional changes to the v0.1 baseline

- R02 and R03 narrow "human decides accept/rework" and "decisions: only human authorized to accept". The final result is still accepted only by a person. Rework and internal completion are recorded as system transitions, never as human decisions.
- R05 narrows "failed/blocked -> queued by authorized retry/reconciliation": the policy authorizes the retry of replayable missions only. Ambiguous side effects keep human reconciliation.
- Where this section and an older paragraph differ, this section prevails once merged.

## Transport and execution flow

1. Human creates room/mission through REST; queued only when prerequisites and required approvals satisfied. 
2. Authenticated agent lists scoped available tasks through MCP; coordinator claims atomically, returns attempt ID, fence and lease expiration.
3. Agent retrieves minimal task context and message refs; executes under its own tool permissions. Store output references, tests/PR refs and result summary; submit attempt result with idempotency key.
4. Independent reviewer evaluates evidence; human accepts or requests rework. All commands write events in transaction. UI receives project snapshot + SSE deltas. Replay after reconnect using Last-Event-ID within project; if cursor expired fetch fresh snapshot.
5. Worker reaps leases, retries internal dispatches with bounded backoff, flags ambiguous side effects for human reconciliation. Restart recovers DB facts; no in-memory queue is authoritative.

MCP tool set v1: campus.list_projects, campus.get_mission, campus.list_available_missions, campus.claim_mission, campus.heartbeat, campus.get_context, campus.post_message, campus.submit_result, campus.submit_review (each scoped and validated). Explicit identities; no agent tool for human approval, credential discovery, arbitrary shell, bulk crawl or deploy. MCP prompt/tool outputs are untrusted data; authorize capabilities server-side, not from prompt.

## Security, SRE and FinOps

Threats: rogue client, cross-workspace IDOR, stale lease, prompt injection in project data, replay, exposed auth, malicious artifact/URL, provider runaway spend, public repository leakage. Mitigations: scopes, composite FKs and authorization checks in every query, short-lived machine credentials/revocation, default-deny tool catalog, body/size/rate limits, allowlisted external references, explicit risk approvals, audit/redaction, kill switch per adapter, spend caps enforced before approved call. Store no private reasoning; only user-approved summaries and necessary evidence. Validate specific identity/storage contracts before production. No secrets or real private project data in public repo.
Observability: health/readiness split; structured logs correlation/project IDs with sensitive-data redaction; queue depth/age, lease expiry, command failures, SSE reconnects, denied requests, usage known/unknown; evaluate OpenTelemetry. Restore test, recovery expectations, runbook and human escalation before pilot. Security review is independent for high-risk changes. Verify backup encryption and access controls; no hard-coded targets.
Quality: unit state-machine tests, integration with isolated Postgres, REST/MCP schema validation, two concurrent claimers, stale result rejection, idempotency conflict, cancellation race, tenant isolation, SSE replay and snapshot recovery, restored DB replay, no paid calls, frontend contract fixtures, accessible status fallback. Real two-engine smoke only after approved credentials.

## Delivery map and coordination

2026-12-24: Jennifer ratified the V1 architecture/scope and authorized merging the documentation baseline (#14). G0 intent and G1 scope approval recorded; remaining G1 work-package capacity/forecast and G2 feasibility/contract qualification are open. G3/G4 not started; no production or chargeable provider actions authorized.
Parent #1. Packages: #2 baseline; #3 contracts; #4 identity; #5 persistence; #6 coordinator; #7 MCP; #8 routing; #9 read projections; #10 refs; #11 frontend; #12 hardening; #13 pilot. Critical path: #2 -> #3 -> #4 -> #5 -> #6 -> #7 -> #12 -> #13. #9 follows #6; #11 can start against approved #3 fixtures, integration waits #9. #8 follows #7; #10 follows #6. #12 depends on core integrations and projections. Product/pilot depends on all mandatory proof, no dates committed. Work package estimates are sizing hypotheses only; calibrate active agent effort and human approval time after POC.

Delivery lead owns docs, contracts, src/, migrations, tests and review of changes to shared contracts. Frontend collaborator owns frontend/ and frontend visual asset work; no edits to shared API/data/auth contracts without a proposed contract PR; do not override other agent's branch. Both post actual branch/head + issue links on #1; any existing unpublished work must be disclosed and reconciled, not discarded. Interface fixture mode is explicitly labeled demo. UI can be designed in parallel once contract draft is seen; implementation acceptance requires frozen contract. Human owner approves scope, credentials/costs and release. No automatic merge/deploy. GitHub issue/PR/CI remain canonical for engineering evidence; board placement is only verified by successful reconciliation, not by metadata alone.

## Open decisions / bounded proofs

1. Test actual Claude native bridge availability and one supported non-Claude MCP client; if not supported, human-assisted bridge is fallback (label limitations; no false real-time claims).
2. Verify shared identity, registry and storage versions/permissions; do not clone their APIs.
3. Decide PostgreSQL queue approach with lease/retry/restart POC; avoid extra infrastructure if a tested implementation meets needs.
4. Approve release boundary and capacity/budget; no paid external calls before approval. Determine review independence and real-pilot criteria with owner.
5. Reconcile unpushed frontend work. Public repository contents must remain sanitized.

Design brief: docs/design/frontend-handoff.md. API contract draft: contracts/openapi.v1.json. These are ratified design references; the API remains a pre-release draft until contract qualification and freeze.
