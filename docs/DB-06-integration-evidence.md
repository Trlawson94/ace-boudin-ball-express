# DB-06 consolidated runtime — verification

Baseline: 372ae95a9ae498d0a1ccf1870dd1d9e9ce16d694.
Implementation commit: 1346fcf8eed1991271c675666e59fb3fb9af3476.
GitHub compare: baseline is merge base, zero commits behind; all integrated
workstreams retained, no frontend changes. Earlier M01 evidence is historical.

Node v22.16.0. Direct GitHub clone failed DNS resolution. These six local
reconstructed files were verified with git hash-object against candidate blobs:

| File | Git blob |
|---|---|
| server/database-config.js | fd5d1d9c60f0a4fd40abeca82920aba808e6764e |
| server/db.js | 094a433e8f94e5b9b3a231e65a16798b82ccdc9c |
| server/postgres-worker.js | 4ce57a2e97c5e408f2cbf57d8f8a116c0e51bc7b |
| server/postgres.js | 6e9dee4feea488a0c1292d4d018dab81e9b94452 |
| tests/db-runtime.test.js | ef878c3aa863ddf50a3226090200c8fcf958ee78 |
| db/tests/mock-worker.mjs | 268374e4e557902b01e3b1238e6a322caf07a2fa |

- node --check for the six files above: PASS.
- node --test tests/db-runtime.test.js: 6 passed, 0 failed, 0 skipped.
- SQLite: actual old-file adoption, migration repetition, order token retention,
  uncertain legacy outbox state, FK enablement, rollback.
- Worker tests: actual Node worker protocol with mock SQL responses, not pg.
- Configuration and SQL parameter translation: actual unit checks.
- Full integrated HTTP/notification/Stripe/SMS regression, remaining module syntax,
  dependency install/lockfile, SQL parser and real PostgreSQL migration, actual
  adapter execution, concurrent sessions, Aiven TLS, backup/restore: NOT RUN.
  No psql or postgres binary in the environment. No Aiven credentials supplied.
- No live services, paid infrastructure, data import, or deployment.

Run on a disposable local PostgreSQL DB after installing pg and psql:
npm run db:migrate (twice), npm run db:test, and
node --env-file-if-exists=.env db/tests/runtime-smoke.mjs.
Then exercise integrated web/SMS/payment/outbox flows with fake providers before
enabling actual deployment. Never run tests on the Aiven production database.
