-- DB-06-M01: additive PostgreSQL foundation; no existing SQLite data imported.
-- Run through db/migrate.sql inside its transaction.
CREATE TABLE ace.products (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(name)>0),
  description text NOT NULL DEFAULT '',
  category text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ace.variants (
  sku text PRIMARY KEY CHECK (length(sku) BETWEEN 1 AND 100),
  product_id text NOT NULL REFERENCES ace.products(id),
  name text NOT NULL,
  unit_label text NOT NULL,
  price_cents integer NOT NULL CHECK (price_cents>=0),
  active boolean NOT NULL DEFAULT false
);
CREATE INDEX variants_product_idx ON ace.variants(product_id);

CREATE TABLE ace.orders (
  id uuid PRIMARY KEY,
  request_key text NOT NULL UNIQUE CHECK (length(request_key) BETWEEN 8 AND 150),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  token_key_version integer NOT NULL CHECK (token_key_version>0),
  source text NOT NULL CHECK (source IN ('web','sms')),
  status text NOT NULL DEFAULT 'awaiting_payment'
    CHECK (status IN ('awaiting_payment','paid','preparing','ready','completed')),
  currency text NOT NULL DEFAULT 'usd' CHECK (currency='usd'),
  subtotal_cents integer NOT NULL CHECK (subtotal_cents>=0),
  tax_cents integer NOT NULL CHECK (tax_cents>=0),
  total_cents integer NOT NULL CHECK (total_cents>=0 AND total_cents=subtotal_cents+tax_cents),
  tax_bps integer NOT NULL CHECK (tax_bps BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_status_created_idx ON ace.orders(status,created_at DESC);
CREATE INDEX orders_created_idx ON ace.orders(created_at DESC);

CREATE TABLE ace.order_items (
  order_id uuid NOT NULL REFERENCES ace.orders(id),
  line_number integer NOT NULL CHECK (line_number>0),
  sku text NOT NULL REFERENCES ace.variants(sku),
  name_snapshot text NOT NULL,
  unit_price_cents integer NOT NULL CHECK (unit_price_cents>=0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 30),
  customization_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(customization_snapshot)='object'),
  PRIMARY KEY (order_id,line_number)
);
CREATE INDEX order_items_sku_idx ON ace.order_items(sku);

-- No customer accounts; contact data is isolated from public order projections.
CREATE TABLE ace.contacts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('email','sms')),
  destination text NOT NULL CHECK (length(destination) BETWEEN 1 AND 254),
  UNIQUE(channel,destination),
  CHECK (channel<>'sms' OR destination ~ '^\+[1-9][0-9]{7,14}$'),
  CHECK (channel<>'email' OR destination=lower(destination))
);
CREATE TABLE ace.order_contacts (
  order_id uuid NOT NULL REFERENCES ace.orders(id),
  contact_id bigint NOT NULL REFERENCES ace.contacts(id),
  PRIMARY KEY(order_id,contact_id)
);
CREATE INDEX order_contacts_contact_idx ON ace.order_contacts(contact_id);
CREATE TABLE ace.consent_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  contact_id bigint NOT NULL REFERENCES ace.contacts(id),
  order_id uuid REFERENCES ace.orders(id),
  purpose text NOT NULL CHECK (purpose='transactional'),
  action text NOT NULL CHECK (action IN ('grant','revoke')),
  source text NOT NULL CHECK (source IN ('web','sms','migration')),
  evidence_key text NOT NULL UNIQUE,
  policy_version text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consent_latest_idx ON ace.consent_events(contact_id,purpose,occurred_at DESC,id DESC);
CREATE INDEX consent_order_idx ON ace.consent_events(order_id);
CREATE TABLE ace.contact_preferences (
  contact_id bigint PRIMARY KEY REFERENCES ace.contacts(id),
  transactional_allowed boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ace.payments (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES ace.orders(id),
  provider text NOT NULL CHECK (provider IN ('stripe','demo')),
  provider_session_id text,
  provider_payment_id text,
  status text NOT NULL CHECK (status IN ('pending','paid','expired','failed')),
  amount_cents integer NOT NULL CHECK (amount_cents>=0),
  currency text NOT NULL CHECK (currency='usd'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider,provider_session_id),
  UNIQUE(provider,provider_payment_id),
  UNIQUE(id,order_id,provider),
  CHECK (status<>'paid' OR provider='demo' OR provider_session_id IS NOT NULL)
);
CREATE UNIQUE INDEX payments_one_paid_per_order_idx ON ace.payments(order_id) WHERE status='paid';
CREATE UNIQUE INDEX payments_one_pending_per_order_idx ON ace.payments(order_id) WHERE status='pending';
CREATE INDEX payments_order_idx ON ace.payments(order_id);
CREATE TABLE ace.invoices (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES ace.orders(id),
  payment_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('stripe','demo')),
  provider_invoice_id text NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents>=0),
  currency text NOT NULL CHECK (currency='usd'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider,provider_invoice_id),
  UNIQUE(payment_id),
  FOREIGN KEY(payment_id,order_id,provider) REFERENCES ace.payments(id,order_id,provider)
);
CREATE INDEX invoices_order_idx ON ace.invoices(order_id);
CREATE TABLE ace.provider_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  order_id uuid REFERENCES ace.orders(id),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(provider,event_id)
);
CREATE INDEX provider_events_order_idx ON ace.provider_events(order_id);
CREATE TABLE ace.inbound_messages (
  provider text NOT NULL CHECK (provider='twilio'),
  message_id text NOT NULL,
  contact_id bigint NOT NULL REFERENCES ace.contacts(id),
  order_id uuid REFERENCES ace.orders(id),
  body text NOT NULL CHECK (length(body)<=1000),
  reply text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(provider,message_id)
);
CREATE INDEX inbound_contact_idx ON ace.inbound_messages(contact_id);

CREATE TABLE ace.notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL,
  contact_id bigint NOT NULL,
  kind text NOT NULL CHECK (length(kind)>0),
  message text NOT NULL,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending','leased','sent','delivered','simulated','suppressed','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  provider text,
  provider_message_id text,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(order_id,contact_id) REFERENCES ace.order_contacts(order_id,contact_id),
  UNIQUE(order_id,contact_id,kind),
  UNIQUE(provider,provider_message_id),
  CHECK ((state='leased' AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
      OR (state<>'leased' AND lease_token IS NULL AND lease_until IS NULL)),
  CHECK (provider_message_id IS NULL OR provider IS NOT NULL)
);
CREATE INDEX notifications_pending_idx ON ace.notifications(next_attempt_at,id) WHERE state='pending';
CREATE INDEX notifications_lease_idx ON ace.notifications(lease_until,id) WHERE state='leased';

-- Cross-row totals, contact existence, consent, provider evidence and legal transitions
-- must be enforced by the transactional repository, not by independent route writes.
