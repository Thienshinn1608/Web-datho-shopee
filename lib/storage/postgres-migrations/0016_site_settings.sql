ALTER TABLE staff_roles DROP CONSTRAINT staff_roles_permissions_check;
ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_permissions_check CHECK (
  jsonb_typeof(permissions) = 'array' AND permissions <@ '["dashboard.read","audit.read","requests.read","requests.write","inventory.write","commerce.read","products.write","orders.write","claims.write","subscriptions.write","customers.read","privacy.read","privacy.write","carriers.read","carriers.write","support.read","support.write","promotions.read","promotions.write","content.read","content.write","referrals.read","referrals.write","notifications.read","notifications.write","settings.read","settings.write"]'::jsonb
);
CREATE TABLE site_settings (
  id text PRIMARY KEY CHECK (id = 'storefront'),
  controller_name text NOT NULL DEFAULT '' CHECK (length(controller_name) <= 150),
  support_email text NOT NULL DEFAULT '' CHECK (length(support_email) <= 254),
  discord_url text NOT NULL DEFAULT '' CHECK (length(discord_url) <= 500 AND (discord_url = '' OR discord_url ~ '^https://')),
  telegram_url text NOT NULL DEFAULT '' CHECK (length(telegram_url) <= 500 AND (telegram_url = '' OR telegram_url ~ '^https://')),
  support_hours text NOT NULL DEFAULT '' CHECK (length(support_hours) <= 200),
  configured boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 2147483647),
  updated_at timestamptz,
  CHECK ((NOT configured AND updated_at IS NULL) OR (configured AND updated_at IS NOT NULL))
);
INSERT INTO site_settings(id) VALUES ('storefront');
CREATE TABLE site_settings_audit (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE,
  actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 150),
  version integer NOT NULL UNIQUE CHECK (version > 1),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION reject_site_settings_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Site settings history is immutable'; END;
$$;
CREATE TRIGGER site_settings_audit_immutable BEFORE UPDATE OR DELETE ON site_settings_audit FOR EACH ROW EXECUTE FUNCTION reject_site_settings_history_mutation();
CREATE TRIGGER site_settings_audit_no_truncate BEFORE TRUNCATE ON site_settings_audit FOR EACH STATEMENT EXECUTE FUNCTION reject_site_settings_history_mutation();
