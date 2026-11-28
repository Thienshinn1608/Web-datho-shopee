ALTER TABLE staff_roles DROP CONSTRAINT staff_roles_permissions_check;
ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_permissions_check CHECK (jsonb_typeof(permissions)='array' AND permissions <@ '["dashboard.read","audit.read","requests.read","requests.write","inventory.write","commerce.read","products.write","orders.write","claims.write","subscriptions.write","customers.read","privacy.read","privacy.write","carriers.read","carriers.write","support.read","support.write","promotions.read","promotions.write"]'::jsonb);
CREATE TABLE promotions (
 id uuid PRIMARY KEY, code text NOT NULL UNIQUE CHECK(code ~ '^[A-Z0-9][A-Z0-9_-]{2,39}$'), name text NOT NULL CHECK(length(name) BETWEEN 1 AND 160),
 discount_type text NOT NULL CHECK(discount_type IN('fixed','percentage')), discount_value bigint NOT NULL CHECK(discount_value BETWEEN 1 AND 1000000000),
 max_discount bigint CHECK(max_discount BETWEEN 1 AND 1000000000), min_subtotal bigint NOT NULL CHECK(min_subtotal BETWEEN 0 AND 1000000000000),
 total_limit integer CHECK(total_limit BETWEEN 1 AND 1000000000), per_user_limit integer NOT NULL CHECK(per_user_limit BETWEEN 1 AND 1000000),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at), product_kind text NOT NULL CHECK(product_kind IN('all','digital','subscription')),
 status text NOT NULL CHECK(status IN('active','inactive','archived')), version integer NOT NULL CHECK(version BETWEEN 1 AND 2147483647),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((discount_type='fixed' AND max_discount IS NULL) OR (discount_type='percentage' AND discount_value BETWEEN 1 AND 99)),
 CHECK(total_limit IS NULL OR per_user_limit<=total_limit)
);
CREATE INDEX promotions_status_created_idx ON promotions(status,created_at DESC,id);
CREATE TABLE promotion_products (promotion_id uuid NOT NULL REFERENCES promotions(id),product_id uuid NOT NULL REFERENCES commerce_products(id),PRIMARY KEY(promotion_id,product_id));
CREATE INDEX promotion_products_product_idx ON promotion_products(product_id);
ALTER TABLE commerce_orders ADD COLUMN subtotal_amount bigint, ADD COLUMN discount_amount bigint NOT NULL DEFAULT 0, ADD COLUMN coupon_code text NOT NULL DEFAULT '', ADD COLUMN promotion_id uuid REFERENCES promotions(id);
UPDATE commerce_orders SET subtotal_amount=total_amount;
ALTER TABLE commerce_orders ALTER COLUMN subtotal_amount SET NOT NULL;
ALTER TABLE commerce_orders ADD CONSTRAINT commerce_order_discount_check CHECK(subtotal_amount BETWEEN 1 AND 1000000000000 AND discount_amount>=0 AND total_amount=subtotal_amount-discount_amount AND ((promotion_id IS NULL AND coupon_code='' AND discount_amount=0) OR (promotion_id IS NOT NULL AND coupon_code<>'' AND discount_amount>0)));
ALTER TABLE commerce_order_items ADD COLUMN subtotal_amount bigint, ADD COLUMN discount_amount bigint NOT NULL DEFAULT 0;
UPDATE commerce_order_items SET subtotal_amount=total_amount;
ALTER TABLE commerce_order_items ALTER COLUMN subtotal_amount SET NOT NULL;
ALTER TABLE commerce_order_items DROP CONSTRAINT commerce_order_items_check;
ALTER TABLE commerce_order_items ADD CONSTRAINT commerce_item_discount_check CHECK(subtotal_amount=unit_price*quantity AND discount_amount BETWEEN 0 AND subtotal_amount AND total_amount=subtotal_amount-discount_amount AND total_amount>=1);
CREATE FUNCTION initialize_commerce_subtotal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.subtotal_amount IS NULL THEN NEW.subtotal_amount=NEW.total_amount+NEW.discount_amount; END IF; RETURN NEW; END $$;
CREATE TRIGGER commerce_order_subtotal BEFORE INSERT ON commerce_orders FOR EACH ROW EXECUTE FUNCTION initialize_commerce_subtotal();
CREATE TRIGGER commerce_item_subtotal BEFORE INSERT ON commerce_order_items FOR EACH ROW EXECUTE FUNCTION initialize_commerce_subtotal();
CREATE TABLE promotion_redemptions (
 order_id uuid PRIMARY KEY REFERENCES commerce_orders(id), promotion_id uuid NOT NULL REFERENCES promotions(id), user_id uuid REFERENCES users(id) ON DELETE SET NULL,
 status text NOT NULL CHECK(status IN('reserved','consumed','released')), discount_amount bigint NOT NULL CHECK(discount_amount>0),
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL, consumed_at timestamptz, released_at timestamptz,
 CHECK((status='reserved' AND consumed_at IS NULL AND released_at IS NULL) OR (status='consumed' AND consumed_at IS NOT NULL AND released_at IS NULL) OR (status='released' AND consumed_at IS NULL AND released_at IS NOT NULL)),
 CHECK(expires_at>created_at AND (consumed_at IS NULL OR consumed_at>=created_at) AND (released_at IS NULL OR released_at>=created_at))
);
CREATE INDEX promotion_redemptions_quota_idx ON promotion_redemptions(promotion_id,status,expires_at,user_id);
CREATE INDEX promotion_redemptions_owner_idx ON promotion_redemptions(user_id,promotion_id,status);
CREATE TABLE promotion_audit(id uuid PRIMARY KEY,sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,promotion_id uuid NOT NULL REFERENCES promotions(id),actor text NOT NULL CHECK(length(actor) BETWEEN 1 AND 150),action text NOT NULL CHECK(action IN('created','updated','archived','reserved','consumed','released')),version integer NOT NULL CHECK(version>0),details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details)='object'),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX promotion_audit_history_idx ON promotion_audit(promotion_id,sequence DESC);
CREATE TRIGGER promotion_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON promotion_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE FUNCTION guard_promotion_redemption() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Promotion usage history cannot be deleted' USING ERRCODE='55000'; END IF;
 IF NEW.order_id<>OLD.order_id OR NEW.promotion_id<>OLD.promotion_id OR NEW.discount_amount<>OLD.discount_amount OR NEW.expires_at<>OLD.expires_at OR NEW.created_at<>OLD.created_at OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL) THEN RAISE EXCEPTION 'Promotion usage identity is immutable' USING ERRCODE='55000'; END IF;
 IF NEW.status<>OLD.status AND (OLD.status<>'reserved' OR NEW.status NOT IN('consumed','released')) THEN RAISE EXCEPTION 'Promotion usage state cannot regress' USING ERRCODE='55000'; END IF;
 IF NEW.status=OLD.status AND (NEW.consumed_at IS DISTINCT FROM OLD.consumed_at OR NEW.released_at IS DISTINCT FROM OLD.released_at) THEN RAISE EXCEPTION 'Promotion usage timestamps are immutable' USING ERRCODE='55000'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER promotion_usage_identity BEFORE UPDATE OR DELETE ON promotion_redemptions FOR EACH ROW EXECUTE FUNCTION guard_promotion_redemption();
CREATE TRIGGER promotion_usage_no_truncate BEFORE TRUNCATE ON promotion_redemptions FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
-- Check the final transaction state: order creation, line allocation and usage
-- reservation deliberately occur as separate statements in one transaction.
CREATE FUNCTION check_promotion_accounting() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; targets uuid[]; parent commerce_orders%ROWTYPE; usage promotion_redemptions%ROWTYPE; gross numeric; reduction numeric; net numeric; expected_status text;
BEGIN
 IF TG_TABLE_NAME='commerce_orders' THEN targets=ARRAY[COALESCE(NEW.id,OLD.id)]; ELSIF TG_OP='UPDATE' THEN targets=ARRAY[NEW.order_id,OLD.order_id]; ELSE targets=ARRAY[COALESCE(NEW.order_id,OLD.order_id)]; END IF;
 FOREACH target IN ARRAY targets LOOP
 SELECT * INTO parent FROM commerce_orders WHERE id=target;
 IF NOT FOUND THEN CONTINUE; END IF;
 SELECT * INTO usage FROM promotion_redemptions WHERE order_id=target;
 IF parent.promotion_id IS NULL THEN
  IF FOUND THEN RAISE EXCEPTION 'Promotion usage requires a discounted order' USING ERRCODE='23514'; END IF;
  CONTINUE;
 END IF;
 IF NOT FOUND OR usage.promotion_id<>parent.promotion_id OR usage.discount_amount<>parent.discount_amount OR usage.user_id IS DISTINCT FROM parent.user_id OR usage.expires_at<>parent.expires_at THEN
  RAISE EXCEPTION 'Promotion usage does not match the order snapshot' USING ERRCODE='23514';
 END IF;
 SELECT sum(subtotal_amount),sum(discount_amount),sum(total_amount) INTO gross,reduction,net FROM commerce_order_items WHERE order_id=target;
 IF gross IS DISTINCT FROM parent.subtotal_amount::numeric OR reduction IS DISTINCT FROM parent.discount_amount::numeric OR net IS DISTINCT FROM parent.total_amount::numeric THEN
  RAISE EXCEPTION 'Promotion item allocations do not match order totals' USING ERRCODE='23514';
 END IF;
 expected_status=CASE WHEN parent.payment_status<>'pending' THEN 'consumed' WHEN parent.status IN('cancelled','expired') THEN 'released' WHEN parent.status='pending_payment' THEN 'reserved' ELSE NULL END;
 IF expected_status IS NULL OR usage.status<>expected_status THEN RAISE EXCEPTION 'Promotion usage does not match payment lifecycle' USING ERRCODE='23514'; END IF;
 IF parent.payment_status<>'pending' AND NOT EXISTS(SELECT 1 FROM commerce_payments WHERE order_id=target AND amount=parent.total_amount) THEN RAISE EXCEPTION 'Discounted payment must match the immutable paid amount' USING ERRCODE='23514'; END IF;
 END LOOP;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER promotion_order_accounting AFTER INSERT OR UPDATE OR DELETE ON commerce_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_promotion_accounting();
CREATE CONSTRAINT TRIGGER promotion_item_accounting AFTER INSERT OR UPDATE OR DELETE ON commerce_order_items DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_promotion_accounting();
CREATE CONSTRAINT TRIGGER promotion_usage_accounting AFTER INSERT OR UPDATE ON promotion_redemptions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_promotion_accounting();
