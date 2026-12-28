# Deployment preparation — not authorized for production
Start locally with Node >=22.13 (22.16 historically tested), npm start, http://localhost:3000 and /admin. Default demo SQLite requires no npm install; use fake contacts and demo payment. Run npm run check and npm test; optional Python Playwright browser smoke. Never use live keys for these tests.
 
For disposable PostgreSQL, install the optional pg dependency with `npm ci` and install the psql client. Set `DB_ENGINE=postgres` and `ACE_DB_TARGET=local` with a loopback host, dedicated credentials, and an `ace_test_*` or `ace_dev_*` database. `npm run db:migrate` applies schema through version 4, including staff-assigned pickup times. Repeat the command to verify it is safe to rerun. Run `npm run db:test` only on a disposable `ace_test_*` database. `GET /api/ready` returns 200 when ready. See DB-06.md, OPS-07.md and [QA evidence](QA.md).

 
Aiven: approved instance only, ACE_DB_TARGET=aiven, DNS hostname, PGSSLMODE=verify-full, PGSSLROOTCERT outside repository, separate migration/runtime roles. Remote migration flag only during approved window; remove afterwards. No automatic fallback. Back up and rehearse restore; no destructive changes.
 
Before live mode: approved catalog/tax/pickup, HTTPS PUBLIC_URL, strong admin and staff credentials, PostgreSQL, secret manager, Stripe/Twilio/SendGrid configured per workstream docs, authenticated webhook endpoints and callback keys. Keep demo endpoints unavailable in live mode. Validate reverse proxy URL/signatures, monitoring, abuse controls, backup/rollback and release gates. Do not set CATALOG_APPROVED=true or enable live intake without owner approval. No production acceptance or deployment performed.
