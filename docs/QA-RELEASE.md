# QA-08 release readiness and deployment runbook

Status: prototype; no production approval. This file supplements docs/QA.md (historical v0.1.0 evidence). QA-08 is responsible for independent verification, not business-policy decisions or provider implementation.

## Evidence as of 2026-12-26

- develop a1d51e13b0b1a767d3a4c72653724689a76a84ae: all 19 baseline archive files matched GitHub blob hashes. Local Node 22.16.0: npm run check passed, npm test 11/11 passed. Browser navigation blocked by environment (ERR_BLOCKED_BY_ADMINISTRATOR).
- UI-01 head 433ccc7d4c9e7f344c89e9ca336463a59346ec64: GitHub Actions run 52035559857 job 160892028722 checked out this exact SHA; syntax, 12/12 tests and browser smoke at 1440x900 and 390x844 passed. This evidence does not apply to other revisions or prove visual parity. PR #1 remains subject to CORE-00 approval and verification of the current head.
- QA-08: six additional regression cases passed locally against the hash-matched baseline (17/17 total): security headers/no-store, staff authorization, malformed/oversized payloads, request throttling, tampered signatures and transaction rollback. Tests use fake credentials and isolated in-memory SQLite. No live traffic.
- CI now checks the triggering revision, not the old fixed UI SHA. Syntax checks are not full semantic lint. npm dependency audit is conditional on a lockfile; current vendored React and Python tooling are not covered by npm audit. Do not describe the application as dependency-audited.
- Provider sandbox, multi-browser, accessibility, visual parity, Aiven, staging and production verification remain open.

## Prioritized risk register

| Priority | Finding | Owner / acceptance |
| --- | --- | --- |
| P0 | Shared bearer staff token; no individual RBAC, revocation or attributable audit trail | OPS-07: staff identities, least privilege, audit logs, negative authorization tests |
| P0 | Demo is default; live configuration checks presence but not credential class, approved endpoint ownership or deployment environment | CORE-00/PAY-03: fail-closed release environment, isolated test keys, explicit environment approval |
| P0 | Stripe checkout events validate amount/session/currency, but invoice.paid can associate invoice solely by metadata/amount/currency; out-of-order and refunds unverified | PAY-03: bind invoice to verified provider session/customer, sandbox lifecycle, reconciliation and retries |
| P0 | Tracking token in URL, raw inbound body and contact/outbox data persisted; retention, log redaction, encryption, access controls unverified | DB-06/UX-02/OPS-07: redaction and retention policy, secret link handling, backup/restore, access review |
| P0 | SQLite and in-process throttling/outbox are not horizontally safe; webhook paths bypass generic throttling | DB-06/MSG-05/SMS-04: durable queue, proxy-aware distributed abuse controls, replay tests and load test |
| P0 | No approved pickup details, catalog, taxes, refund/cancellation policy, or production deployment target | CORE-00/UI-01/OPS-07: documented business acceptance |
| P1 | Legacy vendored React; no lockfile or comprehensive dependency audit; CI action tags not immutable | UI-01/QA-08: supported toolchain, lockfile, verified action SHA pins, automated ecosystem scans |
| P1 | Custom webhook signature parsing, including SMS duplicate parameter handling and malformed signed JSON | PAY-03/SMS-04: provider SDK parity, duplicate parameter/invalid event tests and exact endpoint configuration |
| P1 | Outbox has bounded attempts but no backoff/dead-letter workflow or delivery reconciliation | MSG-05: sandbox callbacks, retry/STOP tests, failure alert |
| P1 | Browser smoke is Chromium only; visual parity, keyboard, screen reader, contrast and reduced motion unverified | UI-01/UX-02/QA-08: reference-width screenshots, Firefox/WebKit, manual accessibility |
| P1 | No verified infrastructure, secret scanning enforcement, dependency inventory, monitoring or restore drill | QA-08/CORE-00: platform selection and signed-off release evidence |

This is a source review, not a penetration test. Avoid overlapping edits to server/index.js or provider/domain code until workstream owners agree on contracts. Existing tests verify controls, not their production sufficiency.

## Staging and production procedure (provider-neutral; not executed)

1. CORE-00 selects hosting platform, domain, regions, database, email/SMS senders, deployment identity and incident owners. Staging must have its own account/environment, database, endpoints, credentials and synthetic contacts. No real customer records or live charges.
2. Protect develop/main; require reviewed PRs and green checks on the exact merge revision; require environment-specific approval and restrict production deploy permissions. Use an immutable artifact or image tagged with Git SHA, lock dependencies, scan and retain the previous artifact. Never deploy from a mutable branch reference.
3. Configure secrets in the hosting secret store (never Git or logs); use least privilege, TLS verification, HTTPS ingress, body/timeout/rate limits, correct webhook URLs and private database connectivity. In public staging disable demo payment/staff defaults or restrict access; use provider sandbox mode and separate notification test recipients. Verify fail-closed startup before serving requests.
4. Back up database and verify a restore in an isolated environment. Review migration compatibility, record migration version, deploy to staging, run smoke/negative tests and sandbox scenarios. Confirm that paid orders only follow authenticated provider evidence.
5. Obtain explicit CORE-00 release approval. Deploy the exact approved revision; run post-deploy health/readiness and synthetic smoke checks without live charges. Verify monitoring, alert routing and operational owner acknowledgement.
6. Monitor error rate, latency, checkout conversion/errors, signature failures, webhook retries, unpaid/paid mismatch, outbox backlog/failed sends, DB connections/storage and backup age. Logs must omit contact data, tokens and secrets. Set thresholds and paging owners from staging measurements; do not assume monitoring is configured.
7. On critical errors, unauthorized access or payment inconsistencies: stop accepting new orders, alert incident owner, preserve redacted evidence, reconcile provider state before resuming, roll back to last approved compatible artifact. Never blindly reverse database migrations or replay payments/messages. Restore data only with approval and documented recovery point; verify order/payment integrity.

## Release checklist (all unchecked unless revision-specific evidence is attached)

- [ ] CORE-00 approves catalog, pickup, tax, consent and refund/cancellation policies.
- [ ] Exact candidate SHA, PR and CI logs recorded; unit/API and desktop/mobile browser pass.
- [ ] Firefox/WebKit, keyboard, contrast, screen reader and Figma reference screenshots reviewed.
- [ ] Dependency/secret scans cover npm, vendored assets, Python and CI actions; high risks resolved or explicitly accepted.
- [ ] Staff authorization and audit, token privacy, validation, abuse controls and log redaction pass.
- [ ] Stripe sandbox: checkout, invoice association, signatures, duplicate/out-of-order events, expiration, refunds, reconciliation.
- [ ] SMS/email sandbox: consent, STOP/START, HELP, signed webhooks, failures, retries, delivery receipts and suppression.
- [ ] Aiven: TLS, least privilege, migrations, concurrency, retention, backup and restore.
- [ ] Staging deploy, health checks, alarms and rollback/restore drill verified.
- [ ] CORE-00 explicitly approves production deployment; production smoke and incident owner recorded.

## Milestones

- QA-08-M02: baseline reproduction, CI revision correction, additional security tests, release risk register and draft runbook.
- QA-08-M03: integrate approved UI/UX changes; browser evidence on exact merge candidate, expand cross-browser/accessibility and dependency/secret scanning.
- QA-08-M04: coordinate isolated provider and database integration tests with PAY-03, SMS-04, MSG-05 and DB-06.
- QA-08-M05: configure approved staging, monitor, rehearse rollback/restore and obtain release approval. No production deployment without explicit approval.
