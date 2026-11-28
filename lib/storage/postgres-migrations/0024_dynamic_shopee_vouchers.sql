-- Editable service offers. Existing request fees and voucher history stay intact.
ALTER TABLE voucher_inventory DROP CONSTRAINT voucher_inventory_voucher_check;
ALTER TABLE voucher_inventory ADD CONSTRAINT voucher_inventory_code_check
  CHECK (voucher ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$');
ALTER TABLE voucher_inventory ADD COLUMN service_fee integer;
UPDATE voucher_inventory SET service_fee = CASE WHEN voucher = '100' THEN 25000 ELSE 20000 END;
ALTER TABLE voucher_inventory ALTER COLUMN service_fee SET NOT NULL;
ALTER TABLE voucher_inventory ADD CONSTRAINT voucher_inventory_fee_check
  CHECK (service_fee BETWEEN 1 AND 999995000);
ALTER TABLE voucher_inventory ADD COLUMN configuration_version integer NOT NULL DEFAULT 1
  CHECK (configuration_version > 0);
ALTER TABLE requests DROP CONSTRAINT requests_check;
ALTER TABLE requests ADD CONSTRAINT requests_voucher_check
  CHECK ((type = 'order' AND voucher ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$') OR (type = 'account' AND voucher = ''));
