\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '30s';
SELECT pg_advisory_xact_lock(606,2);
CREATE SCHEMA IF NOT EXISTS ace_runtime;
SET LOCAL search_path=ace_runtime,pg_catalog;
CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
SELECT COALESCE(MAX(version),0)>4 AS future_version FROM schema_migrations \gset
\if :future_version
  \echo Unsupported schema version
  SELECT 1/0;
\endif
SELECT NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=1) AS apply_001 \gset
\if :apply_001
  \ir migrations/001_runtime.sql
  INSERT INTO schema_migrations VALUES(1,now()::text);
\endif
SELECT NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=2) AS apply_002 \gset
\if :apply_002
  \ir migrations/002_notifications.sql
  INSERT INTO schema_migrations VALUES(2,now()::text);
\endif
SELECT NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=3) AS apply_003 \gset
\if :apply_003
  \ir migrations/003_kitchen.sql
  INSERT INTO schema_migrations VALUES(3,now()::text);
\endif
SELECT NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=4) AS apply_004 \gset
\if :apply_004
  \ir migrations/004_pickup_times.sql
  INSERT INTO schema_migrations VALUES(4,now()::text);
\endif
COMMIT;
