# Ace Boudin Ball Express — v0.1.0 foundation

**Runnable local prototype, not a production launch or Figma-exact implementation.** Initial Figma access was blocked; UI-01 later implemented partial alignment and four signature items. Exact visual parity and commercial catalog approval remain outstanding. Replace them with approved source assets. No real transactions or messages occur in default demo mode.

## Quick start

Requires Node.js 22.13+ (tested 22.16.0). No npm install, external CDN, database server, or service credentials are required. Use the latest develop branch of the GitHub repository, then:

```sh
npm start
```

Open http://localhost:3000. Add a menu item, continue to guest checkout, enter a test email or mobile number with consent, continue to demo payment and click **Simulate successful payment**. Save the private tracking link. Open http://localhost:3000/admin in another tab and enter `local-demo-admin`. Advance the order through preparing, ready, completed. Refresh tracking. Demo outbox entries are recorded as simulated, not sent. Stop the process with Ctrl+C. Local database is `data/orders.sqlite`.

```sh
npm run check
npm test
# Optional browser test, requires Python Playwright and a Chromium binary:
python tests/browser.py
```

Set `CHROMIUM_PATH` if Chromium is not `/usr/bin/chromium`. Initial browser navigation was blocked; an older UI-only CI smoke subsequently passed. The final integrated tree has not been browser-tested.

## Implemented

- React storefront, responsive menu, category filter, browser-local cart (no contact data), quantity and price summary.
- Guest checkout requires email or mobile phone or both. Phone requires explicit order SMS consent. Server validates input and recalculates every price in integer cents.
- Orders have private random tracking tokens; no customer login. Staff dashboard uses a bearer token. Payment state and kitchen fulfillment state are tracked.
- Stripe Checkout Sessions adapter enables invoice creation, associates an internal order ID with session and invoice metadata, and persists Stripe session and invoice identifiers. Signed Stripe webhooks verify payment amount, currency and session before kitchen fulfillment. No card details stored by app. The hosted Stripe UI may separately request an email for payment/receipt even for phone-only contact.
- Signed Twilio inbound webhook supports `MENU`, `ORDER 2 aceclassic`, `CONFIRM <code>`, `CLEAR`, `HELP`, `STOP` and `START`. ORDER quotes the shared catalog; CONFIRM creates one unpaid order and returns a private review/payment link. Transactional consent and opt-out events are persisted. The existing PAY-03 payment and invoice lifecycle is shared. Provider-side opt-out must be configured and tested. See `docs/SMS-04.md`.
- Transactional updates at payment, preparing, ready and completion; Twilio SMS and SendGrid email adapters. No marketing. Durable attempts, bounded retries and signed delivery callbacks are implemented; uncertain sends require reconciliation, not exactly-once delivery.
- SQLite durable local persistence, no Aiven connection necessary for demo. Node built-in HTTP server and SQLite. React 16.0.0 / ReactDOM 16.0.1 UMD bundles from local environment permit a zero-install demo; upgrade to a supported current React release and standard build toolchain before production.

## Live integration — not yet validated

Copy `.env.example` to `.env`. Configure approved menu, actual pickup location/hours, policy disclosures and tax, then set `CATALOG_APPROVED=true` only after review. Set `DEMO_MODE=false`, an HTTPS `PUBLIC_URL`, explicit `TAX_BPS` (basis points), strong unique `ADMIN_TOKEN` (32+ chars), and all service credentials. Keep keys server-side and out of Git. Use Stripe test keys first. Configure `/api/webhooks/stripe` for the event subscriptions listed in `docs/PAY-03.md` (including Checkout, invoice, charge, refund and payment-failure events); configure Twilio inbound POST `/api/webhooks/sms` with the exact public URL; verify sender and use approved messaging registration/opt-out setup; verify SendGrid sender. See `docs/QA.md` and `docs/HUB.md` before live traffic.

The PAY-03 foundation adds private Stripe-hosted invoice access, safe replacement of verified expired/unpaid Checkout Sessions, payment evidence, refund holds and basic reconciliation identifiers. Refund issuance, business cancellation policy, full reconciliation, capacity scheduling, inventory, production staff identity, verified contact ownership, privacy/retention and delivery reconciliation are not complete. See `docs/PAY-03.md` for limitations and verification evidence. Do not expose demo staff token publicly. Demo binds loopback; live needs HTTPS reverse proxy, persistent storage, backups and abuse protection. No actual Stripe, Twilio, SendGrid, Aiven or production deployment was tested.

Docs: `AGENTS.md` (Codex onboarding), `docs/HUB.md` (feature workstreams and decisions), `docs/QA.md` (executed tests and launch gates).

Notification queue and signed delivery callbacks: see `docs/MSG-05.md` for the integration, configuration and remaining limitations. No production messaging approval is implied.

## Database foundation (DB-06)
SQLite remains the default zero-install demo. PostgreSQL/Aiven is selected explicitly with DB_ENGINE=postgres; live mode requires PostgreSQL. Install the optional pg dependency and run approved migrations before starting. See [docs/DB-06.md](docs/DB-06.md) for configuration, TLS, migration commands, readiness, limitations and recovery. No production database has been provisioned or tested.

## Kitchen operations (OPS-07)
Open /admin and enter the configured staff bearer token (demo: local-demo-admin). Individual staff credentials, manager settings, shared order queue and history, financial eligibility, delivery visibility and audit records use the existing runtime database. PostgreSQL requires migration 003 before startup. See [docs/OPS-07.md](docs/OPS-07.md). No production pickup address, hours, slot capacity or policies are supplied.

## Current handoff
All seven foundational workstreams integrated. Start with [Codex onboarding](docs/CODEX-HANDOFF.md), [architecture](docs/ARCHITECTURE.md), [integration register](docs/INTEGRATION-REGISTER.md), [roadmap](docs/DEVELOPMENT-ROADMAP.md), [backlog](docs/REFINEMENT-BACKLOG.md) and [deployment preparation](docs/DEPLOYMENT.md). No final integrated acceptance or production authorization.
