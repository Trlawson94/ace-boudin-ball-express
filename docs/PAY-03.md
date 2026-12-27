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
