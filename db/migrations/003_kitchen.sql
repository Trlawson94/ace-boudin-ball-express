CREATE TABLE IF NOT EXISTS kitchen_settings(id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kitchen_audit(id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, action TEXT NOT NULL, order_id TEXT REFERENCES orders(id), before_value TEXT NOT NULL, after_value TEXT NOT NULL, created TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS kitchen_audit_order ON kitchen_audit(order_id,created);
CREATE INDEX IF NOT EXISTS kitchen_orders_status_created ON orders(status,created);
