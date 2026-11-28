-- A bank transfer code belongs to exactly one order across both domains.
-- Historical ambiguity must be reconciled explicitly before migration.
DO $$ BEGIN
  IF EXISTS(
    SELECT code FROM (
      SELECT 'DATHO' || upper(substr(replace(id::text,'-',''),1,12)) AS code FROM requests
      UNION ALL
      SELECT transfer_code FROM commerce_orders WHERE transfer_code ~ '^DATHO[A-F0-9]{12}$'
    ) codes GROUP BY code HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'Payment transfer code identifies multiple orders; reconcile the conflicting legacy/commerce codes before retrying migration 0009' USING ERRCODE='23505';
  END IF;
END $$;

CREATE TABLE payment_code_registry (
  code text PRIMARY KEY CHECK (code ~ '^DATHO[A-F0-9]{12}$'),
  domain text NOT NULL CHECK (domain IN ('legacy','commerce')),
  legacy_request_id uuid UNIQUE REFERENCES requests(id),
  commerce_order_id uuid UNIQUE REFERENCES commerce_orders(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((domain='legacy' AND legacy_request_id IS NOT NULL AND commerce_order_id IS NULL AND code='DATHO' || upper(substr(replace(legacy_request_id::text,'-',''),1,12))) OR
         (domain='commerce' AND commerce_order_id IS NOT NULL AND legacy_request_id IS NULL))
);
INSERT INTO payment_code_registry(code,domain,legacy_request_id,created_at)
  SELECT 'DATHO' || upper(substr(replace(id::text,'-',''),1,12)),'legacy',id,created_at FROM requests;
-- Non-DATHO historical/import fixture values cannot be paid through runtime.
-- Preserve those records without inventing a new externally visible code.
INSERT INTO payment_code_registry(code,domain,commerce_order_id,created_at)
  SELECT transfer_code,'commerce',id,created_at FROM commerce_orders WHERE transfer_code ~ '^DATHO[A-F0-9]{12}$';
CREATE TRIGGER payment_code_registry_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON payment_code_registry
  FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();

CREATE FUNCTION register_order_payment_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='requests' THEN
    INSERT INTO payment_code_registry(code,domain,legacy_request_id,created_at)
      VALUES('DATHO' || upper(substr(replace(NEW.id::text,'-',''),1,12)),'legacy',NEW.id,NEW.created_at);
  ELSIF NEW.transfer_code ~ '^DATHO[A-F0-9]{12}$' THEN
    INSERT INTO payment_code_registry(code,domain,commerce_order_id,created_at)
      VALUES(NEW.transfer_code,'commerce',NEW.id,NEW.created_at);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER requests_payment_code AFTER INSERT ON requests FOR EACH ROW EXECUTE FUNCTION register_order_payment_code();
CREATE TRIGGER commerce_order_payment_code AFTER INSERT ON commerce_orders FOR EACH ROW EXECUTE FUNCTION register_order_payment_code();

CREATE FUNCTION preserve_order_payment_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='requests' THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'An order payment identity is immutable' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.transfer_code IS DISTINCT FROM OLD.transfer_code OR NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'An order payment identity is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER requests_payment_code_identity BEFORE UPDATE OF id ON requests FOR EACH ROW EXECUTE FUNCTION preserve_order_payment_code();
CREATE TRIGGER commerce_order_payment_code_identity BEFORE UPDATE OF id,transfer_code ON commerce_orders FOR EACH ROW EXECUTE FUNCTION preserve_order_payment_code();
