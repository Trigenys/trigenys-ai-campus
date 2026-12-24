# Campus V1 API qualification

Status: owner-ratified architecture; wire contract pre-release, with automated shape qualification. No Campus runtime endpoints have been implemented beyond /health.

- Source: openapi.v1.json (OpenAPI 3.1).
- Generated typed bindings: generated/api.ts (paths, operations, components). Never hand-edit. Use `import type { paths, components, operations } from "../contracts/generated/api.js"` with path relative to your module.
- Fixture-only examples: fixtures/v1.json. Every schema and operation has a synthetic example. These examples are independently illustrative, not an end-to-end mission history or real usage. Frontend fixture adapter must label demo mode. A live adapter must perform authorized calls, and UI state must come from server results.
- Generate: `npm ci --ignore-scripts && npm run contract:generate`.
- Validate: `npm run check` verifies the OpenAPI generator and committed bindings, validates fixture requests, responses, errors and SSE using standard Draft 2020-12 JSON Schema, enforces operation IDs/path declarations/idempotency headers, rejects malformed and authority-spoofing inputs, and runs existing TypeScript/health smoke tests.
- CI compares the exact PR base revision against candidate V1 to reject removal or structural modification of existing wire operations and schemas. This gate is intentionally conservative, allows documentation and additional operations/schemas, and is not a complete semantic or behavioral API compatibility analyzer. Breaking changes require a reviewed versioned contract; no bypass by changing prose.
- Auth, tenant isolation, approval checks, actual HTTP/MCP implementations, idempotency storage, transactional lifecycle, and Postgres behavior are separate acceptance criteria of #4–#7. Shape tests cannot certify runtime authorization or state-machine invariants.
- Example SSE event uses decimal-string project sequence; `id` matches JSON `seq`. On expired cursor (410), reload authorized snapshot. Keep tokens out of event URL query params.
- Reuse: official openapi-typescript (MIT) for deterministic types and integrated Redocly lint, Ajv + ajv-formats (MIT) for JSON Schema 2020-12 validation. Exact versions and npm lockfile; install scripts suppressed. No paid service or provider integration introduced. See #3.

Contract version 0.1.0-draft remains pre-release pending integration and owner acceptance; generated types offer a stable candidate surface to Duet while the backend is implemented.
