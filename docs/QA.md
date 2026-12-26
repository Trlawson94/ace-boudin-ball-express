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
