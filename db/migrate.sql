\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '30s';
SELECT pg_advisory_xact_lock(606,1);
CREATE SCHEMA IF NOT EXISTS ace;
CREATE TABLE IF NOT EXISTS ace.schema_migrations (
  version integer PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
SELECT NOT EXISTS(SELECT 1 FROM ace.schema_migrations WHERE version=1) AS apply_001 \gset
\if :apply_001
  \ir migrations/001_foundation.sql
  INSERT INTO ace.schema_migrations(version) VALUES (1);
\endif
COMMIT;
