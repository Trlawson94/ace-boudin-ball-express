CREATE TABLE IF NOT EXISTS pickup_times (
  order_id TEXT PRIMARY KEY REFERENCES orders(id),
  starts_at TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0)
);
