# CAMPUS-03/05 — human bearer HTTP composition (integration candidate)

Stacked on #22/#21/#20/#19 and incorporates the exact identity source/test/docs candidate from #18 (head 41da5cc4cd0a1319a45ab616232930ece1cc061a; not a merge/approval of that PR). Its package dependency jose 6.2.17 is reconciled with pg and the existing lock; Ajv and ajv-formats are existing exact dependencies promoted to runtime. When #18 is independently reviewed/integrated, reconcile overlapping files and rerun CI. This document updates the HTTP-wiring status of the copied identity-boundary document; external IdP and deployment qualification remain open.

## Reuse decision

Considered Fastify and Hono as HTTP frameworks; keep the existing native Node server for four routes and reuse the existing JOSE verifier, membership authorization policy, Ajv Draft 2020-12 and generated API types. No parallel identity, token minting, ORM, or duplicated request schema. Source OpenAPI JSON is imported and emitted by TypeScript for runtime validation.

## Scope

- Explicit programmatic composition: createHumanMissionServer(info, pool, verifyHuman); createOidcHumanMissionServer uses configured discovered human verifier. Default src/index.ts remains health-only; do not expose any candidate route on a live server without independent review, runtime least-privilege role, actual IdP qualification, TLS/rate limiting and deployment authorization.
- POST /api/v1/projects/:projectId/missions/:missionId/{queue,cancel,reviews,decision}. Corresponding 200/201 and sanitized Error response. Claim/heartbeat/result recognized but human token forbidden; no machine verifier, no directory credential fallback; Auth #27 remains open. No cookie/BFF/CORS/session support, no browser CSRF reliance on cookies. Other operations unimplemented.
- Bearer token only, actual JOSE signature and configured issuer/audience/application/client/scope/expiry verified. Project membership preflight is keyed by org/subject/project; workspace grants by org/subject/workspace. Existing role policy determines action and workspace; never accept actor/workspace/roles from body. Mutation adapter rechecks grants and identity in transaction, including replay. Project access cannot rely on stale preflight alone. Scope denial returns a generic 403; no resource enumeration.
- Strict OpenAPI request and response shapes, exact route, canonical UUID, one authorization and idempotency header (8–128 printable nonspace chars), JSON UTF-8 body bounded to 64 KiB, 5s body deadline, bounded Node header/request timeouts, server-generated correlation ID, no-store response, sanitized error codes, close on rejection. Artifact review reference count bound aligns with provisional storage limit. No token/claim/raw DB logs. Body limit and timeouts are provisional operational limits; validate with deployment and client. A malformed response detected after mutation fails closed with 503; retry using original idempotency key.
- Human grant queries are parameterized. Pool owner supplied by trusted composition, not endpoint. Local fixtures can run with isolated disposable owner but real runtime grants, TLS and revocation qualification are still mandatory. No real credential or provider call or production deployment.

## Evidence

Local npm check includes 4 contract + 12 unit/HTTP tests (signed synthetic tokens, credential rejection, body/header/role checks, machine deny, scoped actor binding). Server integration uses EdDSA local signed access tokens with real PostgreSQL, verifying queue/replay, grant revocation, cross-org denial, machine-only claim denial, independent human review then operator decision and cancel. Synthetic machine claim/result set up internally, explicitly not real machine authentication. Prior migrations, lifecycle races and TypeScript idempotency suite retained. Green exact-revision CI required before claiming success. npm runtime audit reported zero findings at install time.

## Remaining

Live IdP client registration/qualification and machine resource-bound tokens (#27), machine transport, real runtime least-privilege grants and read isolation, workspace/project/room/agent/session creation and workspace-level idempotency, read projections/SSE, cookie/BFF and rate limiting, operational review. No automatic main merge, deployment or acceptance.
