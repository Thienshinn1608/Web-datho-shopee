ALTER TABLE staff_roles DROP CONSTRAINT staff_roles_permissions_check;
ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_permissions_check CHECK (jsonb_typeof(permissions)='array' AND permissions <@ '["dashboard.read","audit.read","requests.read","requests.write","inventory.write","commerce.read","products.write","orders.write","claims.write","subscriptions.write","customers.read","privacy.read","privacy.write","carriers.read","carriers.write","support.read","support.write","promotions.read","promotions.write","content.read","content.write","referrals.read","referrals.write","notifications.read","notifications.write"]'::jsonb);

CREATE TABLE notification_announcements (
  id uuid PRIMARY KEY,
  request_key uuid NOT NULL UNIQUE,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 5 AND 160),
  body text NOT NULL CHECK (length(body) BETWEEN 5 AND 2000),
  target text NOT NULL CHECK (target IN ('notifications','orders','subscriptions','support','products','home','profile')),
  audience text NOT NULL CHECK (audience IN ('all','single')),
  target_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('draft','queued','archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 2147483647),
  created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 150),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_at timestamptz,
  recipient_count integer NOT NULL DEFAULT 0 CHECK (recipient_count BETWEEN 0 AND 10000),
  CHECK (audience<>'all' OR target_user_id IS NULL),
  CHECK (status<>'queued' OR published_at IS NOT NULL)
);
CREATE INDEX notification_announcements_status_idx ON notification_announcements(status,updated_at DESC,id);

CREATE TABLE notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK (source_kind IN ('legacy_order','commerce_order','shipment','legacy_claim','commerce_claim','subscription','support','support_reply','announcement')),
  source_id uuid NOT NULL,
  event_key text NOT NULL CHECK (length(event_key) BETWEEN 1 AND 160),
  kind text NOT NULL CHECK (kind IN ('order','payment','claim','subscription','support','announcement')),
  title text NOT NULL CHECK (length(title) BETWEEN 5 AND 160),
  body text NOT NULL CHECK (length(body) BETWEEN 5 AND 2000),
  target text NOT NULL CHECK (target IN ('notifications','orders','subscriptions','support','products','home','profile')),
  announcement_id uuid REFERENCES notification_announcements(id) ON DELETE RESTRICT,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','delivered','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_token uuid,
  leased_until timestamptz,
  error_code text CHECK (error_code IN ('delivery_failed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at timestamptz,
  UNIQUE(source_kind,source_id,event_key,user_id),
  UNIQUE(id,user_id),
  CHECK ((state='leased')=(lease_token IS NOT NULL AND leased_until IS NOT NULL)),
  CHECK (state<>'delivered' OR delivered_at IS NOT NULL)
);
CREATE INDEX notification_outbox_ready_idx ON notification_outbox(next_attempt_at,created_at,id) WHERE state IN ('pending','failed','leased');
CREATE INDEX notification_outbox_announcement_idx ON notification_outbox(announcement_id,state);
CREATE INDEX notification_outbox_owner_idx ON notification_outbox(user_id,created_at DESC,id);

CREATE TABLE customer_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz,
  FOREIGN KEY(event_id,user_id) REFERENCES notification_outbox(id,user_id) ON DELETE CASCADE,
  CHECK (read_at IS NULL OR read_at>=created_at)
);
CREATE INDEX customer_notifications_owner_idx ON customer_notifications(user_id,created_at DESC,id);
CREATE INDEX customer_notifications_unread_idx ON customer_notifications(user_id,created_at DESC,id) WHERE read_at IS NULL;

CREATE TABLE notification_audit (
  id uuid PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  announcement_id uuid NOT NULL REFERENCES notification_announcements(id) ON DELETE RESTRICT,
  actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 150),
  action text NOT NULL CHECK (action IN ('created','updated','published','archived')),
  version integer NOT NULL CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX notification_audit_created_idx ON notification_audit(created_at DESC,sequence DESC);
CREATE TRIGGER notification_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON notification_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();

CREATE FUNCTION queue_customer_notification(owner uuid,source text,source_identity uuid,event text,category text,heading text,description text,destination text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF owner IS NULL THEN RETURN; END IF;
  INSERT INTO notification_outbox(user_id,source_kind,source_id,event_key,kind,title,body,target)
    VALUES(owner,source,source_identity,event,category,heading,description,destination)
    ON CONFLICT(source_kind,source_id,event_key,user_id) DO NOTHING;
END $$;

-- Only fixed messages and internal destinations enter notifications. Customer
-- names, ticket text, product descriptions, credentials and provider payloads
-- are deliberately never copied into the outbox.
CREATE FUNCTION queue_business_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_row jsonb:=to_jsonb(NEW); previous_row jsonb; owner uuid; source uuid; revision text; state text;
BEGIN
  IF TG_OP='UPDATE' THEN previous_row:=to_jsonb(OLD); END IF;
  owner:=(current_row->>'user_id')::uuid;
  source:=(current_row->>'id')::uuid;
  revision:=COALESCE(current_row->>'version',current_row->>'updated_at',current_row->>'created_at','initial');
  state:=current_row->>'status';
  IF TG_TABLE_NAME IN ('requests','commerce_orders') THEN
    IF TG_OP='INSERT' OR state IS DISTINCT FROM previous_row->>'status' THEN
      PERFORM queue_customer_notification(owner,CASE WHEN TG_TABLE_NAME='requests' THEN 'legacy_order' ELSE 'commerce_order' END,source,'status:'||state||':'||revision,'order','Đơn hàng được cập nhật','Thông tin xử lý đơn hàng đã thay đổi. Mở đơn hàng để xem trạng thái hiện tại.','orders');
    END IF;
    IF current_row->>'payment_status' IN ('confirmed','partially_refunded','refunded') AND (TG_OP='INSERT' OR current_row->>'payment_status' IS DISTINCT FROM previous_row->>'payment_status') THEN
      PERFORM queue_customer_notification(owner,CASE WHEN TG_TABLE_NAME='requests' THEN 'legacy_order' ELSE 'commerce_order' END,source,'payment:'||(current_row->>'payment_status')||':'||revision,'payment','Thanh toán được cập nhật','Trạng thái thanh toán của đơn hàng đã thay đổi. Thông báo thanh toán không xác nhận việc giao hàng.','orders');
    END IF;
  ELSIF TG_TABLE_NAME IN ('legacy_support_claims','commerce_claims') THEN
    IF TG_OP='INSERT' OR state IS DISTINCT FROM previous_row->>'status' THEN
      PERFORM queue_customer_notification(owner,CASE WHEN TG_TABLE_NAME='legacy_support_claims' THEN 'legacy_claim' ELSE 'commerce_claim' END,source,'status:'||state||':'||revision,'claim','Cập nhật bảo hành và hoàn tiền','Yêu cầu sau bán đã được cập nhật. Xem chi tiết đơn hàng để biết kết quả xử lý.','orders');
    END IF;
  ELSIF TG_TABLE_NAME='commerce_subscriptions' THEN
    IF TG_OP='INSERT' OR state IS DISTINCT FROM previous_row->>'status' OR current_row->>'ends_at' IS DISTINCT FROM previous_row->>'ends_at' THEN
      PERFORM queue_customer_notification(owner,'subscription',source,'period:'||state||':'||(current_row->>'ends_at'),'subscription','Thuê bao được cập nhật','Trạng thái hoặc thời hạn thuê bao của bạn đã thay đổi. Xem thuê bao để biết thông tin hiện tại.','subscriptions');
    END IF;
  ELSIF TG_TABLE_NAME='support_tickets' THEN
    IF TG_OP='INSERT' OR state IS DISTINCT FROM previous_row->>'status' THEN
      PERFORM queue_customer_notification(owner,'support',source,'status:'||state||':'||revision,'support','Yêu cầu hỗ trợ được cập nhật','Yêu cầu hỗ trợ đã được ghi nhận hoặc thay đổi trạng thái. Mở trung tâm hỗ trợ để xem chi tiết.','support');
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER requests_notification AFTER INSERT OR UPDATE ON requests FOR EACH ROW EXECUTE FUNCTION queue_business_notifications();
CREATE TRIGGER commerce_orders_notification AFTER INSERT OR UPDATE ON commerce_orders FOR EACH ROW EXECUTE FUNCTION queue_business_notifications();
CREATE TRIGGER legacy_claims_notification AFTER INSERT OR UPDATE ON legacy_support_claims FOR EACH ROW EXECUTE FUNCTION queue_business_notifications();
CREATE TRIGGER commerce_claims_notification AFTER INSERT OR UPDATE ON commerce_claims FOR EACH ROW EXECUTE FUNCTION queue_business_notifications();
CREATE TRIGGER commerce_subscriptions_notification AFTER INSERT OR UPDATE ON commerce_subscriptions FOR EACH ROW EXECUTE FUNCTION queue_business_notifications();
CREATE TRIGGER support_tickets_notification AFTER INSERT OR UPDATE ON support_tickets FOR EACH ROW EXECUTE FUNCTION queue_business_notifications();

CREATE FUNCTION queue_support_reply_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner uuid;
BEGIN
  IF NEW.author_type='staff' AND NOT NEW.is_internal THEN
    SELECT user_id INTO owner FROM support_tickets WHERE id=NEW.ticket_id;
    PERFORM queue_customer_notification(owner,'support_reply',NEW.id,'reply','support','Bạn có phản hồi hỗ trợ','Nhân viên đã phản hồi yêu cầu hỗ trợ của bạn. Mở yêu cầu để đọc nội dung trong phiên đăng nhập an toàn.','support');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER support_reply_notification AFTER INSERT ON support_ticket_messages FOR EACH ROW EXECUTE FUNCTION queue_support_reply_notification();

CREATE FUNCTION queue_shipment_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner uuid;
BEGIN
  IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT user_id INTO owner FROM requests WHERE id=NEW.request_id;
    PERFORM queue_customer_notification(owner,'shipment',NEW.request_id,'status:'||NEW.status||':'||NEW.version::text,'order','Thông tin vận chuyển được cập nhật','Đơn đặt hộ có cập nhật vận chuyển. Xem đơn hàng để kiểm tra nhà vận chuyển và mã vận đơn nếu có.','orders');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER request_shipments_notification AFTER INSERT OR UPDATE ON request_shipments FOR EACH ROW EXECUTE FUNCTION queue_shipment_notification();
