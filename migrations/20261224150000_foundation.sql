-- migrate:up
CREATE SCHEMA campus;

CREATE TABLE campus.workspaces (
  id uuid PRIMARY KEY,
  organization_id text NOT NULL CHECK (length(organization_id) > 0),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160)
);
CREATE TABLE campus.principals (
  workspace_id uuid NOT NULL REFERENCES campus.workspaces(id),
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('human','agent','system')),
  external_subject text NOT NULL CHECK (length(external_subject) > 0),
  PRIMARY KEY (workspace_id,id),
  UNIQUE (workspace_id,kind,external_subject)
);
CREATE TABLE campus.workspace_memberships (
  workspace_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('viewer','operator','reviewer','admin','finops')),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (workspace_id,principal_id,role),
  FOREIGN KEY (workspace_id,principal_id) REFERENCES campus.principals(workspace_id,id)
);
CREATE TABLE campus.projects (
  workspace_id uuid NOT NULL REFERENCES campus.workspaces(id),
  id uuid NOT NULL UNIQUE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  external_ref text,
  event_cursor bigint NOT NULL DEFAULT 0 CHECK (event_cursor >= 0),
  PRIMARY KEY (workspace_id,id)
);
CREATE TABLE campus.project_memberships (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  role text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (workspace_id,project_id,principal_id,role),
  FOREIGN KEY (workspace_id,project_id) REFERENCES campus.projects(workspace_id,id),
  FOREIGN KEY (workspace_id,principal_id,role)
    REFERENCES campus.workspace_memberships(workspace_id,principal_id,role)
);
CREATE TABLE campus.rooms (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  kind text NOT NULL CHECK (kind IN ('operative','general','review')),
  PRIMARY KEY (workspace_id,project_id,id),
  FOREIGN KEY (workspace_id,project_id) REFERENCES campus.projects(workspace_id,id)
);
CREATE TABLE campus.events (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  seq bigint NOT NULL CHECK (seq > 0),
  id uuid NOT NULL UNIQUE,
  type text NOT NULL CHECK (length(type) BETWEEN 1 AND 96),
  entity_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id uuid NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536),
  correlation_id text NOT NULL CHECK (length(correlation_id) BETWEEN 1 AND 256),
  schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version > 0),
  PRIMARY KEY (workspace_id,project_id,seq),
  FOREIGN KEY (workspace_id,project_id) REFERENCES campus.projects(workspace_id,id),
  FOREIGN KEY (workspace_id,actor_id) REFERENCES campus.principals(workspace_id,id)
);
CREATE TABLE campus.outbox (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  seq bigint NOT NULL,
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  dispatched_at timestamptz,
  PRIMARY KEY (workspace_id,project_id,seq),
  FOREIGN KEY (workspace_id,project_id,seq) REFERENCES campus.events(workspace_id,project_id,seq)
);
CREATE INDEX outbox_pending ON campus.outbox(available_at,workspace_id,project_id,seq)
  WHERE dispatched_at IS NULL;

CREATE TABLE campus.idempotency_keys (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  scope text NOT NULL CHECK (length(scope) BETWEEN 1 AND 128),
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 256),
  request_hash bytea NOT NULL CHECK (octet_length(request_hash)=32),
  response_ref jsonb CHECK (response_ref IS NULL OR jsonb_typeof(response_ref)='object'),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id,project_id,principal_id,scope,key),
  FOREIGN KEY (workspace_id,project_id) REFERENCES campus.projects(workspace_id,id),
  FOREIGN KEY (workspace_id,principal_id) REFERENCES campus.principals(workspace_id,id)
);

-- Project row lock serializes allocation; rollback undoes both cursor and event.
-- No caller may nominate a sequence. No SECURITY DEFINER / implicit privilege elevation.
CREATE FUNCTION campus.allocate_event_seq() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  UPDATE campus.projects SET event_cursor = event_cursor + 1
  WHERE workspace_id = NEW.workspace_id AND id = NEW.project_id
  RETURNING event_cursor INTO NEW.seq;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown project ancestry' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER allocate_event_seq BEFORE INSERT ON campus.events
  FOR EACH ROW EXECUTE FUNCTION campus.allocate_event_seq();

CREATE FUNCTION campus.enqueue_event() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO campus.outbox(workspace_id,project_id,seq)
  VALUES (NEW.workspace_id,NEW.project_id,NEW.seq);
  RETURN NEW;
END;
$$;
CREATE TRIGGER enqueue_event AFTER INSERT ON campus.events
  FOR EACH ROW EXECUTE FUNCTION campus.enqueue_event();

CREATE FUNCTION campus.prevent_event_mutation() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'event journal is append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER immutable_event_rows BEFORE UPDATE OR DELETE ON campus.events
  FOR EACH ROW EXECUTE FUNCTION campus.prevent_event_mutation();
CREATE TRIGGER immutable_event_truncate BEFORE TRUNCATE ON campus.events
  FOR EACH STATEMENT EXECUTE FUNCTION campus.prevent_event_mutation();

-- migrate:down
-- Deliberately irreversible: a down migration must never erase committed journal data.
DO $$ BEGIN RAISE EXCEPTION 'Foundation is forward-only; use a reviewed corrective migration or restore'; END $$;
