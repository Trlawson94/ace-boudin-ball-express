# OPS-07 consolidated kitchen foundation
Baseline ca92caba59f6ef8e0f72e9eb8c3dd8f099629ff0. Supersedes the earlier disconnected SQLite-only M01 service; existing feature commits are preserved as ancestry.

## Runtime
/admin uses memory-only bearer credentials. Existing ADMIN_TOKEN remains manager/break-glass (demo token remains valid); optional STAFF_CREDENTIALS JSON entries use individual SHA-256 hashes of high-entropy random tokens and kitchen/manager roles. No account portal or password/session system; rotate/revoke by configuration and restart. Existing global throttle remains. Named actors are audited; shared-token attribution is explicitly shared. Production identity hardening is deferred.

GET /api/admin/orders accepts status, source, q (literal order/session/invoice substring), limit and offset; default all with up to 200 rows for legacy callers, UI defaults active with 50 rows per page. Financial and delivery evidence is projected from existing PAY-03 and MSG-05 tables. Active held orders remain visible but cannot advance. POST /api/admin/status uses the existing payment eligibility and transition rules; optional expected state retains old API callers, UI sends it. State, audit and existing notification enqueue are atomic in the existing DB transaction. No staff-created payment, refund or cancellation evidence. GET /api/admin/notifications preserved. GET/POST /api/admin/settings reads/updates persistent pickup address, hours, instructions, intake pause and disabled catalog IDs; only manager writes. GET /api/admin/audit (optional orderId) manager only. Public menu/quote, checkout and SMS use the same availability controls; existing price snapshots and idempotency preserved. New orders snapshot pickup text; old orders have no recorded pickup snapshot. Live intake requires explicit environment enablement and configured address/hours. No pickup slot is reserved. No capacity limits, stock counts or policies invented.

## Manager catalog

The admin sidebar separates Orders, Food & prices, Pickup windows, Operating settings and Audit history. Kitchen-role staff see Orders. Managers can publish and edit a food item's name, description, serving size, category, USD price and availability. Use a unique lowercase letters-only menu code for SMS orders. Codes stay fixed after creation.

**Archive** removes an item from storefront listings and SMS ordering. Customers with the item in a saved bag can still identify it as unavailable. **Restore** returns the item with its saved availability setting. Existing orders keep their original line names and prices. Managers must review and archive any sample items before approving the launch catalog.

Manager-only `GET /api/admin/catalog` returns `{items,categories}`. Each item includes its current revision, price in integer cents, archive flag and any legacy availability override. `POST /api/admin/catalog` accepts `action: "save"` with the item fields, `revision` and `create: true` for new items, or `action: "archive"` / `"restore"` with the item ID and revision. Stale writes return 409. The public menu returns active listings in `items` and unavailable archive references in `retiredItems` for saved bags. The same catalog supplies web and SMS pricing. Catalog saves and audit entries share a transaction and use existing tables on both SQLite and PostgreSQL.

### Product photos

Use the thumbnail control on a food item or the **Product image** field when creating or editing it. The editor accepts JPEG, PNG and WebP files up to 10 MB and saves a JPEG up to 1200 px per side and 384 KB. Preview, replace or remove a photo before saving the item. Removing an uploaded photo returns items with built-in artwork to that artwork. Uploaded photos appear on the storefront card and in the product details.

The manager catalog save accepts optional `image` with the JPEG bytes encoded as base64. Omit it to retain the image or send `null` to remove it. Image changes and the catalog audit record commit in the same transaction. API listings return the photo URL, and image bytes stay in the existing SQLite or PostgreSQL database under a separate settings key. No new database migration, image host or environment variables are required.

## Persistence
Migration 003 adds kitchen_settings and kitchen_audit plus indexes; SQLite and PostgreSQL use the same prepared SQL/transaction interface. Run approved PG migrations before app startup. No production migration run. Restrict runtime grants to SELECT/INSERT/UPDATE on settings and SELECT/INSERT on audit; do not grant audit update/delete. Orders, payments, notifications and catalog share the current runtime database.

## Staff-assigned pickup times

For a paid order eligible for fulfillment, kitchen staff can enter a pickup date and time and choose **Save and notify customer**. The dashboard field uses Houston time (`America/Chicago`), and the server stores a UTC timestamp. Times that have passed, or that are skipped or repeated during daylight-saving transitions, are rejected. Customers see the current time on their private tracking page. Staff can revise the assignment while the order remains eligible. Existing orders display a pending pickup time until staff assign one.

`POST /api/admin/pickup-time` accepts `{id,pickupTime,expectedRevision}`. The time is a Houston wall-clock value (`YYYY-MM-DDTHH:mm`), with revision zero for an unassigned order. Concurrent edits do not overwrite a newer assignment, and retrying the same assignment does not enqueue another notice. Assignment, audit event and notification enqueue share one transaction. The consent-aware outbox sends via the contact channels already authorized for the order. It suppresses a superseded assignment before dispatch and preserves the tracking link for the current time. Demo notices are simulated.

Migration 004 adds `pickup_times`, one row per order, with the current revision. Apply it before starting the PostgreSQL runtime and grant the runtime role SELECT, INSERT and UPDATE on that table.

### Requested pickup windows

Managers can publish or withdraw future windows from **Pickup windows** in the kitchen dashboard. The checkout's **When do you want to eat?** screen lists published windows in Houston time. Stores with no upcoming windows still accept unscheduled requests under the existing intake settings. A selected window is a request, with the final time set by kitchen staff after payment.

Publishing applies to future checkouts. **Save and notify customer** on an order only changes that order. An open picker checks for updates every 12 seconds while visible, when the customer returns to the tab, and when they use **Refresh pickup windows**. It clears a withdrawn selection. Paused intake hides windows from customers and disables continuation from the picker.

`GET /api/pickup-windows` lists current windows when intake is open. Manager-only `GET /api/admin/pickup-windows` lists published windows, and `POST /api/admin/pickup-windows` accepts `{action:"publish",start,end}` in Houston local time or `{action:"withdraw",id}`. The existing kitchen settings and audit tables persist publication. No additional migration is needed beyond migration 004.

Checkout sends an optional `pickupWindowId`. New submissions reject a withdrawn or elapsed window, and successful idempotent replays keep the original snapshot. The kitchen sees the requested window and can confirm its start time or assign another time. Once assigned, the confirmed time replaces the requested window on the customer-facing tracker and is queued for notification. Window capacity limits and delivery policies remain outstanding.

## Verification and limits
Focused HTTP test added in tests/kitchen.test.js. Actual execution evidence recorded in PR/handoff; PostgreSQL smoke, advanced regression, browser, Figma parity, CI/CD, QA/UAT and deployment deferred. Offset pagination and synchronous DB bridge are transitional. Audit is application append-only, not cryptographically tamper-proof. Staff UI uses refresh rather than real-time push. Order intake pause and unavailable items block new orders, not previously accepted unpaid orders. Slot reservation, capacity and production identity, refunds/cancellations workflow, customer address-change policy and commercial policies remain Codex/business decisions.

## Actual focused verification (December 26, 2026)
- Connector-read committed JavaScript: eight changed source/test files parsed in V8 after removing ESM declarations and substituting import.meta.url. This is a syntax smoke, not npm run check.
- Connector-read kitchen service executed with mock dependencies: named-role authentication and manager permissions, live intake gate, availability overlay, financial hold projection and rejection, escaped search and SQL dialect generation, strict/stale transitions, audit/outbox rollback contract passed. Initial mock harness lacked URLSearchParams; rerun with a get-compatible parameter fixture passed. No real provider calls.
- Node 22.16.0 isolated in-memory SQLite: migration 003 exact Git blob SHA verified, applied twice; source/literal search, settings upsert and audit rollback passed using fixture tables. This is not the full application migration/integration suite.
- Direct Git checkout unavailable (github.com DNS resolution blocked in local runtime). Full npm run check, npm test and newly added focused HTTP test not executed against latest integrated tree. No PostgreSQL, browser, QA/UAT, CI/CD or live deployment performed. Review and run the HTTP smoke in Codex before operational use.

## Admin catalog verification

- `npm run check` and `node --check server/catalog.js` passed. The new SQLite HTTP regression passed for manager authorization, web and SMS pricing, SMS draft invalidation, concurrent edits, archive/restore, audit and order snapshots.
- `python3 tests/admin-browser.py` passed on Chromium at 1280px and 360px against a fresh local SQLite database. It exercised the sidebar, item creation, repricing, storefront visibility, archive, restore and audit.
- The standalone branch's complete Node run had 45 passes and one existing stale-review fixture failure. The fixture correction is tracked in QA-08 PR #10.
