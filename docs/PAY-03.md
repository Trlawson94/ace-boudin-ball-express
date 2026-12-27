# PAY-03 — Stripe payment integrity

## M01 (partial workstream; not launch approval)

Base develop: a1d51e13b0b1a767d3a4c72653724689a76a84ae.

- SQLite creates payment_evidence additively; order/session/PaymentIntent/invoice are unique associations. Stores amount in cents, USD, first verified event ID and local verification time. No raw webhook payload or card data stored.
- Signed paid Checkout events must match persisted order ID, session, authoritative amount and currency and contain a PaymentIntent ID. Evidence, paid transition, outbox and event deduplication share a transaction. Repeated events do not enqueue a second paid notice.
- Invoice metadata alone is insufficient: late invoice.paid must match the paid Checkout Session retrieved server-side, its PaymentIntent, invoice ID, amount and currency. An invoice preceding verified checkout returns 409 so Stripe can retry; no event ID is consumed. Unrelated invoices without matching order are ignored.
- Live staff status advancement now requires payment_evidence as well as the existing status transition. Demo remains unchanged. Existing live paid rows without evidence fail closed; do not deploy over such data until DB-06/OPS-07 approve verified reconciliation/backfill. Previously deduplicated events alone cannot backfill it.
- No public endpoint schema change, no new credentials, no actual provider calls. Existing web and SMS review/resume links retained.
- Stripe API version pinning, SDK migration, charge/refund/balance transaction identifiers, append-only event history, retry/expiry/cancel lifecycle, concurrent checkout race and refunds remain open. In particular this gate does not yet account for refunds. Keep live deployment blocked.

## Evidence

Node 22.16.0. Direct git network access unavailable; local original ZIP baseline files used for execution only after matching authoritative GitHub blob hashes for all server sources, package.json, test file and relevant web files. All three modified code/test files also matched their committed blob hashes exactly.
- npm run check: PASS
- node --check server/db.js and tests/app.test.js: PASS
- npm test: PASS 13/13 (mocked provider + locally signed webhook, temp in-memory SQLite).
- Added cases: missing PaymentIntent; early invoice retry; mismatched invoice; conflicting intent; repeat events; legacy paid rows fail closed.
- Browser, actual Stripe sandbox, declines, expiration, cancellation, refunds and reconciliation: NOT RUN. No real money or provider messages.

## CORE-00 decisions required

Coordinate shared server/index.js and db.js edits with UX-02, SMS-04, DB-06, OPS-07. Confirm approved catalog/tax and sandbox environment; define legacy backfill, cancellation/refund and fulfillment policy before M02/M03. QA-08 must independently verify integration and actual Stripe sandbox. Do not merge or deploy without approval.


## Consolidation on develop 62c777331195589853101a7424a86e23d3e55e8c

Preserves UX-02 authoritative review quote, pickup configuration, guest contact/consent, idempotent order replay and UI design. Retains prior verified invoice retrieval, adds signed event audit and paymentStatus independent of historical kitchen status. A durable payment_attempts row binds each generation to a Stripe idempotency key; only authenticated expired/unpaid Session retrieval rotates it, never a decline or browser redirect. Uncertain creation older than 23 hours fails closed. Card-only Checkout remains. Cancellation returns to private tracking and does not cancel the order or initiate a refund. Completed but unconfirmed Session returns to private tracking.

POST /api/invoice accepts private tracking token and returns a validated HTTPS Stripe-hosted invoice URL only for the verified paid invoice. Phone-only orders may be asked for email by Stripe. Staff listing includes payment evidence; public order view adds paymentStatus but not customer, intent or charge identifiers. Payment events enqueue paid, payment_failed and refund_hold through existing consent-aware outbox (one per kind per order). Partial/full refunds conservatively hold kitchen transitions, never rewrite past fulfillment. Charge and balance IDs and cumulative refund cents captured from signed charge events, including before Checkout confirmation; refund IDs/status captured separately with sticky holds for pending/successful observations; refund lifecycle reconciliation jobs, dispute handling and approved cancellation/refund policies remain Codex work.

DB-06: payment_evidence from original PR; payment_attempts PK(order_id,attempt), unique request_key and session_id; stripe_payment_customer per order; stripe_charge_evidence unique charge_id indexed by intent_id; stripe_refund_evidence unique refund_id, sticky hold and event timestamp; stripe_event_audit unique event_id. Migrate transaction and concurrency semantics to PostgreSQL. Existing live paid records with no evidence remain fail-closed. Use separate demo and provider DBs.

Stripe webhook subscriptions: checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, invoice.paid, payment_intent.payment_failed, charge.succeeded, charge.updated, charge.refunded, refund.created, refund.updated, refund.failed. Test mode only until approved. Provider version pinning, SDK, full refund ledger and payout reconciliation, notification race/policy, real sandbox/browser/QA and production deployment deferred. No real provider calls made by this change. Earlier M01 test evidence above is historical, not evidence for this consolidated revision.

A failed intent notification requires an authenticated retrieval linking the current session to that intent. A refund hold remains even if a later refund status is failed/canceled until reviewed; this is intentionally conservative. First-attempt key is reserved at order creation; creation age starts on first payment request (legacy rows without an attempt fail closed after the age limit). No new attempt on completed-but-unpaid session; delayed payment methods are not enabled and manual reconciliation is required if that state occurs.

## Consolidation verification (current revision)

- Node 22.16.0: node --check server/payments.js and server/db.js passed on exact local copies whose Git blob hashes matched the pushed tree (6672af69d662155ae71990a801cc181e132352e2 and 1ecf253b4e25db23b4cd841ca92bcd38b6ec0820).
- Five focused mocked-provider/in-memory SQLite smoke cases passed: lost create response and same-key retry, confirmed expiration replacement/reuse, completed Session remains unconfirmed for fulfillment, out-of-order refund and stale snapshots block payment/fulfillment, Stripe invoice URL allowlist. Domain module hash matched repository; the harness used a synthetic order amount, not the original ZIP catalog for pricing.
- All seven changed JS files parsed with V8 after normalizing ESM imports/exports/import.meta for parsing. This is not a full Node application build/test.
- Final HTTP integration suite, browser tests and real Stripe sandbox not executed. Container cannot resolve github.com to clone the full integrated tree; GitHub connector remains authoritative. No production certification.
- Existing unresolved payment attempt created under the older adapter may need manual reconciliation rather than retry after the provider parameter change; no blind duplicate creation. The 23-hour cutoff is a conservative safety bound, not a commercial order expiry policy. Minimal signed charge/refund identifiers and cents are retained even if not immediately linked to an order, to allow out-of-order linkage; dedicated Stripe account and retention policy should be reviewed.
