-- Staff credentials and role revisions are independent of the bootstrap admin.
CREATE TABLE staff_roles (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  name_key text NOT NULL UNIQUE CHECK (length(name_key) >= 1),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  permissions jsonb NOT NULL CHECK (jsonb_typeof(permissions) = 'array' AND permissions <@ '["dashboard.read","audit.read","requests.read","requests.write","inventory.write","commerce.read","products.write","orders.write","claims.write","subscriptions.write","customers.read","privacy.read","privacy.write","carriers.read","carriers.write"]'::jsonb),
  status text NOT NULL CHECK (status IN ('active','archived')),
  version integer NOT NULL CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE staff_users (
  id uuid PRIMARY KEY,
  username text NOT NULL UNIQUE CHECK (username = lower(username) AND length(username) BETWEEN 3 AND 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  email text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  password_hash text NOT NULL CHECK (password_hash ~ '^[a-f0-9]{32}:[a-f0-9]{128}$'),
  role_id uuid NOT NULL REFERENCES staff_roles(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('active','locked','archived')),
  credential_version integer NOT NULL CHECK (credential_version >= 1),
  version integer NOT NULL CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_login_at timestamptz
);
CREATE INDEX staff_users_role_status_idx ON staff_users(role_id,status,created_at DESC,id);

CREATE TABLE staff_audit (
  id uuid PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 150),
  action text NOT NULL CHECK (action IN ('role.created','role.updated','role.archived','staff.created','staff.updated','staff.locked','staff.unlocked','staff.archived','staff.password_reset','staff.login')),
  target_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX staff_audit_created_idx ON staff_audit(created_at DESC,sequence DESC);
CREATE TRIGGER staff_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON staff_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
