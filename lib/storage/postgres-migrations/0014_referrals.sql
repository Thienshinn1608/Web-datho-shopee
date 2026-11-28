ALTER TABLE staff_roles DROP CONSTRAINT staff_roles_permissions_check;
ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_permissions_check CHECK(jsonb_typeof(permissions)='array' AND permissions <@ '["dashboard.read","audit.read","requests.read","requests.write","inventory.write","commerce.read","products.write","orders.write","claims.write","subscriptions.write","customers.read","privacy.read","privacy.write","carriers.read","carriers.write","support.read","support.write","promotions.read","promotions.write","content.read","content.write","referrals.read","referrals.write"]'::jsonb);
CREATE TABLE referral_policies(
 id uuid PRIMARY KEY, version integer NOT NULL UNIQUE CHECK(version>0),rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 1 AND 9999),hold_days integer NOT NULL CHECK(hold_days BETWEEN 7 AND 365),max_reward bigint NOT NULL CHECK(max_reward BETWEEN 1 AND 1000000000),product_kind text NOT NULL CHECK(product_kind IN('all','digital','subscription')),include_renewals boolean NOT NULL,max_spend_bps integer NOT NULL CHECK(max_spend_bps BETWEEN 1 AND 9999),terms text NOT NULL CHECK(length(terms) BETWEEN 1 AND 10000),reversal_debt_ack boolean NOT NULL CHECK(reversal_debt_ack),actor text NOT NULL,created_at timestamptz NOT NULL
);
CREATE TRIGGER referral_policy_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON referral_policies FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE TABLE referral_program(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT false,policy_id uuid REFERENCES referral_policies(id),version integer NOT NULL DEFAULT 0 CHECK(version>=0),identity_key_fingerprint text CHECK(identity_key_fingerprint ~ '^[a-f0-9]{64}$'),CHECK(NOT enabled OR(policy_id IS NOT NULL AND identity_key_fingerprint IS NOT NULL)));
INSERT INTO referral_program(id) VALUES(true);
CREATE FUNCTION guard_referral_identity_key() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.identity_key_fingerprint IS NOT NULL AND NEW.identity_key_fingerprint IS DISTINCT FROM OLD.identity_key_fingerprint THEN RAISE EXCEPTION 'Referral identity key fingerprint is immutable' USING ERRCODE='55000'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER referral_identity_key_immutable BEFORE UPDATE OF identity_key_fingerprint ON referral_program FOR EACH ROW EXECUTE FUNCTION guard_referral_identity_key();
CREATE TABLE referral_members(id uuid PRIMARY KEY,user_id uuid UNIQUE REFERENCES users(id) ON DELETE SET NULL,identity_hash text NOT NULL UNIQUE CHECK(identity_hash ~ '^[a-f0-9]{64}$'),code text NOT NULL UNIQUE CHECK(code ~ '^[A-Z0-9]{12}$'),status text NOT NULL CHECK(status IN('active','suspended','closed')),version integer NOT NULL CHECK(version>0),terms_policy_id uuid NOT NULL REFERENCES referral_policies(id),created_at timestamptz NOT NULL);
CREATE INDEX referral_member_status_idx ON referral_members(status,created_at DESC,id);
CREATE TABLE referral_attributions(id uuid PRIMARY KEY,buyer_user_id uuid UNIQUE REFERENCES users(id) ON DELETE SET NULL,buyer_identity_hash text NOT NULL UNIQUE CHECK(buyer_identity_hash ~ '^[a-f0-9]{64}$'),referrer_id uuid NOT NULL REFERENCES referral_members(id),created_at timestamptz NOT NULL);
CREATE INDEX referral_attribution_referrer_idx ON referral_attributions(referrer_id,created_at DESC,id);
ALTER TABLE pending_registrations ADD COLUMN referral_code text NOT NULL DEFAULT '' CHECK(referral_code='' OR referral_code ~ '^[A-Z0-9]{12}$');
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
CREATE TABLE referral_order_terms(order_id uuid PRIMARY KEY REFERENCES commerce_orders(id),attribution_id uuid NOT NULL REFERENCES referral_attributions(id),referrer_id uuid NOT NULL REFERENCES referral_members(id),policy_id uuid NOT NULL REFERENCES referral_policies(id),created_at timestamptz NOT NULL);
CREATE TRIGGER referral_terms_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON referral_order_terms FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
ALTER TABLE commerce_orders ADD COLUMN wallet_amount bigint NOT NULL DEFAULT 0 CHECK(wallet_amount>=0 AND wallet_amount<total_amount);
ALTER TABLE commerce_order_items ADD COLUMN wallet_amount bigint NOT NULL DEFAULT 0 CHECK(wallet_amount BETWEEN 0 AND total_amount);
ALTER TABLE commerce_refunds ADD COLUMN wallet_amount bigint NOT NULL DEFAULT 0 CHECK(wallet_amount>=0 AND wallet_amount<=amount),ADD COLUMN external_amount bigint;
UPDATE commerce_refunds SET external_amount=amount;
ALTER TABLE commerce_refunds ADD CONSTRAINT commerce_refund_tender_check CHECK(external_amount>=0 AND external_amount+wallet_amount=amount);
CREATE FUNCTION initialize_refund_external() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.external_amount IS NULL THEN NEW.external_amount=NEW.amount-NEW.wallet_amount; END IF; RETURN NEW; END $$;
CREATE TRIGGER commerce_refund_external BEFORE INSERT ON commerce_refunds FOR EACH ROW EXECUTE FUNCTION initialize_refund_external();
CREATE TABLE referral_credit_reservations(order_id uuid PRIMARY KEY REFERENCES commerce_orders(id),member_id uuid NOT NULL REFERENCES referral_members(id),amount bigint NOT NULL CHECK(amount BETWEEN 1 AND 1000000000000),status text NOT NULL CHECK(status IN('held','captured','released')),expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL,CHECK(expires_at>created_at));
CREATE INDEX referral_credit_holds_idx ON referral_credit_reservations(member_id,status,expires_at);
CREATE TABLE referral_earnings(id uuid PRIMARY KEY,item_id uuid NOT NULL UNIQUE REFERENCES commerce_order_items(id),member_id uuid NOT NULL REFERENCES referral_members(id),policy_id uuid NOT NULL REFERENCES referral_policies(id),cash_base bigint NOT NULL CHECK(cash_base>0),amount bigint NOT NULL CHECK(amount>0),hold_until timestamptz NOT NULL,created_at timestamptz NOT NULL);
CREATE INDEX referral_earning_release_idx ON referral_earnings(member_id,hold_until,id);
CREATE TRIGGER referral_earning_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON referral_earnings FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
-- One journal stores the pending, available and platform-offset postings atomically.
CREATE TABLE referral_credit_ledger(id uuid PRIMARY KEY,event_key text NOT NULL UNIQUE CHECK(length(event_key) BETWEEN 1 AND 200),member_id uuid NOT NULL REFERENCES referral_members(id),kind text NOT NULL CHECK(kind IN('pending','release','reverse_pending','reverse_available','spend','spend_refund')),earning_id uuid REFERENCES referral_earnings(id),order_id uuid REFERENCES commerce_orders(id),refund_id uuid REFERENCES commerce_refunds(id),pending_delta bigint NOT NULL,available_delta bigint NOT NULL,platform_delta bigint GENERATED ALWAYS AS (-pending_delta-available_delta) STORED,created_at timestamptz NOT NULL,CHECK(pending_delta<>0 OR available_delta<>0),CHECK((kind IN('pending','release') AND earning_id IS NOT NULL AND order_id IS NULL AND refund_id IS NULL) OR(kind IN('reverse_pending','reverse_available') AND earning_id IS NOT NULL AND refund_id IS NOT NULL AND order_id IS NULL) OR(kind='spend' AND order_id IS NOT NULL AND earning_id IS NULL AND refund_id IS NULL) OR(kind='spend_refund' AND refund_id IS NOT NULL AND earning_id IS NULL AND order_id IS NULL)));
CREATE UNIQUE INDEX referral_credit_earning_event_unique ON referral_credit_ledger(earning_id,kind) WHERE kind IN('pending','release');
CREATE UNIQUE INDEX referral_credit_earning_refund_unique ON referral_credit_ledger(earning_id,refund_id) WHERE kind IN('reverse_pending','reverse_available');
CREATE UNIQUE INDEX referral_credit_spend_unique ON referral_credit_ledger(order_id) WHERE kind='spend';
CREATE UNIQUE INDEX referral_credit_return_unique ON referral_credit_ledger(refund_id) WHERE kind='spend_refund';
CREATE INDEX referral_credit_owner_idx ON referral_credit_ledger(member_id,created_at DESC,id);
CREATE TRIGGER referral_credit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON referral_credit_ledger FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE TABLE referral_audit(id uuid PRIMARY KEY,actor text NOT NULL,action text NOT NULL,target_id text NOT NULL,details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),created_at timestamptz NOT NULL);
CREATE INDEX referral_audit_time_idx ON referral_audit(created_at DESC,id);
CREATE TRIGGER referral_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON referral_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE FUNCTION guard_referral_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Referral history cannot be deleted' USING ERRCODE='55000'; END IF;
 IF TG_TABLE_NAME='referral_members' THEN
  IF NEW.id<>OLD.id OR NEW.identity_hash<>OLD.identity_hash OR NEW.code<>OLD.code OR NEW.created_at<>OLD.created_at OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL) OR(OLD.status='closed' AND NEW.status<>'closed') THEN RAISE EXCEPTION 'Referral identity is immutable' USING ERRCODE='55000'; END IF;
 ELSE
  IF NEW.id<>OLD.id OR NEW.buyer_identity_hash<>OLD.buyer_identity_hash OR NEW.referrer_id<>OLD.referrer_id OR NEW.created_at<>OLD.created_at OR (NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id AND NEW.buyer_user_id IS NOT NULL) THEN RAISE EXCEPTION 'Attribution is immutable' USING ERRCODE='55000'; END IF;
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER referral_member_identity BEFORE UPDATE OR DELETE ON referral_members FOR EACH ROW EXECUTE FUNCTION guard_referral_identity();
CREATE TRIGGER referral_attribution_identity BEFORE UPDATE OR DELETE ON referral_attributions FOR EACH ROW EXECUTE FUNCTION guard_referral_identity();
CREATE TRIGGER referral_member_no_truncate BEFORE TRUNCATE ON referral_members FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE TRIGGER referral_attribution_no_truncate BEFORE TRUNCATE ON referral_attributions FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE FUNCTION validate_referral_attribution() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM referral_members m JOIN users u ON u.id=NEW.buyer_user_id CROSS JOIN referral_program p WHERE m.id=NEW.referrer_id AND m.user_id IS NOT NULL AND m.user_id<>u.id AND m.identity_hash<>NEW.buyer_identity_hash AND m.status='active' AND u.email_verified_at=NEW.created_at AND u.created_at=NEW.created_at AND p.enabled) OR EXISTS(SELECT 1 FROM referral_members WHERE user_id=NEW.buyer_user_id OR identity_hash=NEW.buyer_identity_hash) THEN RAISE EXCEPTION 'Invalid verified attribution' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
CREATE TRIGGER referral_attribution_validate BEFORE INSERT ON referral_attributions FOR EACH ROW EXECUTE FUNCTION validate_referral_attribution();
CREATE FUNCTION validate_referral_earning() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source record; expected bigint; BEGIN
 SELECT i.*,o.payment_status,o.renewal_subscription_id,t.policy_id AS terms_policy,t.referrer_id,p.rate_bps,p.max_reward,p.hold_days,p.product_kind,p.include_renewals INTO source FROM commerce_order_items i JOIN commerce_orders o ON o.id=i.order_id JOIN referral_order_terms t ON t.order_id=o.id JOIN referral_policies p ON p.id=t.policy_id WHERE i.id=NEW.item_id;
 IF NOT FOUND OR source.delivered_at IS NULL OR source.payment_status NOT IN('confirmed','partially_refunded') OR source.terms_policy<>NEW.policy_id OR source.referrer_id<>NEW.member_id OR(source.product_kind<>'all' AND source.product_kind<>source.kind) OR(source.renewal_subscription_id IS NOT NULL AND NOT source.include_renewals) OR NOT EXISTS(SELECT 1 FROM commerce_payments WHERE order_id=source.order_id) THEN RAISE EXCEPTION 'Ineligible reward source' USING ERRCODE='23514'; END IF;
 expected=least(source.max_reward,floor((source.total_amount-source.wallet_amount)::numeric*source.rate_bps/10000));
 IF NEW.cash_base<>source.total_amount-source.wallet_amount OR NEW.amount<>expected OR NEW.hold_until<source.delivered_at+source.hold_days*interval '1 day' THEN RAISE EXCEPTION 'Invalid reward amount or hold' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
CREATE TRIGGER referral_earning_validate BEFORE INSERT ON referral_earnings FOR EACH ROW EXECUTE FUNCTION validate_referral_earning();
CREATE FUNCTION guard_referral_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE balance numeric; held numeric; owner uuid; total bigint; BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Credit reservation cannot be deleted' USING ERRCODE='55000'; END IF;
 PERFORM id FROM referral_members WHERE id=NEW.member_id FOR NO KEY UPDATE;
 IF TG_OP='UPDATE' THEN
  IF NEW.order_id<>OLD.order_id OR NEW.member_id<>OLD.member_id OR NEW.amount<>OLD.amount OR NEW.expires_at<>OLD.expires_at OR NEW.created_at<>OLD.created_at OR(NEW.status<>OLD.status AND (OLD.status<>'held' OR NEW.status NOT IN('captured','released'))) THEN RAISE EXCEPTION 'Credit reservation cannot regress' USING ERRCODE='55000'; END IF;
 ELSE
  SELECT o.user_id,o.wallet_amount INTO owner,total FROM commerce_orders o WHERE o.id=NEW.order_id;
  IF NOT EXISTS(SELECT 1 FROM referral_members m CROSS JOIN referral_program p WHERE m.id=NEW.member_id AND m.user_id=owner AND m.status='active' AND p.enabled) OR total<>NEW.amount OR NEW.status<>'held' THEN RAISE EXCEPTION 'Invalid credit owner or order' USING ERRCODE='23514'; END IF;
  SELECT coalesce(sum(available_delta),0) INTO balance FROM referral_credit_ledger WHERE member_id=NEW.member_id;
  SELECT coalesce(sum(amount),0) INTO held FROM referral_credit_reservations WHERE member_id=NEW.member_id AND status='held';
  IF balance-held<NEW.amount THEN RAISE EXCEPTION 'Insufficient credit balance' USING ERRCODE='23514'; END IF;
 END IF; RETURN NEW; END $$;
CREATE TRIGGER referral_reservation_guard BEFORE INSERT OR UPDATE OR DELETE ON referral_credit_reservations FOR EACH ROW EXECUTE FUNCTION guard_referral_reservation();
CREATE TRIGGER referral_reservation_no_truncate BEFORE TRUNCATE ON referral_credit_reservations FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE FUNCTION validate_referral_credit_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE earning referral_earnings%ROWTYPE; reward_policy referral_policies%ROWTYPE; remainder numeric; target numeric; reduction numeric; refunded_cash numeric; paid_credit bigint; refund_row record; reservation referral_credit_reservations%ROWTYPE; BEGIN
 PERFORM id FROM referral_members WHERE id=NEW.member_id FOR NO KEY UPDATE;
 IF NEW.earning_id IS NOT NULL THEN
  SELECT * INTO earning FROM referral_earnings WHERE id=NEW.earning_id;
  IF earning.member_id<>NEW.member_id THEN RAISE EXCEPTION 'Reward ledger owner mismatch' USING ERRCODE='23514'; END IF;
  IF NEW.kind='pending' THEN
   IF NEW.pending_delta<>earning.amount OR NEW.available_delta<>0 THEN RAISE EXCEPTION 'Invalid pending reward' USING ERRCODE='23514'; END IF;
  ELSIF NEW.kind='release' THEN
   SELECT coalesce(sum(pending_delta),0) INTO remainder FROM referral_credit_ledger WHERE earning_id=earning.id;
   IF remainder<=0 OR NEW.pending_delta<>-remainder OR NEW.available_delta<>remainder OR NEW.created_at<earning.hold_until OR EXISTS(SELECT 1 FROM commerce_claims WHERE item_id=earning.item_id AND status IN('open','refund_approved')) THEN RAISE EXCEPTION 'Reward is not releasable' USING ERRCODE='23514'; END IF;
  ELSE
   SELECT r.*,c.item_id INTO refund_row FROM commerce_refunds r JOIN commerce_claims c ON c.id=r.claim_id WHERE r.id=NEW.refund_id;
   IF refund_row.item_id<>earning.item_id THEN RAISE EXCEPTION 'Reward refund source mismatch' USING ERRCODE='23514'; END IF;
   SELECT * INTO reward_policy FROM referral_policies WHERE id=earning.policy_id;
   SELECT coalesce(sum(r.external_amount),0) INTO refunded_cash FROM commerce_refunds r JOIN commerce_claims c ON c.id=r.claim_id WHERE c.item_id=earning.item_id;
   target=least(reward_policy.max_reward,floor(greatest(0,earning.cash_base-refunded_cash)::numeric*reward_policy.rate_bps/10000));
   SELECT coalesce(sum(pending_delta+available_delta),0) INTO remainder FROM referral_credit_ledger WHERE earning_id=earning.id;
   reduction=remainder-target;
   IF reduction<=0 OR (NEW.kind='reverse_pending' AND (NEW.pending_delta<>-reduction OR NEW.available_delta<>0 OR EXISTS(SELECT 1 FROM referral_credit_ledger WHERE earning_id=earning.id AND kind='release'))) OR(NEW.kind='reverse_available' AND (NEW.available_delta<>-reduction OR NEW.pending_delta<>0 OR NOT EXISTS(SELECT 1 FROM referral_credit_ledger WHERE earning_id=earning.id AND kind='release'))) THEN RAISE EXCEPTION 'Invalid cumulative reward reversal' USING ERRCODE='23514'; END IF;
  END IF;
 ELSIF NEW.kind='spend' THEN
  SELECT * INTO reservation FROM referral_credit_reservations WHERE order_id=NEW.order_id;
  IF NOT FOUND OR reservation.status<>'captured' OR reservation.member_id<>NEW.member_id OR NEW.available_delta<>-reservation.amount OR NEW.pending_delta<>0 THEN RAISE EXCEPTION 'Invalid credit capture' USING ERRCODE='23514'; END IF;
 ELSE
  SELECT r.*,c.order_id INTO refund_row FROM commerce_refunds r JOIN commerce_claims c ON c.id=r.claim_id WHERE r.id=NEW.refund_id;
  SELECT * INTO reservation FROM referral_credit_reservations WHERE order_id=refund_row.order_id;
  paid_credit=refund_row.wallet_amount;
  IF NOT FOUND OR reservation.status<>'captured' OR reservation.member_id<>NEW.member_id OR paid_credit<=0 OR NEW.available_delta<>paid_credit OR NEW.pending_delta<>0 THEN RAISE EXCEPTION 'Invalid credit refund' USING ERRCODE='23514'; END IF;
 END IF; RETURN NEW; END $$;
CREATE TRIGGER referral_credit_validate BEFORE INSERT ON referral_credit_ledger FOR EACH ROW EXECUTE FUNCTION validate_referral_credit_entry();
-- Replace only the promotion accounting function to recognize a real second tender.
CREATE OR REPLACE FUNCTION check_promotion_accounting() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; targets uuid[]; parent commerce_orders%ROWTYPE; usage promotion_redemptions%ROWTYPE; gross numeric; reduction numeric; net numeric; expected_status text; BEGIN
 IF TG_TABLE_NAME='commerce_orders' THEN targets=ARRAY[COALESCE(NEW.id,OLD.id)]; ELSIF TG_OP='UPDATE' THEN targets=ARRAY[NEW.order_id,OLD.order_id]; ELSE targets=ARRAY[COALESCE(NEW.order_id,OLD.order_id)]; END IF;
 FOREACH target IN ARRAY targets LOOP
 SELECT * INTO parent FROM commerce_orders WHERE id=target; IF NOT FOUND THEN CONTINUE; END IF;
 SELECT * INTO usage FROM promotion_redemptions WHERE order_id=target;
 IF parent.promotion_id IS NULL THEN IF FOUND THEN RAISE EXCEPTION 'Promotion usage requires a discounted order' USING ERRCODE='23514'; END IF; CONTINUE; END IF;
 IF NOT FOUND OR usage.promotion_id<>parent.promotion_id OR usage.discount_amount<>parent.discount_amount OR usage.user_id IS DISTINCT FROM parent.user_id OR usage.expires_at<>parent.expires_at THEN RAISE EXCEPTION 'Promotion usage does not match order' USING ERRCODE='23514'; END IF;
 SELECT sum(subtotal_amount),sum(discount_amount),sum(total_amount) INTO gross,reduction,net FROM commerce_order_items WHERE order_id=target;
 IF gross IS DISTINCT FROM parent.subtotal_amount::numeric OR reduction IS DISTINCT FROM parent.discount_amount::numeric OR net IS DISTINCT FROM parent.total_amount::numeric THEN RAISE EXCEPTION 'Promotion allocation mismatch' USING ERRCODE='23514'; END IF;
 expected_status=CASE WHEN parent.payment_status<>'pending' THEN 'consumed' WHEN parent.status IN('cancelled','expired') THEN 'released' WHEN parent.status='pending_payment' THEN 'reserved' ELSE NULL END;
 IF expected_status IS NULL OR usage.status<>expected_status THEN RAISE EXCEPTION 'Promotion lifecycle mismatch' USING ERRCODE='23514'; END IF;
 IF parent.payment_status<>'pending' AND NOT EXISTS(SELECT 1 FROM commerce_payments WHERE order_id=target AND amount+parent.wallet_amount=parent.total_amount) THEN RAISE EXCEPTION 'Payment tender mismatch' USING ERRCODE='23514'; END IF;
 END LOOP; RETURN NULL; END $$;
CREATE FUNCTION check_referral_tender() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; parent commerce_orders%ROWTYPE; held referral_credit_reservations%ROWTYPE; total_credit numeric; total_net numeric; expected text; source record; credit_returned numeric; cash_returned numeric; BEGIN
 IF TG_TABLE_NAME='commerce_orders' THEN target=COALESCE(NEW.id,OLD.id); ELSIF TG_TABLE_NAME='commerce_refunds' THEN SELECT order_id INTO target FROM commerce_claims WHERE id=COALESCE(NEW.claim_id,OLD.claim_id); ELSIF TG_TABLE_NAME='referral_credit_ledger' THEN
  target=COALESCE(NEW.order_id,OLD.order_id); IF target IS NULL AND COALESCE(NEW.refund_id,OLD.refund_id) IS NOT NULL THEN SELECT c.order_id INTO target FROM commerce_refunds r JOIN commerce_claims c ON c.id=r.claim_id WHERE r.id=COALESCE(NEW.refund_id,OLD.refund_id); END IF;
 ELSE target=COALESCE(NEW.order_id,OLD.order_id); END IF;
 IF target IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO parent FROM commerce_orders WHERE id=target; IF NOT FOUND THEN RETURN NULL; END IF;
 -- Historical pure-cash orders predate referral accounting and can include manual
 -- reconciliation records. Do not retroactively require a new tender receipt for
 -- those unrelated orders. Any referral source, reservation or credit allocation
 -- opts the entire order into the complete atomic accounting checks below.
 IF parent.wallet_amount=0
  AND NOT EXISTS(SELECT 1 FROM referral_order_terms WHERE order_id=target)
  AND NOT EXISTS(SELECT 1 FROM referral_credit_reservations WHERE order_id=target)
  AND NOT EXISTS(SELECT 1 FROM commerce_order_items WHERE order_id=target AND wallet_amount>0)
  AND NOT EXISTS(SELECT 1 FROM commerce_refunds r JOIN commerce_claims c ON c.id=r.claim_id WHERE c.order_id=target AND r.wallet_amount>0)
 THEN RETURN NULL; END IF;
 SELECT sum(wallet_amount),sum(total_amount) INTO total_credit,total_net FROM commerce_order_items WHERE order_id=target;
 IF total_credit IS DISTINCT FROM parent.wallet_amount::numeric OR total_net IS DISTINCT FROM parent.total_amount::numeric THEN RAISE EXCEPTION 'Credit line allocation mismatch' USING ERRCODE='23514'; END IF;
 SELECT * INTO held FROM referral_credit_reservations WHERE order_id=target;
 IF parent.wallet_amount>0 THEN
  expected=CASE WHEN parent.payment_status<>'pending' THEN 'captured' WHEN parent.status IN('cancelled','expired') THEN 'released' ELSE 'held' END;
  IF NOT FOUND OR held.amount<>parent.wallet_amount OR held.status<>expected OR (parent.user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM referral_members WHERE id=held.member_id AND user_id=parent.user_id)) THEN RAISE EXCEPTION 'Credit reservation mismatch' USING ERRCODE='23514'; END IF;
  IF expected='captured' AND NOT EXISTS(SELECT 1 FROM referral_credit_ledger WHERE order_id=target AND kind='spend' AND available_delta=-parent.wallet_amount) THEN RAISE EXCEPTION 'Missing credit capture' USING ERRCODE='23514'; END IF;
 ELSIF FOUND THEN RAISE EXCEPTION 'Unexpected credit reservation' USING ERRCODE='23514'; END IF;
 IF parent.payment_status<>'pending' AND NOT EXISTS(SELECT 1 FROM commerce_payments WHERE order_id=target AND amount=parent.total_amount-parent.wallet_amount) THEN RAISE EXCEPTION 'External payment mismatch' USING ERRCODE='23514'; END IF;
 FOR source IN SELECT i.id,i.wallet_amount,i.total_amount,coalesce(sum(r.wallet_amount),0) AS credit_returned,coalesce(sum(r.external_amount),0) AS cash_returned FROM commerce_order_items i LEFT JOIN commerce_claims c ON c.item_id=i.id LEFT JOIN commerce_refunds r ON r.claim_id=c.id WHERE i.order_id=target GROUP BY i.id LOOP
  IF source.credit_returned>source.wallet_amount OR source.cash_returned>source.total_amount-source.wallet_amount OR source.credit_returned<>floor((source.credit_returned+source.cash_returned)*source.wallet_amount/source.total_amount) THEN RAISE EXCEPTION 'Refund exceeds original tender' USING ERRCODE='23514'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM commerce_refunds r JOIN commerce_claims c ON c.id=r.claim_id WHERE c.order_id=target AND r.wallet_amount>0 AND NOT EXISTS(SELECT 1 FROM referral_credit_ledger l WHERE l.refund_id=r.id AND l.kind='spend_refund' AND l.available_delta=r.wallet_amount)) THEN RAISE EXCEPTION 'Missing credit refund posting' USING ERRCODE='23514'; END IF;
 RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER referral_order_accounting AFTER INSERT OR UPDATE OR DELETE ON commerce_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_tender();
CREATE CONSTRAINT TRIGGER referral_terms_accounting AFTER INSERT ON referral_order_terms DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_tender();
CREATE CONSTRAINT TRIGGER referral_item_accounting AFTER INSERT OR UPDATE OR DELETE ON commerce_order_items DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_tender();
CREATE CONSTRAINT TRIGGER referral_payment_accounting AFTER INSERT OR UPDATE OR DELETE ON commerce_payments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_tender();
CREATE CONSTRAINT TRIGGER referral_hold_accounting AFTER INSERT OR UPDATE OR DELETE ON referral_credit_reservations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_tender();
CREATE CONSTRAINT TRIGGER referral_refund_accounting AFTER INSERT OR UPDATE OR DELETE ON commerce_refunds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_tender();
CREATE CONSTRAINT TRIGGER referral_ledger_accounting AFTER INSERT ON referral_credit_ledger DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_tender();

CREATE FUNCTION validate_referral_terms() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM commerce_orders o JOIN referral_attributions a ON a.id=NEW.attribution_id AND a.buyer_user_id=o.user_id JOIN referral_members m ON m.id=a.referrer_id CROSS JOIN referral_program g WHERE o.id=NEW.order_id AND m.id=NEW.referrer_id AND m.user_id<>o.user_id AND m.status='active' AND m.terms_policy_id=NEW.policy_id AND g.enabled AND g.policy_id=NEW.policy_id) THEN RAISE EXCEPTION 'Referral order terms do not match attribution' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
CREATE TRIGGER referral_terms_validate BEFORE INSERT ON referral_order_terms FOR EACH ROW EXECUTE FUNCTION validate_referral_terms();
CREATE FUNCTION guard_wallet_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.wallet_amount<>OLD.wallet_amount THEN RAISE EXCEPTION 'Original wallet allocation is immutable' USING ERRCODE='55000'; END IF; RETURN NEW; END $$;
CREATE TRIGGER referral_order_wallet_snapshot BEFORE UPDATE OF wallet_amount ON commerce_orders FOR EACH ROW EXECUTE FUNCTION guard_wallet_snapshot();
CREATE TRIGGER referral_item_wallet_snapshot BEFORE UPDATE OF wallet_amount ON commerce_order_items FOR EACH ROW EXECUTE FUNCTION guard_wallet_snapshot();
CREATE TRIGGER commerce_refund_financial_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON commerce_refunds FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
CREATE FUNCTION check_referral_reward_accounting() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; targets uuid[]; selected referral_earnings%ROWTYPE; p referral_policies%ROWTYPE; base numeric; net numeric; pending numeric; expected numeric; BEGIN
 IF TG_TABLE_NAME='referral_earnings' THEN targets=ARRAY[COALESCE(NEW.id,OLD.id)]; ELSIF TG_TABLE_NAME='referral_credit_ledger' THEN targets=ARRAY[COALESCE(NEW.earning_id,OLD.earning_id)]; ELSE SELECT ARRAY(SELECT e.id FROM referral_earnings e JOIN commerce_claims c ON c.item_id=e.item_id WHERE c.id=COALESCE(NEW.claim_id,OLD.claim_id)) INTO targets; END IF;
 FOREACH target IN ARRAY targets LOOP
 IF target IS NULL THEN CONTINUE; END IF;
 SELECT * INTO selected FROM referral_earnings WHERE id=target; IF NOT FOUND THEN CONTINUE; END IF;
 SELECT * INTO p FROM referral_policies WHERE id=selected.policy_id;
 SELECT selected.cash_base-coalesce(sum(r.external_amount),0) INTO base FROM commerce_refunds r JOIN commerce_claims c ON c.id=r.claim_id WHERE c.item_id=selected.item_id;
 expected=least(p.max_reward,floor(greatest(0,base)*p.rate_bps/10000));
 SELECT coalesce(sum(pending_delta+available_delta),0),coalesce(sum(pending_delta),0) INTO net,pending FROM referral_credit_ledger WHERE earning_id=target;
 IF net<>expected OR pending<0 OR NOT EXISTS(SELECT 1 FROM referral_credit_ledger WHERE earning_id=target AND kind='pending' AND pending_delta=selected.amount) THEN RAISE EXCEPTION 'Reward journal does not match source/refunds' USING ERRCODE='23514'; END IF;
 END LOOP; RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER referral_earning_accounting AFTER INSERT ON referral_earnings DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_reward_accounting();
CREATE CONSTRAINT TRIGGER referral_reward_ledger_accounting AFTER INSERT ON referral_credit_ledger DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_reward_accounting();
CREATE CONSTRAINT TRIGGER referral_reward_refund_accounting AFTER INSERT ON commerce_refunds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_referral_reward_accounting();


