# SMS-04-M01 — Confirmed SMS orders

Base: develop at a1d51e13b0b1a767d3a4c72653724689a76a84ae. This milestone changes the v0.1.0 inbound protocol described in README: ORDER now creates a draft, not an order.

## Protocol
- MENU lists authoritative catalog codes, units and prices. HELP explains syntax. ORDER 2 classic, 1 pepper replaces the sender's draft; malformed orders clear it and explain how to retry.
- CONFIRM <8 hex characters> within 15 minutes explicitly accepts the quoted total and requests transactional SMS. The code is tied to the sender and latest draft. CLEAR discards an unconfirmed draft; CANCEL is a provider opt-out keyword, not order cancellation.
- Confirm re-quotes with the shared pricing/tax function and creates one awaiting_payment order through the same createOrder service as web checkout. The returned private review URL uses existing /api/resume to create/retrieve the order-bound Stripe Checkout Session (no raw card data or SMS payment capture). No Stripe calls inside webhook transactions.
- POST /api/webhooks/sms accepts form-encoded requests at the exact configured public URL without query parameters, validates existing Twilio HMAC, rejects repeated parameters and malformed message IDs, and checks AccountSid/To when configured. One E.164 sender number per configured account/number assumed.
- Inbound message identity, draft transitions, opt-out and confirmed order insertion are in a single SQLite transaction. Duplicate messages yield empty TwiML; this intentionally avoids repeating stale quotes/links. Loss of the first response after commit is not recovered automatically.
- Ten inbound messages per sender per rolling minute before ordinary replies are suppressed; STOP/START are processed even under throttling. Advanced Opt-Out events return empty TwiML because Twilio sends its own acknowledgement. Provider-side opt-out configuration and event ordering must be verified. New inbound rows do not retain SMS bodies or reply URLs. Existing historical rows are not purged.
- New sms_drafts table and inbound_sender_created index are initialized idempotently by the handler. No new package dependencies or secrets. Existing SQLite remains prototype-only.

## Actual tests
Node 22.16.0; original archive source and test blobs verified against the authoritative develop commit before patching. Local npm run check, node --check server/sms.js and npm test passed (13/13 tests). Tests use in-memory SQLite, local HTTP and fake provider credentials/adapters. Covered prior web/payment lifecycle, invalid signatures, menu/invalid SKU, quote without order, wrong sender, concurrent duplicate confirmation, private payment resumption, replacement, expiration, changed quote, CLEAR, STOP/START, provider opt-out replay and per-sender limit. Browser, provider sandbox, delivery and production tests not run. No real messages or payments sent.

## Release blockers and next steps
- UI-01/OPS-07: approve actual catalog and add authoritative variants, availability, capacity and pickup rules. No invented stock/variants; current quote supports only the sample SKUs.
- PAY-03/UX-02: preserve the review and resume contract, verify browser-to-hosted Stripe flow, expiry/recovery and order reconciliation. Direct Stripe URL is intentionally not returned in webhook; approval needed if direct links are required.
- MSG-05: align sender and Advanced Opt-Out configuration, delivery receipts, consent audit (including explicit version/timestamp), out-of-order opt-out protection, reliable response recovery, retry policy and handling opt-out error 21610. STOP cannot recall previously sent links or messages in flight.
- DB-06/QA-08: migrations and durable retention cleanup for drafts and inbound IDs, global rate limits/WAF, provider SDK/signature fixtures, load and crash recovery, PII controls. Per-sender limit is not a DDoS defense; inbound rows can grow; expired drafts are removed only when replaced/cleared/confirmed or opt-out changes.
- No live deployment before CORE-00 approval, provider validation and QA. Assumed 15-minute confirmation expiry and 10/minute threshold; confirm with CORE-00. No AI interpretation or new dependencies.
