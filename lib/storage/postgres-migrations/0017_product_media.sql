CREATE TABLE commerce_product_media (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES commerce_products(id),
  storage_key text NOT NULL UNIQUE CHECK (storage_key ~ '^[a-f0-9]{32}\.webp$'),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 2400),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 2400),
  alt text NOT NULL DEFAULT '' CHECK (length(alt)<=250),
  sort_order integer NOT NULL CHECK (sort_order BETWEEN 0 AND 11),
  is_main boolean NOT NULL DEFAULT false,
  is_cover boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(product_id,sort_order) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX commerce_product_media_main ON commerce_product_media(product_id) WHERE is_main;
CREATE UNIQUE INDEX commerce_product_media_cover ON commerce_product_media(product_id) WHERE is_cover;
CREATE INDEX commerce_product_media_gallery ON commerce_product_media(product_id,sort_order,id);
