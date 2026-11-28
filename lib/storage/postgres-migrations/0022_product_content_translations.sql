-- Only public product copy enters this queue. Commercial fields stay untouched.
ALTER TABLE commerce_products ADD COLUMN content jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(content)='object' AND octet_length(content::text)<=131072);
CREATE TABLE commerce_product_translation_fields (
  product_id uuid NOT NULL REFERENCES commerce_products(id) ON DELETE CASCADE,
  locale text NOT NULL DEFAULT 'en' CHECK(locale='en'),
  field text NOT NULL CHECK(field IN ('name','description','detailedDescription','benefits','usageInstructions','policy')),
  translated_text text NOT NULL DEFAULT '' CHECK(length(translated_text)<=24000),
  source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'),
  origin text NOT NULL DEFAULT 'auto' CHECK(origin IN ('auto','manual')),
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','ready','failed')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
  error_code text NOT NULL DEFAULT '' CHECK(length(error_code)<=64),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lock_token uuid, locked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(product_id,locale,field),
  CHECK ((status='processing')=(lock_token IS NOT NULL AND locked_at IS NOT NULL))
);
CREATE INDEX commerce_product_translation_fields_queue ON commerce_product_translation_fields(available_at,product_id) WHERE status IN ('queued','processing');
CREATE TABLE commerce_translation_segments (
  source_hash text PRIMARY KEY CHECK(source_hash ~ '^[a-f0-9]{64}$'),
  translated_text text NOT NULL CHECK(length(translated_text)>0 AND length(translated_text)<=4000),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE commerce_translation_limits (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  usage_day date NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC')::date,
  used_characters integer NOT NULL DEFAULT 0 CHECK(used_characters>=0),
  next_request_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  blocked_until timestamptz
);
INSERT INTO commerce_translation_limits(id) VALUES(true);
