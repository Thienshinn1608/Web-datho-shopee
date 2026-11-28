-- Keep commerce/order/inventory history when an administrator removes a listing.
ALTER TABLE commerce_products ADD COLUMN deleted_at timestamptz;
ALTER TABLE commerce_categories ADD COLUMN deleted_at timestamptz;
ALTER TABLE voucher_inventory ADD COLUMN deleted_at timestamptz;
