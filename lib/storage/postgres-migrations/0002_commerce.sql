CREATE TABLE commerce_products (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('digital','subscription')),
  fulfillment text NOT NULL CHECK (fulfillment IN ('instant','manual')),
  price bigint NOT NULL CHECK (price BETWEEN 1 AND 1000000000),
  duration_days integer NOT NULL CHECK (duration_days BETWEEN 0 AND 3650),
  warranty_days integer NOT NULL CHECK (warranty_days BETWEEN 0 AND 3650),
  active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX commerce_products_catalog_idx ON commerce_products(active,kind,created_at DESC,id);
CREATE TABLE commerce_cart_items (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES commerce_products(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY(user_id,product_id)
);
CREATE INDEX commerce_cart_product_idx ON commerce_cart_items(product_id);
CREATE TABLE commerce_orders (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  total_amount bigint NOT NULL CHECK (total_amount BETWEEN 1 AND 1000000000000),
  transfer_code text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('pending_payment','paid','fulfilled','cancelled','expired','refunded')),
  payment_status text NOT NULL CHECK (payment_status IN ('pending','confirmed','partially_refunded','refunded')),
  idempotency_key text NOT NULL,
  fingerprint text NOT NULL,
  consent_version text NOT NULL,
  renewal_subscription_id uuid,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(user_id,idempotency_key)
);
CREATE INDEX commerce_order_owner_idx ON commerce_orders(user_id,created_at DESC,id);
CREATE INDEX commerce_order_expiry_idx ON commerce_orders(expires_at) WHERE status = 'pending_payment';
CREATE INDEX commerce_order_status_idx ON commerce_orders(status,created_at DESC,id);
CREATE TABLE commerce_order_items (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES commerce_orders(id),
  product_id uuid NOT NULL REFERENCES commerce_products(id),
  product_name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('digital','subscription')),
  fulfillment text NOT NULL CHECK (fulfillment IN ('instant','manual')),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  unit_price bigint NOT NULL CHECK (unit_price BETWEEN 1 AND 1000000000),
  total_amount bigint NOT NULL CHECK (total_amount = unit_price * quantity),
  duration_days integer NOT NULL CHECK (duration_days BETWEEN 0 AND 3650),
  warranty_days integer NOT NULL CHECK (warranty_days BETWEEN 0 AND 3650),
  delivered_at timestamptz,
  sales_review_fingerprint text NOT NULL DEFAULT '',
  UNIQUE(id,product_id),
  UNIQUE(id,order_id),
  UNIQUE(id,order_id,product_id)
);
CREATE INDEX commerce_item_order_idx ON commerce_order_items(order_id,id);
CREATE INDEX commerce_item_product_idx ON commerce_order_items(product_id);
CREATE TABLE commerce_inventory (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES commerce_products(id),
  encrypted text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  status text NOT NULL CHECK (status IN ('available','reserved','sold','retired')),
  item_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(product_id,digest),
  UNIQUE(id,item_id),
  FOREIGN KEY(item_id,product_id) REFERENCES commerce_order_items(id,product_id),
  CHECK ((status = 'available' AND item_id IS NULL) OR (status IN ('reserved','sold') AND item_id IS NOT NULL) OR status = 'retired'),
  CHECK (encrypted <> '' OR status = 'retired')
);
CREATE INDEX commerce_inventory_available_idx ON commerce_inventory(product_id,status,created_at,id);
CREATE INDEX commerce_inventory_item_idx ON commerce_inventory(item_id);

-- One provider transaction can belong to only one payment domain/order. The
-- composite FKs below additionally prevent a payment row claiming another owner.
CREATE TABLE payment_transaction_registry (
  transaction_id text PRIMARY KEY,
  domain text NOT NULL CHECK (domain IN ('legacy','commerce')),
  legacy_request_id uuid REFERENCES requests(id),
  commerce_order_id uuid REFERENCES commerce_orders(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((domain = 'legacy' AND legacy_request_id IS NOT NULL AND commerce_order_id IS NULL) OR
         (domain = 'commerce' AND commerce_order_id IS NOT NULL AND legacy_request_id IS NULL)),
  UNIQUE(transaction_id,legacy_request_id),
  UNIQUE(transaction_id,commerce_order_id)
);
CREATE INDEX payment_registry_legacy_owner_idx ON payment_transaction_registry(legacy_request_id);
CREATE INDEX payment_registry_commerce_owner_idx ON payment_transaction_registry(commerce_order_id);
CREATE TABLE sepay_transactions (
  transaction_id text PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES requests(id),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 1000000000),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(transaction_id,request_id) REFERENCES payment_transaction_registry(transaction_id,legacy_request_id)
);
CREATE INDEX sepay_transactions_request_idx ON sepay_transactions(request_id,created_at DESC);
CREATE TABLE commerce_payments (
  transaction_id text PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES commerce_orders(id),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 1000000000000),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(transaction_id,order_id) REFERENCES payment_transaction_registry(transaction_id,commerce_order_id)
);

CREATE TABLE commerce_subscriptions (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  order_id uuid NOT NULL REFERENCES commerce_orders(id),
  item_id uuid NOT NULL UNIQUE,
  product_id uuid NOT NULL REFERENCES commerce_products(id),
  product_name text NOT NULL,
  status text NOT NULL CHECK (status IN ('active','cancelled','expired')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (ends_at > starts_at),
  FOREIGN KEY(item_id,order_id,product_id) REFERENCES commerce_order_items(id,order_id,product_id)
);
CREATE INDEX commerce_subscription_owner_idx ON commerce_subscriptions(user_id,ends_at,id);
CREATE INDEX commerce_subscription_expiry_idx ON commerce_subscriptions(status,ends_at);
CREATE INDEX commerce_subscription_order_idx ON commerce_subscriptions(order_id);
CREATE INDEX commerce_subscription_product_idx ON commerce_subscriptions(product_id);
ALTER TABLE commerce_orders ADD CONSTRAINT commerce_order_renewal_fk FOREIGN KEY(renewal_subscription_id) REFERENCES commerce_subscriptions(id);
CREATE INDEX commerce_order_renewal_idx ON commerce_orders(renewal_subscription_id);
CREATE TABLE commerce_subscription_periods (
  item_id uuid PRIMARY KEY REFERENCES commerce_order_items(id),
  subscription_id uuid NOT NULL REFERENCES commerce_subscriptions(id),
  duration_days integer NOT NULL CHECK (duration_days BETWEEN 1 AND 3650),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  revoked boolean NOT NULL DEFAULT false,
  CHECK (ends_at > starts_at)
);
CREATE INDEX commerce_subscription_period_owner_idx ON commerce_subscription_periods(subscription_id,starts_at);

CREATE TABLE commerce_claims (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  order_id uuid NOT NULL REFERENCES commerce_orders(id),
  item_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('warranty','refund')),
  reason text NOT NULL,
  status text NOT NULL CHECK (status IN ('open','rejected','replaced','refund_approved','refunded')),
  note text NOT NULL DEFAULT '',
  approved_amount bigint NOT NULL DEFAULT 0 CHECK (approved_amount BETWEEN 0 AND 1000000000000),
  refunded_amount bigint NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0 AND refunded_amount <= approved_amount),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,item_id),
  FOREIGN KEY(item_id,order_id) REFERENCES commerce_order_items(id,order_id)
);
CREATE UNIQUE INDEX commerce_claim_active_item_idx ON commerce_claims(item_id) WHERE status IN ('open','refund_approved');
CREATE INDEX commerce_claim_owner_idx ON commerce_claims(user_id,created_at DESC,id);
CREATE INDEX commerce_claim_order_idx ON commerce_claims(order_id);
CREATE TABLE commerce_refunds (
  id uuid PRIMARY KEY,
  claim_id uuid NOT NULL REFERENCES commerce_claims(id),
  reference text NOT NULL UNIQUE,
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 1000000000000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX commerce_refund_claim_idx ON commerce_refunds(claim_id);
CREATE TABLE commerce_deliveries (
  id uuid PRIMARY KEY,
  item_id uuid NOT NULL REFERENCES commerce_order_items(id),
  inventory_id uuid NOT NULL UNIQUE,
  encrypted text NOT NULL,
  claim_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(inventory_id,item_id) REFERENCES commerce_inventory(id,item_id),
  FOREIGN KEY(claim_id,item_id) REFERENCES commerce_claims(id,item_id)
);
CREATE INDEX commerce_delivery_item_idx ON commerce_deliveries(item_id);
CREATE INDEX commerce_delivery_claim_idx ON commerce_deliveries(claim_id);
CREATE TABLE commerce_audit (
  id uuid PRIMARY KEY,
  action text NOT NULL,
  target_id text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX commerce_audit_target_idx ON commerce_audit(target_id,created_at DESC,id);
