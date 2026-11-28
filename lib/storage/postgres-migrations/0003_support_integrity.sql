CREATE TABLE legacy_support_claims (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES requests(id),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('warranty','refund')),
  status text NOT NULL CHECK (status IN ('open','resolved','rejected','refund_approved','refunded')),
  reason text NOT NULL,
  note text NOT NULL DEFAULT '',
  approved_amount bigint NOT NULL DEFAULT 0 CHECK (approved_amount BETWEEN 0 AND 1000000000),
  refunded_amount bigint NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0 AND refunded_amount <= approved_amount),
  version integer NOT NULL CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,request_id)
);
CREATE UNIQUE INDEX legacy_support_one_active_request_idx ON legacy_support_claims(request_id) WHERE status IN ('open','refund_approved');
CREATE INDEX legacy_support_owner_created_idx ON legacy_support_claims(user_id,created_at DESC,id DESC);
CREATE INDEX legacy_support_request_created_idx ON legacy_support_claims(request_id,created_at DESC,id DESC);
CREATE TABLE legacy_support_refunds (
  id uuid PRIMARY KEY,
  claim_id uuid NOT NULL,
  request_id uuid NOT NULL REFERENCES requests(id),
  reference text NOT NULL UNIQUE,
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 1000000000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(claim_id,request_id) REFERENCES legacy_support_claims(id,request_id)
);
CREATE INDEX legacy_support_refunds_request_idx ON legacy_support_refunds(request_id,created_at,id);
CREATE INDEX legacy_support_refunds_claim_idx ON legacy_support_refunds(claim_id);
CREATE TABLE legacy_support_audit (
  id uuid PRIMARY KEY,
  claim_id uuid NOT NULL,
  request_id uuid NOT NULL REFERENCES requests(id),
  action text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(claim_id,request_id) REFERENCES legacy_support_claims(id,request_id)
);
CREATE INDEX legacy_support_audit_claim_idx ON legacy_support_audit(claim_id,created_at,id);
CREATE INDEX legacy_support_audit_request_idx ON legacy_support_audit(request_id);

CREATE FUNCTION deny_immutable_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'This audit or migration history is append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER commerce_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON commerce_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE TRIGGER legacy_support_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON legacy_support_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE TRIGGER legacy_reconciliation_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON legacy_voucher_reconciliation_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE TRIGGER schema_migrations_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON schema_migrations FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();

CREATE FUNCTION guard_inventory_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status = 'retired' AND NEW.status <> 'retired' OR
     OLD.status = 'sold' AND NEW.status NOT IN ('sold','retired') THEN
    RAISE EXCEPTION 'Delivered or retired inventory cannot return to stock' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER commerce_inventory_no_recycle BEFORE UPDATE OF status ON commerce_inventory FOR EACH ROW EXECUTE FUNCTION guard_inventory_history();
CREATE TRIGGER legacy_inventory_no_recycle BEFORE UPDATE OF status ON account_inventory FOR EACH ROW EXECUTE FUNCTION guard_inventory_history();

CREATE FUNCTION guard_legacy_credential_tombstone() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Credential identity tombstones must be retained' USING ERRCODE = '23514';
  END IF;
  IF NEW.digest IS DISTINCT FROM OLD.digest OR
     NEW.inventory_id IS DISTINCT FROM OLD.inventory_id OR
     (OLD.request_id IS NOT NULL AND NEW.request_id IS DISTINCT FROM OLD.request_id) OR
     (OLD.quarantined AND NOT NEW.quarantined) THEN
    RAISE EXCEPTION 'Credential identity or historical ownership cannot be reassigned' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER legacy_credential_tombstone_guard BEFORE UPDATE OR DELETE ON legacy_credential_registry FOR EACH ROW EXECUTE FUNCTION guard_legacy_credential_tombstone();
