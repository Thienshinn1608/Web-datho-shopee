-- Added after the initial foundation: keep earlier migration checksums stable.
ALTER TABLE commerce_orders ADD COLUMN checkout_selection text NOT NULL DEFAULT 'all';

CREATE TABLE shipping_carriers (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  region text NOT NULL DEFAULT '',
  tracking_url text NOT NULL DEFAULT '',
  base_fee bigint CHECK (base_fee IS NULL OR base_fee BETWEEN 0 AND 1000000000),
  delivery_estimate text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('active','inactive','archived')),
  version integer NOT NULL CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX shipping_carriers_status_idx ON shipping_carriers(status,created_at DESC,id);
CREATE TABLE shipping_carrier_audit (
  id uuid PRIMARY KEY,
  carrier_id uuid NOT NULL REFERENCES shipping_carriers(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created','updated','archived')),
  version integer NOT NULL CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX shipping_carrier_audit_carrier_idx ON shipping_carrier_audit(carrier_id,created_at DESC,id);
CREATE TRIGGER shipping_carrier_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON shipping_carrier_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
