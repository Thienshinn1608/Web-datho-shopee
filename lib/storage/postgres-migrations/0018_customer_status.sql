ALTER TABLE users ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','locked'));
ALTER TABLE users ADD COLUMN sessions_revoked_at timestamptz;
CREATE INDEX users_status_created ON users(status,created_at DESC,id);

ALTER TABLE staff_roles DROP CONSTRAINT staff_roles_permissions_check;
ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_permissions_check CHECK (
  jsonb_typeof(permissions) = 'array' AND permissions <@ '["dashboard.read","audit.read","requests.read","requests.write","inventory.write","commerce.read","products.write","orders.write","claims.write","subscriptions.write","customers.read","customers.write","privacy.read","privacy.write","carriers.read","carriers.write","support.read","support.write","promotions.read","promotions.write","content.read","content.write","referrals.read","referrals.write","notifications.read","notifications.write","settings.read","settings.write"]'::jsonb
);
