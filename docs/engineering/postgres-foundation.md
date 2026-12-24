# CAMPUS-04 — PostgreSQL foundation (part 1)

Status: schema and isolated qualification only. See #5; not runtime-integrated.

## Reuse decision

- Adopt for migration tooling: [dbmate](https://github.com/amacneil/dbmate), MIT, 2.39.0 pinned with npm integrity lock in a tooling-only package. Plain transactional SQL, explicit migration lock and repeatable migrate; no production service dependency. The CLI was executed locally. It does not replace database backup or schema review.
- Considered [node-pg-migrate](https://github.com/salsita/node-pg-migrate); valid Node/Postgres migration framework, but no need to couple migration execution to the runtime package or add a JS schema DSL. Keeping the tool lock independent avoids conflicting with the identity PR.
- Defer Graphile Worker versus a minimal leasing adapter until the coordinator/worker workload is proven. No queue framework, broker or new service in this PR.

## Scope and invariants

The migration creates workspaces, scoped principals, workspace/project role grants, projects, rooms, events, outbox and the idempotency key ledger. Every project reference uses the same workspace/project ancestry; a project grant can only refer to an existing workspace role. Revocation and token/grant intersection remain application responsibilities. A workspace principal is not automatically permitted to post into any project.

Events receive a bigint cursor from a serialized update of the project row. An ordinary INSERT appends the event and creates the outbox row within the caller transaction. Rollback removes both and reverts the cursor. Project-local cursor, never a global sequence. Direct UPDATE/DELETE/TRUNCATE of the journal is blocked by triggers for ordinary use. A privileged owner can still bypass triggers; this is not tamper-proof auditing.

Commands must reserve/read the idempotency key, compare the canonical request SHA-256, mutate state and append event in one transaction. Do not use INSERT ON CONFLICT DO NOTHING on the event journal (a BEFORE trigger can allocate a cursor even when insertion is suppressed); do not expose arbitrary SQL to clients. A unique ledger key alone is not full replay/conflict handling. The later adapter will own transaction boundaries, expiry policy, duplicate responses and scoped authorization.

The schema is purposefully not an authorization boundary for SELECT. Composite keys prevent mismatched ancestry; safe scoped query predicates, runtime roles/grants and cross-project read denial tests still need implementation and independent review. No real identity/provider tokens, customer data or production database used.

## Migrate and recovery

Use PostgreSQL 16 in CI (pilot production version and backup destination remain to be approved). On a dedicated disposable database set DATABASE_URL externally, then:

```sh
npm ci --prefix db-tools --ignore-scripts
db-tools/node_modules/.bin/dbmate --migrations-dir migrations --no-dump-schema --migration-lock migrate
```

Run once again to verify the migration ledger skips the applied version. Use a dedicated migration role; do not let the API perform migrations or run as owner. Applied migration files are immutable; use a new corrective migration. Down intentionally fails rather than deleting the journal. Before any approved live migration: backup, verify restore to isolated environment, record exact version and confirm rollback/forward-fix plan. No automatic migration or deployment on application startup.

## Evidence and remaining work

- SQL fixture checks ancestry and role FKs, per-project cursor, event/outbox rollback, scoped replay, append-only trigger and duplicate ledger key.
- Server CI runs migration twice, fixture, concurrent inserts in distinct sessions, logical dump/restore to another disposable database, replay/next sequence and outbox trigger after restore. Green CI is required before claiming those tests passed.
- Next part: scoped TypeScript persistence/authorization adapter, mission/dependency/attempt/review storage with cycle and fencing invariants, atomic idempotency handler, concurrency tests for claims/leases, outbox dispatch retry/reconciliation and least-privilege role tests. Then pilot-level restart, backup/restore RPO/RTO and independent review. #5 remains open; no API change or deployment here.

Workspace-level commands such as project creation need a separately scoped idempotency key: the current project-scoped ledger cannot reserve a key for a project that does not exist yet.

### Qualification lesson — restore-client version mismatch

Run 51601600981 passed migration, integrity and concurrent writes but failed restore because the runner's newer pg_restore generated SET transaction_timeout, unsupported by PostgreSQL 16. Correction: run pg_dump/pg_restore from the actual service image, not the ambient runner. Print both client versions, preserve the mandatory restore step and fail on any restore error. Generalized: pin backup tooling to the target server major and exercise restore against that exact major before release.
