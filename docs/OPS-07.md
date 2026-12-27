# OPS-07-M01 — Kitchen operations foundation

Base develop: a1d51e13b0b1a767d3a4c72653724689a76a84ae.

## Implemented (isolated, not wired into HTTP)
- server/kitchen.js: role guard for trusted server-side actor (kitchen or manager), active queue excludes unpaid and terminal orders, history with bounded pagination and literal case-insensitive ID/session/invoice search. No contact fields or private tracking tokens returned.
- Strict paid -> preparing -> ready -> completed progression, expected prior state required. Staff cannot mark paid, cancel, refund or reopen an order. SQLite transaction combines state change, actor-attributed audit record and injected synchronous outbox writer. Provider dispatch belongs after commit.
- initKitchenAudit creates a local SQLite audit table; DB-06 must own production migration, immutable audit retention/access and PostgreSQL concurrency design.
- tests/kitchen.test.js: isolated in-memory SQLite fixtures covering role rejection, privacy, filtering, pagination, stale/invalid transitions, audit attribution, rollback and outbox insertion.

## Verification
Node 22.16.0: node --check server/kitchen.js PASS; npm run check PASS; npm test PASS (14/14, including 11 existing and 3 new tests). Executed using local source with the relevant baseline and two added code/test files verified against GitHub blob hashes. Browser tests not run; no new browser or HTTP route exposed. No provider or production tests.

## Integration plan and acceptance gates
1. CORE-00 / DB-06: agree schema and migration ownership, split payment and fulfillment states, add durable version/concurrency guard, audit retention, staff identity and transaction contract. SQLite audit table is not a production migration.
2. OPS-07: implement verified individual staff identity, session expiration/revocation, server-side RBAC, authentication throttling, CSRF protections if using cookies, and negative HTTP tests. Never accept actor or role from client payload. Replace shared demo bearer-token path before live use; existing route is unchanged in M01.
3. UI-01 / OPS-07: coordinate staff-specific route and UI, avoid overwriting storefront changes. Expose queue/history with paging, timestamps, invoice/session references, expected state and stale-write feedback; integrate audit access for authorized management. Test mobile, keyboard and concurrent operators.
4. CORE-00 / UX-02 / SMS-04 / DB-06: confirm pickup address, timezone, hours, closure rules, slot duration, order-size capacity unit and staffing policy. Reserve capacity and validate item availability transactionally across both channels; define expiry and late payment handling. Do not invent values.
5. PAY-03: authoritative refund/cancel/dispute evidence, partial refunds and exceptional orders preserve original fulfillment and payment history; do not let staff assert payment evidence.
6. MSG-05: agree synchronous transactional outbox writer and stable event IDs, consent/opt-out and post-commit dispatch; no provider calls inside DB transaction. M01 callback contract must be reviewed and wired; no actual messages sent.
7. QA-08: run integration/browser/security tests on integrated branch; require approved operating policy and staff credentials before production.

## Limitations and decisions
This milestone intentionally avoids edits to server/index.js, server/db.js, web/src/app.js and shared docs to minimize cross-workstream conflicts. The isolated service is not a security boundary until authenticated routes call it; the prototype admin endpoint remains unchanged. Roles are proposed, not approved staffing policy; both have same limited permissions in this slice. Audit is append-only through this service, not tamper-proof at DB level. Offset paging is a prototype and can shift under new orders; production needs cursor/index strategy. Outbox callback must be synchronous and same-transaction; it is an internal trusted dependency, not a provider integration. History can display preexisting exceptional rows but does not create/reconcile them. No pickup, stock or capacity controls or policy values are implemented. No live operations, secrets, merges, or deployments.
