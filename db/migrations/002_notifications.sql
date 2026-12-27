-- Additive queue and consent migration (epoch milliseconds use BIGINT).
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS subject TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS next_attempt_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS attempt_key TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS provider_id TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS updated_at BIGINT;
CREATE INDEX IF NOT EXISTS outbox_due ON outbox(state,next_attempt_at,id);
 CREATE TABLE IF NOT EXISTS notification_attempts(attempt_key TEXT PRIMARY KEY, outbox_id BIGINT NOT NULL REFERENCES outbox(id), number INTEGER NOT NULL, state TEXT NOT NULL, started_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, provider_id TEXT, receipt_id TEXT, reason TEXT, UNIQUE(outbox_id,number));
 CREATE TABLE IF NOT EXISTS web_order_sms_consent(order_id TEXT PRIMARY KEY REFERENCES orders(id), policy_version TEXT NOT NULL, created TEXT NOT NULL);
UPDATE outbox SET state='uncertain',last_error='legacy_acceptance_unknown' WHERE state='pending' AND attempts>0 AND attempt_key IS NULL;
