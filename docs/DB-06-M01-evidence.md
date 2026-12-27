# DB-06-M01 — executed local evidence (2026-12-26)

Node v22.16.0, npm 10.9.2. Direct git clone/ls-remote failed because github.com
could not resolve in the test container. The connected GitHub API was available.
The original project ZIP was extracted solely as a local execution fixture; the
following git hash-object values were compared with authoritative branch blobs
before testing. The three newly committed JS files were reconstructed locally
and likewise matched exactly. No repository initialization from the ZIP occurred.

| Tested file | Matching Git blob |
|---|---|
| package.json | bb0ab633b10d12eb9a4c499eae532f4dd2487435 |
| server/index.js | a073ec5a37f1707b3aeb84c8eeda7e7641347327 |
| server/db.js | 822594f1b60d5a19117477ab4e9cfe2273ed353c |
| server/domain.js | 208b59d04d8f056eea118b1ef6af535a9dfbd4bb |
| server/menu.js | 80321bb217fbe6e264aca8a46c44ba04753f5ab6 |
| server/providers.js | 168aa4840d63e2c4e303dd91aff1b40c002ef9e0 |
| tests/app.test.js | 8482157186bb208cc9e7216d788a1bdf2b832a85 |
| web/index.html | 716fbe05fa1cc9a62e7f445dc139191d8310157d |
| web/src/app.js | f9330daa62b14c5e727d45c8579e6507b940c6d9 |
| web/src/styles.css | 336c9b547ef0cb98a4d3fd3dd90162ca0a0e809e |
| web/vendor/react.js | 79c7d2012d5d06be020cb40f9f628234f8eae5da |
| web/vendor/react-dom.js | 871378b0d9769e9ca364073d24ba397314fbc2ab |
| db/pg-tools.mjs | b3966a69fa87203a045119b1d78041f2a5be4d3e |
| db/repository.mjs | 1a123ab5d4da357e6512ecd1f081024d4ad9b280 |
| tests/db-foundation.test.js | e525726676db1b09feb6b6b15112fc635915ce14 |

Commands and observed outcomes:
- npm run check: PASS, existing server and frontend syntax.
- node --check db/pg-tools.mjs: PASS.
- node --check db/repository.mjs: PASS.
- npm test (baseline, prior to adding new test files): 11 passed, 0 failed.
- npm test (with new test files): 17 passed, 0 failed, 0 skipped (~374 ms).
  Six new tests use fake clients and environment validation; no actual database
  driver or SQL execution is involved.
- PostgreSQL migration, constraint script, seed, concurrent sessions, persistence,
  Aiven TLS, restore, and browser tests: NOT RUN. No PostgreSQL client/server
  binaries available, no remote DB credentials or infrastructure approved.
  Browser tests are not applicable to this additive milestone, but remain a
  release gate for runtime integration.

Disposition: foundation code available for review, NOT production-ready.
No main/develop writes, live operations, secrets, or infrastructure changes.
