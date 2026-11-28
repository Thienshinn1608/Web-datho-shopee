CREATE TABLE postgres_backup_jobs (
  id uuid PRIMARY KEY,
  file_name text NOT NULL UNIQUE CHECK (file_name ~ '^[a-f0-9-]{36}\.dump$'),
  status text NOT NULL CHECK (status IN ('creating','verified','failed')),
  schema_name text NOT NULL CHECK (schema_name ~ '^[a-z][a-z0-9_]{0,62}$'),
  source_fingerprint text NOT NULL CHECK (source_fingerprint ~ '^[a-f0-9]{64}$'),
  migration_version integer NOT NULL CHECK (migration_version BETWEEN 1 AND 9999),
  size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes BETWEEN 0 AND 2199023255552),
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  created_by text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 150),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  verified_at timestamptz,
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[a-z_]{1,64}$'),
  CHECK (status <> 'verified' OR (size_bytes > 5 AND sha256 IS NOT NULL AND verified_at IS NOT NULL AND error_code IS NULL))
);
CREATE INDEX postgres_backup_jobs_created_idx ON postgres_backup_jobs(created_at DESC,id);
CREATE INDEX postgres_backup_jobs_status_idx ON postgres_backup_jobs(status,created_at DESC,id);

CREATE TABLE postgres_backup_audit (
  id uuid PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  job_id uuid NOT NULL REFERENCES postgres_backup_jobs(id) ON DELETE RESTRICT,
  actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 150),
  action text NOT NULL CHECK (action IN ('started','created','verified','failed','verification_failed','interrupted','restored')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX postgres_backup_audit_created_idx ON postgres_backup_audit(created_at DESC,sequence DESC);
CREATE TRIGGER postgres_backup_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON postgres_backup_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();
