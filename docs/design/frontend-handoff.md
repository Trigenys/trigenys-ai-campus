# Frontend handoff — Campus (proposal, no backend implementation)

Issue #11. Architecture: docs/campus-v1-architecture.md. Contract: contracts/openapi.v1.json. The frontend owns frontend/ and visual assets; only submit proposed changes to shared contracts in separate review. Existing unpublished work must be reconciled first. Do not build a competing orchestration API or database in the browser.

## Art direction

Warm, living original isometric 2.5D campus: circular garden around a central luminous globe/orbit, water, trees, stone paths, suspended greenery, soft sunlight; original hand-painted animated fantasy environment evoking the seven wonders through architectural motifs, not a copy of a studio, movie, character or protected asset. Rich and sophisticated, not a dark sci-fi dashboard. Operations remain legible: warm cream and deep forest panels, teal selection, amber needs-review, red failed/blocked, muted gray offline. Map never replaces accessible list. Use original/generated assets and retain licensing/provenance manifest.

The campus visually separates six logical buildings: S01 Runtime & Orchestration; S02 Agents & AI; S03 Storage & Assets; S04 Integrations & Connectors; S05 Identity & Access; S06 Observability & FinOps. D11 central Operative Rooms & Collaboration plaza links conversation, missions and review. A building is a view/filter, never a service deployment. Agent avatars and tokens represent observed presence only; no invented real-time positions or work. Storytelling animation may be decorative, isolated and stoppable.

## Screen architecture
- Campus overview: project selector, left navigation (Campus, Missions, Agents, Rooms, Decisions, Settings); central immersive map + legend and list toggle; right contextual mission/agent panel; recent activity/events strip. Top project and connectivity status; no unrelated marketing dashboard.
- Operative room: room context and objective, participants/availability, mission dependencies, messages/evidence, commands (create/queue/cancel, submit review if eligible, human decision if eligible).
- Mission board/detail: state groups (queued/running/review_required/accepted/blocked/failed/canceled), filter and selected mission; attempts, evidence, review and audit. Don't collapse failed/canceled into accepted. Retry is explicit.
- Agents: registry/presence/capabilities, last seen and unknown/offline, observed workload, adapter support. Unsupported connectors labeled, no fake provider status.
- Decisions: human approval inbox with evidence/independent review, expectedVersion and disabled action if insufficient permission/approval.
- Event timeline and FinOps: observed activity, filters and explicit unknown cost; logs sanitized; no false total.
- Settings: role and scope information only in first UI iteration; never render private keys. Demo labels remain visible whenever fixtures are used.

## Data/animation contract

Project selection -> GET snapshot (consistent cursor) -> connect SSE from cursor -> deduplicate by project+seq and refresh entity snapshot/projections as needed. On expired cursor/missing permissions or reconnect: banner, disable stale mutation as appropriate, refresh snapshot and resume. State from API only. All mutation calls use Idempotency-Key; optimistic version checks by contract; 409 reload and present reasons. Do not display acceptance until server confirms. Cancellation never presented as undoing external writes.
Frontend fetch adapter plus typed generated API client after contract freeze, with a clearly labeled fixture adapter for design and tests. For cookie session use same-origin authenticated streaming and CSRF for writes; no token query strings, localStorage secrets, or client authority checks as security boundary. All details from API, no invented permanent IDs. For early mock, read-only illustrative sample and local selection only.
Motion: ambient foliage/clouds/water and subtle optical parallax; never tie status to motion alone. Click building filters appropriate view; semantic buttons/keyboard equivalent, focus visible, text contrast; prefer reduced motion; no autoplay heavy video on mobile; assets optimized and lazy loaded. Higgsfield may create original decorative stills/loops after approval; preserve layer separation (background, structures, agent presence, UI labels).
Responsive: 1440 desktop main reference; constrained laptop collapses detail into drawer; mobile defaults to accessible list with optional pan/zoom map. Map labels stay readable at 100%; no critical command requires canvas/hotspot. Respect provider-specific generation costs/rights; no use of real personal photos/logos without authorization.

## Design review / proof
1. Reconcile frontend branch work and existing campus visual references with product owner. 
2. Produce desktop overview, mission/room detail, mobile list and empty/offline/error states.
3. Verify fixture-mode banner, building selection, project navigation, keyboard, contrast, reduced motion and coherent state mapping.
4. Integrate only after accepted API draft; test refresh and stale/cancelled state; prove real provider statuses rather than composed animations.
5. Submit frontend PR with file ownership, screenshots, asset provenance and CI. No deployment authorization inferred.

The low-fidelity clickable wireframe at docs/design/campus-wireframe.html provides layout and information hierarchy, not final art. Replace its schematic tiles with original art assets without changing domain contracts.
