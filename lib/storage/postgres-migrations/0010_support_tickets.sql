ALTER TABLE staff_roles DROP CONSTRAINT staff_roles_permissions_check;
ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_permissions_check CHECK (jsonb_typeof(permissions) = 'array' AND permissions <@ '["dashboard.read","audit.read","requests.read","requests.write","inventory.write","commerce.read","products.write","orders.write","claims.write","subscriptions.write","customers.read","privacy.read","privacy.write","carriers.read","carriers.write","support.read","support.write"]'::jsonb);

CREATE TABLE support_tickets (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  subject text NOT NULL CHECK (length(subject) BETWEEN 5 AND 160),
  status text NOT NULL CHECK (status IN ('open','in_progress','waiting_customer','resolved','closed')),
  priority text NOT NULL CHECK (priority IN ('low','normal','high','urgent')),
  assignee_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  version integer NOT NULL CHECK (version BETWEEN 1 AND 2147483647),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_message_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_tickets_owner_updated_idx ON support_tickets(user_id,updated_at DESC,id);
CREATE INDEX support_tickets_status_priority_idx ON support_tickets(status,priority,updated_at DESC,id);
CREATE INDEX support_tickets_assignee_updated_idx ON support_tickets(assignee_id,updated_at DESC,id);
CREATE TABLE support_ticket_messages (
  id uuid PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  ticket_id uuid NOT NULL REFERENCES support_tickets(id),
  author_type text NOT NULL CHECK (author_type IN ('customer','staff')),
  customer_id uuid REFERENCES users(id) ON DELETE SET NULL,
  staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 6000),
  is_internal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((author_type='customer' AND staff_id IS NULL AND NOT is_internal) OR (author_type='staff' AND customer_id IS NULL))
);
CREATE INDEX support_messages_ticket_sequence_idx ON support_ticket_messages(ticket_id,sequence DESC);
CREATE INDEX support_messages_customer_idx ON support_ticket_messages(customer_id);
CREATE TABLE support_ticket_audit (
  id uuid PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  ticket_id uuid NOT NULL REFERENCES support_tickets(id),
  actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 150),
  action text NOT NULL CHECK (action IN ('created','customer.replied','customer.reopened','staff.replied','staff.noted','ticket.updated','ticket.erased')),
  version integer NOT NULL CHECK (version>0),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_audit_ticket_sequence_idx ON support_ticket_audit(ticket_id,sequence DESC);
CREATE TRIGGER support_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON support_ticket_audit FOR EACH STATEMENT EXECUTE FUNCTION deny_immutable_mutation();

CREATE FUNCTION erase_customer_support_threads() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ticket support_tickets;
BEGIN
  IF EXISTS(SELECT 1 FROM support_tickets WHERE user_id=OLD.id AND status IN ('open','in_progress','waiting_customer')) THEN
    RAISE EXCEPTION 'Unresolved support tickets must be closed before account erasure' USING ERRCODE='23514';
  END IF;
  FOR ticket IN SELECT * FROM support_tickets WHERE user_id=OLD.id ORDER BY id FOR UPDATE LOOP
    UPDATE support_ticket_messages SET body='[Nội dung đã được ẩn danh]',customer_id=NULL WHERE ticket_id=ticket.id;
    UPDATE support_tickets SET subject='Yêu cầu đã ẩn danh',version=version+1,updated_at=clock_timestamp() WHERE id=ticket.id;
    INSERT INTO support_ticket_audit(id,ticket_id,actor,action,version,details) VALUES(gen_random_uuid(),ticket.id,'privacy-erasure','ticket.erased',ticket.version+1,'{}');
  END LOOP;
  RETURN OLD;
END $$;
CREATE TRIGGER users_erase_support_threads BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION erase_customer_support_threads();
