-- Independent, single-use recovery challenges for staff accounts only.
CREATE TABLE staff_password_resets (
  staff_id uuid PRIMARY KEY REFERENCES staff_users(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  otp_hash text NOT NULL CHECK (otp_hash ~ '^[a-f0-9]{64}$'),
  credential_version integer NOT NULL CHECK (credential_version >= 1),
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  last_sent_at timestamptz NOT NULL,
  CHECK (expires_at > last_sent_at)
);
CREATE INDEX staff_password_resets_expiry_idx ON staff_password_resets(expires_at);
