# Codex refinement backlog
Priorities are proposed implementation order, not completed acceptance gates.
 
## P0 — establish a working baseline
- Run npm run check, npm test, local HTTP smoke and browser smoke against latest integrated develop; fix failures before larger refactors. Record exact SHA and commands.
- UI: retrieve original Figma frames/assets/fonts, compare at exact reference widths; finish variants, customization, cart, checkout, responsive and accessible states. Do not claim 1:1 until measured. Obtain approved menu, combo/platter/by-ball pricing and assets; retire legacy demo SKUs only with approval.
- UX: validate guest contact, consent, quote changes, duplicate/reload/recovery, pickup snapshots and private tracking/invoice links.
- DB: execute real disposable PostgreSQL migrations 001–003 twice, rollback/integrity and HTTP flows; validate Aiven TLS and least privilege in approved test environment. Generate lockfile.
- PAY: Stripe sandbox Checkout/invoice, expiry, lost response, replay/out-of-order evidence, refund holds, reconciliation; pin API version and maintained SDK.
- SMS/MSG: Twilio registration and signed inbound/status, STOP/START, consent races, delivery callbacks, SendGrid signed events, uncertain acceptance and retries; fake providers first, sandbox only with approval.
- OPS: validate kitchen/manager authorization, stale transitions, atomic audit/outbox, shared intake controls. Harden staff sessions, credential rotation, shared-token fallback, token storage, PII redaction and rate limits.
- Business owner must approve address, hours, instructions, tax, menu, allergens, capacity, cancellation/refund, privacy and retention policies. Never invent them.
 
## P1 — modernization and operational completeness
- Maintained React/Vite and provider SDKs; preserve design and API contracts.
- Native async PostgreSQL repositories, fine-grained locking, multi-worker claims and recovery, migration drift/checksums, SQLite import/reconciliation, backup restore drill.
- Pickup slots/capacity, inventory, authorized refund/cancellation and hold resolution, reconciliation/payouts, contact ownership, staff identity/RBAC, retention and monitoring.
 
## Release gates (mandatory before production)
- Full regression, browser/mobile/accessibility, security and dependency review, provider sandbox acceptance, real PostgreSQL concurrency and recovery, CI/CD, rollback, operational UAT and explicit owner approval. No live transactions, messages, provisioning or deployment without authorization.
