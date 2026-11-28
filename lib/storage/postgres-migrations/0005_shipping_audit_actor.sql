-- Preserve attribution for imported audit rows while new writes provide actor.
ALTER TABLE shipping_carrier_audit ADD COLUMN actor text NOT NULL DEFAULT 'legacy-admin';
