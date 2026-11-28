ALTER TABLE staff_roles DROP CONSTRAINT staff_roles_permissions_check;
ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_permissions_check CHECK (jsonb_typeof(permissions) = 'array' AND permissions <@ '["dashboard.read","audit.read","requests.read","requests.write","inventory.write","commerce.read","products.write","orders.write","claims.write","subscriptions.write","customers.read","privacy.read","privacy.write","carriers.read","carriers.write","support.read","support.write","promotions.read","promotions.write","content.read","content.write"]'::jsonb);

CREATE TABLE content_documents (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (length(slug) BETWEEN 3 AND 100 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  kind text NOT NULL CHECK (kind IN ('page','faq','banner','notice','policy')),
  title text NOT NULL CHECK (length(title) BETWEEN 5 AND 160),
  summary text NOT NULL CHECK (length(summary) <= 500),
  body text NOT NULL CHECK (length(body) BETWEEN 5 AND 50000),
  status text NOT NULL CHECK (status IN ('draft','published','archived')),
  target text NOT NULL CHECK (target IN ('','products','shopee','support','policy','account')),
  link_label text NOT NULL CHECK (length(link_label) <= 60),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 10000),
  version integer NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 2147483647),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_at timestamptz,
  CHECK ((target = '') = (link_label = '')),
  CHECK (status <> 'published' OR published_at IS NOT NULL),
  CHECK (slug <> 'homepage-hero' OR kind = 'banner')
);
CREATE INDEX content_documents_public_idx ON content_documents(status,kind,position,updated_at DESC,id);
CREATE TABLE content_revisions (
  document_id uuid NOT NULL REFERENCES content_documents(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version > 0),
  actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 150),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(document_id,version)
);
CREATE TABLE content_audit (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE,
  document_id uuid NOT NULL REFERENCES content_documents(id) ON DELETE RESTRICT,
  actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 150),
  action text NOT NULL CHECK (action IN ('created','updated','published','archived')),
  version integer NOT NULL CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX content_audit_document_idx ON content_audit(document_id,sequence DESC);
CREATE FUNCTION reject_content_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Content history is immutable'; END;
$$;
CREATE TRIGGER content_audit_immutable BEFORE UPDATE OR DELETE ON content_audit FOR EACH ROW EXECUTE FUNCTION reject_content_history_mutation();
CREATE TRIGGER content_revisions_immutable BEFORE UPDATE OR DELETE ON content_revisions FOR EACH ROW EXECUTE FUNCTION reject_content_history_mutation();
