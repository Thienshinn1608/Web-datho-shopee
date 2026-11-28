-- A refund reference can never identify two refunds across service domains.
-- Backfill is deliberately strict: ambiguous prior references abort migration.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM legacy_support_refunds l JOIN commerce_refunds c USING(reference)) THEN
    RAISE EXCEPTION 'Refund reference exists in both legacy and commerce ledgers; reconcile the conflicting references before retrying migration 0006' USING ERRCODE='23505';
  END IF;
END $$;
CREATE TABLE refund_reference_registry (
  reference text PRIMARY KEY CHECK (length(reference) BETWEEN 1 AND 128),
  domain text NOT NULL CHECK (domain IN ('legacy','commerce')),
  legacy_claim_id uuid REFERENCES legacy_support_claims(id),
  commerce_claim_id uuid REFERENCES commerce_claims(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((domain='legacy' AND legacy_claim_id IS NOT NULL AND commerce_claim_id IS NULL) OR
         (domain='commerce' AND commerce_claim_id IS NOT NULL AND legacy_claim_id IS NULL)),
  UNIQUE(reference,legacy_claim_id),
  UNIQUE(reference,commerce_claim_id)
);
INSERT INTO refund_reference_registry(reference,domain,legacy_claim_id,created_at)
  SELECT reference,'legacy',claim_id,created_at FROM legacy_support_refunds;
INSERT INTO refund_reference_registry(reference,domain,commerce_claim_id,created_at)
  SELECT reference,'commerce',claim_id,created_at FROM commerce_refunds;
ALTER TABLE legacy_support_refunds ADD CONSTRAINT legacy_refund_reference_owner_fk
  FOREIGN KEY(reference,claim_id) REFERENCES refund_reference_registry(reference,legacy_claim_id);
ALTER TABLE commerce_refunds ADD CONSTRAINT commerce_refund_reference_owner_fk
  FOREIGN KEY(reference,claim_id) REFERENCES refund_reference_registry(reference,commerce_claim_id);
CREATE TRIGGER refund_reference_registry_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON refund_reference_registry
  FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
