-- Knowledge sources remain private, versioned content. Existing CMS limits stay intact.
ALTER TABLE content_documents DROP CONSTRAINT content_documents_body_check;
ALTER TABLE content_documents ADD CONSTRAINT content_documents_body_check CHECK (
  length(body) >= 5 AND (
    (slug LIKE 'knowledge-%' AND octet_length(body) <= 5242880) OR
    (slug NOT LIKE 'knowledge-%' AND length(body) <= 50000)
  )
);
ALTER TABLE content_documents ADD COLUMN deleted_at timestamptz;
ALTER TABLE content_documents ADD CONSTRAINT content_documents_deleted_knowledge_check
  CHECK (deleted_at IS NULL OR (slug LIKE 'knowledge-%' AND status = 'archived'));
ALTER TABLE content_audit DROP CONSTRAINT content_audit_action_check;
ALTER TABLE content_audit ADD CONSTRAINT content_audit_action_check
  CHECK (action IN ('created','updated','published','archived','deleted'));
