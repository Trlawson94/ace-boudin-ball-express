# AGENTS.md — Codex / inline agent onboarding

## Mission and non-negotiables

Build Ace Boudin Ball Express into a guest-first pickup ordering platform for a rented commercial kitchen. Web and inbound SMS orders must converge on a single authoritative order record. Require at least one order-notification contact at checkout; never require customer registration. Phone contact needs explicit transactional consent. Never mark paid from a browser redirect; use authenticated provider evidence. No sensitive keys, customer data, card data, or live operations in tests. Never invent menu, prices, pickup details or Figma measurements. Treat the root hub chat as decision coordination; keep this repo as the implementation source of truth.

## Source design

Figma: https://www.figma.com/design/OUKwKyroVS1WWuS94J5nj2/Untitled?node-id=1-2&t=v3uNh0tV7gCtXuR8-0

Design retrieval was blocked in the initial build. UI-01 subsequently implemented partial Figma alignment and four signature items; exact assets, variants and screenshot parity remain outstanding. First design task: retrieve frame exports, inspect components, text styles, dimensions, images, variants, menu and mobile/desktop states. Record approved tokens and assets, then compare rendered screenshots at exact frame widths. Do not remove demo labels until verified.

## Repository map

- `web/index.html`, `web/src/app.js`, `web/src/styles.css`: React class components and responsive design. `web/vendor`: legacy UMD React for offline boot; upgrade to maintained React/Vite when network available; preserve testable flow.
- `server/menu.js`: catalog source; approved changes only. `server/domain.js`: pure pricing, contact, SMS grammar and status validation.
- `server/index.js`: native HTTP routing, order lifecycle, idempotency, signed webhooks, staff auth, outbox dispatch. `server/providers.js`: Stripe/Twilio/SendGrid REST adapters and signature checks. `server/db.js`: shared SQLite/PostgreSQL persistence and transaction helper; see docs/ARCHITECTURE.md.
- `tests/app.test.js`: offline unit and HTTP integration tests. `tests/browser.py`: optional Playwright smoke suite. `docs/QA.md`, `docs/HUB.md`: test evidence and workstream ownership.

## Start and verify

Run `npm start` with Node 22.13+; default localhost:3000, no install. `npm run check`, `npm test` after each change. Optional `python tests/browser.py` on a machine permitting local Chromium navigation. Keep test keys fake and DB isolated; browser smoke test uses temp SQLite. Test error states, duplicate events, bad signatures, and unpaid status as well as happy paths. Check actual screenshots, keyboard navigation and mobile overflow. Update QA evidence with commands and observed outcomes, not predictions.

## Contracts

Money: integer cents; tax basis points; ignore client prices. Contact: at least one normalized valid email/phone, with SMS consent; never put PII into cart/local storage or public response. Token is secret bearer capability, not public order ID; use private links only. `POST /api/checkout` with `Idempotency-Key` creates/reuses order, returns URL/token. `POST /api/resume` receives tracking token. `GET /api/orders/:token` returns status and non-contact summary. Staff routes require `Authorization: Bearer ...`. `POST /api/webhooks/stripe` uses raw body and signature; Twilio webhook verifies exact URL plus sorted params. Payment path: awaiting_payment → paid → preparing → ready → completed. Refund evidence and financial holds are supported; refund issuance and cancellation workflows remain outstanding. Demo payment endpoint must remain unavailable in live mode. Preserve price snapshots and immutable event identities.

## Work rules

1. Read README, HUB and QA before changes; identify workstream and acceptance criteria.
2. Keep feature branches scoped; update API contracts and tests in the same change. No silent changes to user-facing behavior or provider semantics.
3. For production DB work, create migration and repository abstraction before Aiven Postgres integration; use TLS CA verification, transactional outbox, row locking, unique constraints and isolated integration test database. SQLite is intentional for local prototype.
4. Payment work must test Stripe sandbox, retry, duplicate and out-of-order events, invoice association, expired sessions and refunds. Prefer maintained provider SDKs in production. Notification work must test consent, STOP, delivery failures, sender registration and queue recovery; never promise exactly-once delivery.
5. Document any assumptions, security limitations and untested items. No live deployment, real payment or messaging without explicit approval.

## Current integrated baseline
Seven foundations merged at e1470a26bbeb428965ab8f96264410d2668ab6f2. Start with [Codex handoff](docs/CODEX-HANDOFF.md), [refinement backlog](docs/REFINEMENT-BACKLOG.md) and [integration register](docs/INTEGRATION-REGISTER.md). Historical test results are not final integrated acceptance. QA-08 and actual PostgreSQL testing deferred to Codex, mandatory before production. Use scoped branches from latest develop; preserve main. No live operations without explicit authorization.
