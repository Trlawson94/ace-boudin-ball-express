# QA-08 local development baseline

The authoritative `develop` checkout was `c0fb17a5d3d65bf1d2ce32495eae6dde68242384`. The scoped branch was verified on macOS with Node 22.21.1, demo mode, isolated SQLite and synthetic contacts. The standalone server used `127.0.0.1:3141` because port 3000 was occupied.

| Check | Observed result |
|---|---|
| `npm run check` | Passed. |
| `npm ci --ignore-scripts --no-audit --no-fund` | Passed with the committed lockfile and installed the pinned optional `pg` 8.16.3. SQLite demo startup still requires no dependency installation. |
| `npm test` | 41 passed, 0 failed or skipped. The original loopback-enabled run had one stale-quote fixture failure. The fixture now submits a truly stale quote, and the replay check restarts the app on the same disposable SQLite file with a changed tax rate. |
| Standalone HTTP smoke | Readiness returned `{"ready":true}`; the storefront and kitchen dashboard both returned HTTP 200. The automated HTTP suite also exercised authoritative pricing, private tracking, consent, SMS confirmation, demo payment, kitchen authorization and fulfillment, and the notification outbox. |
| `python3 tests/browser.py` | Passed with Playwright 1.60.0 and Chromium headless shell 148 at 1440×900, 1006×694, 390×844 and 320×740. Checked focus, category filtering, cart persistence, required guest contact, SMS consent, demo payment, staff transitions and private tracking. The initial system Chrome run stalled at navigation. |
| Screenshot review | Captured storefront, cart, customization and checkout states at the tested sizes. Inspected the 1006×694 menu and 390×844 checkout screenshots. |
| Figma parity | Deferred by request. Figma MCP returned the Starter-plan quota error for both design context and screenshot. Direct retrieval returned HTTP 403. |
| Disposable PostgreSQL | Passed on PostgreSQL 17.12 using `pg` 8.16.3. Applied migrations 001–003 with `npm run db:migrate` and reran the same command against the migrated database. `npm run db:test` passed uniqueness and foreign-key checks with rollback. `node db/tests/runtime-smoke.mjs` passed adapter read/write and rollback. |
| PostgreSQL HTTP smoke | Passed in demo mode with synthetic fixtures. Covered readiness, concurrent same-key checkout replay, signed SMS draft and confirmation, private tracking, the unpaid fulfillment gate, demo payment, kitchen transitions, audit, and the simulated outbox. The rerun used the real demo notification adapter with outbound HTTP blocked and checked both simulated delivery and normal suppression of superseded updates. |

Release acceptance remains open. Mocked provider coverage is recorded separately from actual Stripe, Twilio, SendGrid and Aiven validation. Full accessibility, cross-browser, recovery and production checks are still pending.

## Historical evidence

# QA evidence — v0.1.0

Environment: Node 22.16.0, local SQLite in memory; no live provider keys. Automated provider HTTP lifecycle tests use fake adapters and locally generated signed webhooks, not Stripe/Twilio sandbox traffic.

| Check | Observed result |
|---|---|
| `npm run check` | PASS — server and frontend JavaScript syntax |
| `npm test` | PASS — 11 unit / HTTP integration tests |
| `python tests/browser.py` | BLOCKED — Chromium returned ERR_BLOCKED_BY_ADMINISTRATOR navigating to local site; attempted test harness also blocked. No browser interaction or visual parity claim. |
| Figma frame inspection | BLOCKED — connected plugin did not expose file-reading action; public retrieval unavailable. |
| Live services | NOT RUN — Stripe, Twilio, SendGrid, Aiven, HTTPS production deployment |

Tests cover authoritative price & tax, duplicate SKU normalization, malformed quantities, contact normalization/required fields/SMS consent, SMS grammar, missing live credentials, order idempotency and private tracking, status transition checks, staff authorization, demo payment replay, notification outbox creation, invalid input handling, mocked live Stripe webhook amount/session matching and replay, signature rejection, Twilio SMS replay and STOP/START, static file serving. Initial SMS test used unrealistic short fake MessageSid; corrected fixture and reran suite.

## Release gates (not passed)

- Replace sample catalog and all unapproved branding/assets, verify Figma screenshot parity and layout at reference sizes. Test keyboard, screen reader, contrast, reduced motion, small viewport, Safari/Firefox, and mobile browser checkout.
- Upgrade legacy React, pin maintained dependencies and audit supply chain. Adopt provider SDKs and pin Stripe API version. Verify sandbox session/invoice lifecycle incl out-of-order events, stale sessions, duplicate submission after reload, refund, customer-facing invoice delivery and reconciliation.
- Test real Twilio opt-out/help registration, message delivery status, phone-only contact behavior with Stripe, valid email deliverability, consent audit and contact ownership/rate-limit abuse. Provider messaging can duplicate if crash happens after send and before local success commit. Add production queue, retry backoff, dead-letter review and delivery callbacks.
- SQLite is single-process only; migrate to Aiven PostgreSQL if deploying multiple processes; add backup/restore, data retention, privacy review, encryption, observability, production secrets management, robust staff identity and audit logs. Staff token is coarse prototype access, no per-person attribution.
- Confirm actual pickup location, hours, capacity, allergens, tax, cancellation/refund policies, local business requirements. No customer-facing contact details or pickup address were supplied. Add order expiration, refund/cancellation handling, inventory/capacity controls, monitoring and deployment rollback before accepting live payments.

## CORE-00 final integration status
Application baseline e1470a26bbeb428965ab8f96264410d2668ab6f2. Earlier UI CI browser smoke passed at 433ccc7d4c9e7f344c89e9ca336463a59346ec64 (run 52035559857); not the final tree. DB-06 reported 6/6 focused tests; MSG-05 reported 14/14 focused tests; OPS-07 reported isolated SQLite/mock checks, not full HTTP tests. See workstream evidence. Final npm check/test, HTTP/browser, real PostgreSQL, sandbox providers, regression, CI/CD and production acceptance outstanding. Earlier release-gate descriptions reflect initial prototype; current implemented features and remaining gaps are in ARCHITECTURE.md and REFINEMENT-BACKLOG.md.
