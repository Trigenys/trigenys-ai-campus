# CAMPUS-03 — identity and access foundation (partial qualification)

Status: local implementation candidate; **not wired to HTTP/MCP or production**. Refs #4, #7. API V1 shape remains unchanged. Shared Trigenys Auth OIDC contract currently identifies itself as draft; qualify with the real IdP test instance before activating any consumer/client in a deployed environment.

## Adopt / Adapt / Build

- Adopt JOSE JWT/JWKS verification (version aligned with the shared Auth repository); use the existing Notify operator adapter's discovery, restricted issuer origin and algorithm rules as reference. Do not issue tokens in Campus.
- Adapt for Campus: configured audience, application, explicit allowlisted human clients, exact signing algorithm and strict age/expiry, verified active organization and known coarse roles. Reject ID tokens, unrelated application/audience, directory tokens, ambiguous machine subjects, missing user scopes and external key discovery. No secrets or raw token details in errors. Only trusted configuration supplies URLs; no caller/token URLs.
- Build Campus-owned project/workspace membership policy (explicit active grants must match organization, principal and resource; intersect token, workspace and project roles). No implicit access for an organization owner. All machine-only operations and arbitrary tool/deploy actions are denied for human tokens. Role vocabulary proposed: viewer/operator/reviewer/admin/finops. No automatic role grants.
- Shared service dependency: current Trigenys Auth machine-scope config only declares directory. Do not repurpose directory credentials; https://github.com/Trigenys/trigenys-auth/issues/27 tracks the generic resource-scoped machine capability. Until qualified, there is **no active machine agent verifier**; no ad hoc API-key/token fallback.
- Cookie/BFF and CSRF contract remains to be designed/tested before HTTP integration. No cookie accepted by this verifier. Do not expose project routes before the scoped durable store and HTTP guards are ready.

## Authorization boundaries

The identity adapter establishes a verified human principal; a local access membership port queries active explicit grants using organization + subject + workspace/project keys. A returned record mismatch, unknown action, missing role, missing/revoked parent workspace, stale token or failed store lookup fails closed. Human approvals are not an exception to access checks. The authorized scope is not itself an execution grant for external actions. Resource queries and mutations must additionally be scoped by the composite tenant/project key inside the durable adapter and transaction, and transition/independent reviewer rules are separately enforced by the coordinator. The current fixture tests do not establish durable transaction isolation. Revalidate revocable membership within the transaction to address TOCTOU; access decision is not a long-lived credential.
  
## Proof and limitations

Signed synthetic tokens using generated test keys, issuer discovery/JWKS through a fixed-host fetch fixture; 7 tests including malformed/foreign tokens, token age boundary, rejected cross-project/org/wrong returned membership, revoked workspace, role intersection, human denial of machine/tool/deploy actions, expiry during lookup and redacted errors. Existing 4 contract tests and 2 health tests remain mandatory. Explicitly synthetic and no real organization or identity. Security-relevant changes need independent review and actual shared IdP qualification. No live credentials, distribution, trust-domain changes or paid operations authorized.
