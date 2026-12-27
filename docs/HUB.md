# Project coordination hub

Canonical project name: Ace Boudin Ball Express. This chat is the coordination hub; use focused feature chats as workstreams, bring their decisions and test evidence back here. Chats are not assumed to synchronize automatically. Commit changes to a single repo and avoid overlapping edits to shared files.

| ID | Workstream | Scope and acceptance gate |
|---|---|---|
| UI-01 | Figma parity & catalog | Export frames, assets, exact menu, variants, prices; match desktop/mobile screenshots and all interaction states. Blocked on design access. |
| UX-02 | Guest ordering | Menu, cart, checkout, contact choice and accessible error handling; no account; mobile and desktop browser tests pass. |
| PAY-03 | Stripe & invoices | Order-bound session/invoice IDs; signed, deduplicated payment evidence; sandbox receipt, expiration, refund, reconciliation. |
| SMS-04 | Text ordering | Verified Twilio webhook, deterministic text order, review/payment link, opt-out/opt-in, delivery tracking and abuse controls. |
| MSG-05 | Notifications | Transactional SMS/email, consent audit, durable retry and delivery reporting; provider sandbox validation. |
| DB-06 | Persistence / Aiven | PostgreSQL schema migration, TLS, least privilege, backups, transaction/concurrency tests; SQLite stays local. |
| OPS-07 | Kitchen operations | Staff roles, order board, pickup instructions, hours, capacity, stock, cancellations and operational policy. |
| QA-08 | Release & deployment | Security, browser, mobile, accessibility, Stripe sandbox, SMS/email tests, environment gates and rollback. |

Feature chat handoff template: workstream ID; goal; decisions made; files touched; API changes; acceptance tests; actual outcomes; blockers; dependency/next action. Use root AGENTS.md to orient Codex. No cross-chat automation or GitHub repository creation was performed for this zip.

Initial decisions: single-kitchen pickup; no customer login; hosted Stripe Checkout instead of self-hosted card inputs; fixed-order status progression; structured SMS grammar; SQLite local; Twilio/SendGrid assumed; illustrative branding and catalog. Unconfirmed: exact menu/variants/prices, brand assets, location and kitchen pickup constraints, business tax, notification sender, deployment target and staff access policy.

## Current status (supersedes initial ZIP notes)
All seven foundations merged into develop at e1470a26bbeb428965ab8f96264410d2668ab6f2. See INTEGRATION-REGISTER.md and CODEX-HANDOFF.md. QA-08 release gates remain open; exact Figma parity and production business configuration remain outstanding.
