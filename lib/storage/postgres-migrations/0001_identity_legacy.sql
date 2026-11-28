-- PostgreSQL foundation only. SQLite import/runtime cutover is a separate task.
-- UUIDs remain application-generated. Monetary bigint results require explicit
-- safe-integer conversion at the future repository boundary.
CREATE TABLE users (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL DEFAULT '',
  phone text UNIQUE,
  password_hash text NOT NULL,
  privacy_consent_version text NOT NULL DEFAULT '',
  privacy_consented_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (email = lower(btrim(email)))
);
CREATE UNIQUE INDEX users_email_unique ON users(email) WHERE email <> '';

CREATE TABLE pending_registrations (
  email text PRIMARY KEY CHECK (email <> '' AND email = lower(btrim(email))),
  name text NOT NULL,
  password_hash text NOT NULL,
  privacy_consent_version text NOT NULL,
  otp_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_sent_at timestamptz NOT NULL,
  CHECK (expires_at > last_sent_at)
);
CREATE INDEX pending_registrations_expiry_idx ON pending_registrations(expires_at);

CREATE TABLE password_resets (
  email text PRIMARY KEY CHECK (email <> '' AND email = lower(btrim(email))),
  otp_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_sent_at timestamptz NOT NULL,
  CHECK (expires_at > last_sent_at)
);
CREATE INDEX password_resets_expiry_idx ON password_resets(expires_at);

CREATE TABLE requests (
  id uuid PRIMARY KEY,
  type text NOT NULL CHECK (type IN ('order','account')),
  account_plan text NOT NULL DEFAULT '',
  product_url text NOT NULL DEFAULT '',
  product_details text NOT NULL DEFAULT '',
  voucher text NOT NULL DEFAULT '',
  warranty boolean NOT NULL DEFAULT false,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  name text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('new','processing','completed','cancelled')),
  internal_note text NOT NULL DEFAULT '',
  fee_amount bigint NOT NULL DEFAULT 0 CHECK (fee_amount BETWEEN 0 AND 1000000000),
  payment_status text NOT NULL DEFAULT 'not_required' CHECK (payment_status IN ('not_required','pending','confirmed')),
  privacy_consent_version text NOT NULL DEFAULT '',
  privacy_consented_at timestamptz,
  sales_review_fingerprint text NOT NULL DEFAULT '',
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((type = 'order' AND voucher IN ('40','50','60','80','100')) OR (type = 'account' AND voucher = ''))
);
CREATE INDEX requests_created_idx ON requests(created_at DESC,id DESC);
CREATE INDEX requests_owner_created_idx ON requests(user_id,created_at DESC,id DESC);
CREATE INDEX requests_type_created_idx ON requests(type,created_at DESC,id DESC);
CREATE INDEX requests_status_created_idx ON requests(status,created_at DESC,id DESC);
CREATE INDEX requests_payment_created_idx ON requests(payment_status,created_at DESC,id DESC);

CREATE TABLE delivered_accounts (
  request_id uuid PRIMARY KEY REFERENCES requests(id),
  encrypted text NOT NULL
);

CREATE TABLE voucher_inventory (
  voucher text PRIMARY KEY CHECK (voucher IN ('40','50','60','80','100')),
  tracked boolean NOT NULL DEFAULT false,
  stock_count integer NOT NULL DEFAULT 0 CHECK (stock_count >= 0),
  reserved_count integer NOT NULL DEFAULT 0 CHECK (reserved_count >= 0 AND reserved_count <= stock_count),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO voucher_inventory(voucher) VALUES ('40'),('50'),('60'),('80'),('100');

CREATE TABLE account_inventory (
  id uuid PRIMARY KEY,
  plan text NOT NULL,
  encrypted text NOT NULL,
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','sold','retired')),
  request_id uuid REFERENCES requests(id),
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((status = 'available' AND request_id IS NULL) OR (status IN ('reserved','sold') AND request_id IS NOT NULL) OR status = 'retired'),
  CHECK (encrypted <> '' OR status = 'retired')
);
CREATE INDEX account_inventory_available_idx ON account_inventory(plan,status,created_at,id);
CREATE INDEX account_inventory_request_idx ON account_inventory(request_id,status);
-- Credential tombstones, not ciphertext, arbitrate identity across inventory and
-- manual delivery. The future store must claim this row in the same transaction.
CREATE TABLE legacy_credential_registry (
  digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
  inventory_id uuid UNIQUE REFERENCES account_inventory(id),
  request_id uuid REFERENCES requests(id),
  quarantined boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX legacy_credential_owner_idx ON legacy_credential_registry(request_id);
CREATE TABLE legacy_credential_quarantines (
  digest text NOT NULL CHECK (digest = '' OR digest ~ '^[a-f0-9]{64}$'),
  source_kind text NOT NULL CHECK (source_kind IN ('inventory','delivery')),
  source_id text NOT NULL,
  request_id uuid REFERENCES requests(id),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(digest,source_kind,source_id)
);
CREATE INDEX legacy_credential_quarantine_source_idx ON legacy_credential_quarantines(source_kind,source_id);

CREATE TABLE request_reservations (
  request_id uuid PRIMARY KEY REFERENCES requests(id),
  kind text NOT NULL CHECK (kind IN ('voucher','account')),
  resource text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  state text NOT NULL CHECK (state IN ('reserved','released','consumed')),
  expires_at timestamptz NOT NULL,
  CHECK (kind <> 'voucher' OR (quantity = 1 AND resource IN ('40','50','60','80','100')))
);
CREATE INDEX request_reservations_expiry_idx ON request_reservations(expires_at) WHERE state = 'reserved';

CREATE TABLE request_shipments (
  request_id uuid PRIMARY KEY REFERENCES requests(id),
  status text NOT NULL CHECK (status IN ('preparing','shipped','delivered','returned')),
  carrier text NOT NULL DEFAULT '',
  tracking_number text NOT NULL DEFAULT '',
  version integer NOT NULL CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE request_shipment_events (
  request_id uuid NOT NULL REFERENCES request_shipments(request_id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status IN ('preparing','shipped','delivered','returned')),
  carrier text NOT NULL DEFAULT '',
  tracking_number text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(request_id,version)
);

CREATE TABLE legacy_voucher_quarantines (
  voucher text PRIMARY KEY REFERENCES voucher_inventory(voucher),
  held_count integer NOT NULL CHECK (held_count > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz
);
CREATE TABLE legacy_voucher_candidates (
  request_id uuid PRIMARY KEY REFERENCES requests(id),
  voucher text NOT NULL REFERENCES legacy_voucher_quarantines(voucher)
);
CREATE INDEX legacy_voucher_candidates_voucher_idx ON legacy_voucher_candidates(voucher);
CREATE TABLE legacy_voucher_reconciliation_audit (
  id uuid PRIMARY KEY,
  voucher text NOT NULL REFERENCES voucher_inventory(voucher),
  held_count integer NOT NULL CHECK (held_count > 0),
  mapped_count integer NOT NULL CHECK (mapped_count >= 0),
  released_count integer NOT NULL CHECK (released_count >= 0),
  request_ids jsonb NOT NULL CHECK (jsonb_typeof(request_ids) = 'array'),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (mapped_count + released_count = held_count)
);

CREATE TABLE privacy_requests (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  request_id uuid REFERENCES requests(id),
  phone text NOT NULL,
  type text NOT NULL CHECK (type IN ('access','correction','deletion','withdrawal')),
  message text NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','processing','completed','rejected')),
  internal_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX privacy_requests_created_idx ON privacy_requests(created_at DESC,id DESC);
CREATE INDEX privacy_requests_owner_idx ON privacy_requests(user_id);
CREATE INDEX privacy_requests_request_idx ON privacy_requests(request_id);

CREATE TABLE submission_keys (
  key text NOT NULL,
  actor_hash text NOT NULL,
  fingerprint text NOT NULL,
  request_id uuid NOT NULL REFERENCES requests(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(key,actor_hash)
);
CREATE INDEX submission_keys_created_idx ON submission_keys(created_at);
CREATE INDEX submission_keys_request_idx ON submission_keys(request_id);
