-- Catalog text only. Prices, stock, identifiers and historical order snapshots stay unchanged.
CREATE TABLE commerce_product_translations (
  product_id uuid NOT NULL REFERENCES commerce_products(id) ON DELETE CASCADE,
  locale text NOT NULL CHECK (locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$' AND locale <> 'vi'),
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 300),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 12000),
  variant_label text NOT NULL DEFAULT '' CHECK (length(variant_label) <= 200),
  origin text NOT NULL DEFAULT 'auto' CHECK (origin IN ('auto','manual')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','ready','failed')),
  source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  error_code text NOT NULL DEFAULT '' CHECK (length(error_code) <= 64),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lock_token uuid, locked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (product_id,locale),
  CHECK (status <> 'ready' OR length(btrim(name)) > 0),
  CHECK ((status='processing') = (lock_token IS NOT NULL AND locked_at IS NOT NULL))
);
CREATE INDEX commerce_product_translations_queue ON commerce_product_translations(available_at) WHERE status IN ('queued','processing');
CREATE TABLE commerce_category_translations (
  category_id uuid NOT NULL REFERENCES commerce_categories(id) ON DELETE CASCADE,
  locale text NOT NULL CHECK (locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$' AND locale <> 'vi'),
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 300),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 12000),
  variant_label text NOT NULL DEFAULT '' CHECK (length(variant_label) <= 200),
  origin text NOT NULL DEFAULT 'auto' CHECK (origin IN ('auto','manual')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','ready','failed')),
  source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  error_code text NOT NULL DEFAULT '' CHECK (length(error_code) <= 64),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lock_token uuid, locked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (category_id,locale),
  CHECK (status <> 'ready' OR length(btrim(name)) > 0),
  CHECK ((status='processing') = (lock_token IS NOT NULL AND locked_at IS NOT NULL))
);
CREATE INDEX commerce_category_translations_queue ON commerce_category_translations(available_at) WHERE status IN ('queued','processing');
