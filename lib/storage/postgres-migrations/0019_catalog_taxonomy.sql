CREATE TABLE commerce_categories (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 10000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE commerce_products ADD COLUMN category_id uuid REFERENCES commerce_categories(id);
ALTER TABLE commerce_products ADD COLUMN variant_group text NOT NULL DEFAULT '' CHECK (variant_group='' OR (variant_group ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(variant_group) <= 80));
ALTER TABLE commerce_products ADD COLUMN variant_label text NOT NULL DEFAULT '' CHECK (length(variant_label) <= 80);
CREATE INDEX commerce_products_category_idx ON commerce_products(category_id,active,created_at,id);
CREATE UNIQUE INDEX commerce_product_variant_term_idx ON commerce_products(variant_group,duration_days) WHERE variant_group<>'';
CREATE FUNCTION commerce_check_variant_group() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE group_key text;
BEGIN
  FOR group_key IN SELECT DISTINCT key FROM unnest(ARRAY[CASE WHEN TG_OP='UPDATE' THEN OLD.variant_group ELSE '' END,NEW.variant_group]) AS key WHERE key<>'' ORDER BY key LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(731908,pg_catalog.hashtext(pg_catalog.current_schema()::text || ':' || group_key));
  END LOOP;
  IF NEW.variant_group<>'' AND EXISTS(SELECT 1 FROM commerce_products p WHERE p.variant_group=NEW.variant_group AND p.id<>NEW.id AND (p.kind<>NEW.kind OR p.category_id IS DISTINCT FROM NEW.category_id)) THEN
    RAISE EXCEPTION 'Product variants must share kind and category' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commerce_product_variant_group BEFORE INSERT OR UPDATE OF variant_group,category_id,kind,duration_days ON commerce_products FOR EACH ROW EXECUTE FUNCTION commerce_check_variant_group();
