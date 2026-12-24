-- migrate:up
-- All coordinator functions are internal invoker-rights entry points. No client
-- receives SQL access; verified machine identity must be enforced by the adapter.
ALTER TABLE campus.principals ADD UNIQUE (workspace_id,id,kind);
CREATE TABLE campus.agents (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  principal_kind text GENERATED ALWAYS AS ('agent'::text) STORED,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 160),
  engine text NOT NULL CHECK (length(engine) BETWEEN 1 AND 128),
  capabilities text[] NOT NULL DEFAULT '{}',
  enabled boolean NOT NULL DEFAULT true,
  PRIMARY KEY (workspace_id,id),
  FOREIGN KEY (workspace_id,id,principal_kind) REFERENCES campus.principals(workspace_id,id,kind),
  CHECK (array_position(capabilities,NULL) IS NULL AND cardinality(capabilities)<=128)
);
CREATE TABLE campus.agent_sessions (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  agent_id uuid NOT NULL,
  connector_kind text NOT NULL CHECK (connector_kind IN ('mcp','native_bridge','human_assisted','provider_api')),
  external_session_key text NOT NULL CHECK (length(external_session_key) BETWEEN 1 AND 256),
  last_seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at >= last_seen_at),
  state text NOT NULL CHECK (state IN ('active','closed','expired')),
  PRIMARY KEY (workspace_id,project_id,id),
  UNIQUE (workspace_id,agent_id,connector_kind,external_session_key),
  FOREIGN KEY (workspace_id,project_id) REFERENCES campus.projects(workspace_id,id),
  FOREIGN KEY (workspace_id,agent_id) REFERENCES campus.agents(workspace_id,id)
);
CREATE TABLE campus.missions (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  room_id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  objective text NOT NULL CHECK (length(objective) BETWEEN 1 AND 8000),
  risk text NOT NULL CHECK (risk IN ('low','medium','high')),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','queued','running','review_required','rework_requested','accepted','blocked','failed','canceled')),
  required_capabilities text[] NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  fence bigint NOT NULL DEFAULT 0 CHECK (fence >= 0),
  creator_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id,project_id,id),
  FOREIGN KEY (workspace_id,project_id,room_id) REFERENCES campus.rooms(workspace_id,project_id,id),
  FOREIGN KEY (workspace_id,creator_id) REFERENCES campus.principals(workspace_id,id),
  CHECK (array_position(required_capabilities,NULL) IS NULL AND cardinality(required_capabilities)<=128)
);
CREATE INDEX mission_queue ON campus.missions(workspace_id,project_id,created_at,id) WHERE state='queued';
CREATE TABLE campus.mission_dependencies (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  mission_id uuid NOT NULL,
  depends_on_id uuid NOT NULL,
  PRIMARY KEY (workspace_id,project_id,mission_id,depends_on_id),
  FOREIGN KEY (workspace_id,project_id,mission_id) REFERENCES campus.missions(workspace_id,project_id,id),
  FOREIGN KEY (workspace_id,project_id,depends_on_id) REFERENCES campus.missions(workspace_id,project_id,id),
  CHECK (mission_id <> depends_on_id)
);
CREATE INDEX dependency_reverse ON campus.mission_dependencies(workspace_id,project_id,depends_on_id);
CREATE FUNCTION campus.guard_dependency() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE current_state text;
BEGIN
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'replace dependency while draft' USING ERRCODE='55000'; END IF;
  -- Take a WRITE lock on the project, not only SELECT FOR UPDATE; stale
  -- repeatable-read writers must fail serialization instead of creating a cycle.
  IF TG_OP='DELETE' THEN
    UPDATE campus.projects SET event_cursor=event_cursor WHERE workspace_id=OLD.workspace_id AND id=OLD.project_id;
    SELECT state INTO current_state FROM campus.missions WHERE workspace_id=OLD.workspace_id AND project_id=OLD.project_id AND id=OLD.mission_id;
    IF current_state IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'dependencies frozen' USING ERRCODE='55000'; END IF;
    RETURN OLD;
  END IF;
  UPDATE campus.projects SET event_cursor=event_cursor WHERE workspace_id=NEW.workspace_id AND id=NEW.project_id;
  SELECT state INTO current_state FROM campus.missions WHERE workspace_id=NEW.workspace_id AND project_id=NEW.project_id AND id=NEW.mission_id;
  IF current_state IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'dependencies frozen or unknown mission' USING ERRCODE='55000'; END IF;
  IF EXISTS (
    WITH RECURSIVE ancestors(id) AS (
      SELECT NEW.depends_on_id
      UNION
      SELECT d.depends_on_id FROM campus.mission_dependencies d JOIN ancestors a ON d.mission_id=a.id
      WHERE d.workspace_id=NEW.workspace_id AND d.project_id=NEW.project_id
    ) SELECT 1 FROM ancestors WHERE id=NEW.mission_id
  ) THEN RAISE EXCEPTION 'cyclic mission dependencies' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dependency_guard BEFORE INSERT OR UPDATE OR DELETE ON campus.mission_dependencies
  FOR EACH ROW EXECUTE FUNCTION campus.guard_dependency();

CREATE TABLE campus.attempts (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  mission_id uuid NOT NULL,
  session_id uuid NOT NULL,
  fence bigint NOT NULL CHECK (fence>0),
  state text NOT NULL CHECK (state IN ('running','submitted','expired','canceled','failed')),
  lease_until timestamptz NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  PRIMARY KEY (workspace_id,project_id,id),
  FOREIGN KEY (workspace_id,project_id,mission_id) REFERENCES campus.missions(workspace_id,project_id,id),
  FOREIGN KEY (workspace_id,project_id,session_id) REFERENCES campus.agent_sessions(workspace_id,project_id,id),
  UNIQUE (workspace_id,project_id,mission_id,fence),
  CHECK (lease_until>started_at),
  CHECK ((state='running' AND ended_at IS NULL) OR (state<>'running' AND ended_at IS NOT NULL AND ended_at>=started_at))
);
CREATE UNIQUE INDEX one_running_attempt ON campus.attempts(workspace_id,project_id,mission_id) WHERE state='running';
CREATE INDEX attempt_expiry ON campus.attempts(lease_until) WHERE state='running';
CREATE FUNCTION campus.guard_attempt() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' OR OLD.state<>'running' THEN
    RAISE EXCEPTION 'attempt history immutable' USING ERRCODE='55000';
  END IF;
  IF ROW(NEW.workspace_id,NEW.project_id,NEW.id,NEW.mission_id,NEW.session_id,NEW.fence,NEW.started_at)
    IS DISTINCT FROM ROW(OLD.workspace_id,OLD.project_id,OLD.id,OLD.mission_id,OLD.session_id,OLD.fence,OLD.started_at) THEN
    RAISE EXCEPTION 'attempt identity immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER attempt_guard BEFORE UPDATE OR DELETE ON campus.attempts
  FOR EACH ROW EXECUTE FUNCTION campus.guard_attempt();

CREATE FUNCTION campus.claim_mission(p_workspace uuid,p_project uuid,p_mission uuid,p_session uuid,
  p_version integer,p_lease_seconds integer,p_correlation text)
RETURNS campus.attempts LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE m campus.missions; s campus.agent_sessions; a campus.agents; result campus.attempts; t timestamptz;
BEGIN
  IF p_version IS NULL OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'invalid claim parameters' USING ERRCODE='22023';
  END IF;
  -- Consistent order: project -> mission -> session -> agent -> attempt -> event.
  UPDATE campus.projects SET event_cursor=event_cursor WHERE workspace_id=p_workspace AND id=p_project;
  SELECT * INTO m FROM campus.missions WHERE workspace_id=p_workspace AND project_id=p_project AND id=p_mission FOR UPDATE;
  IF NOT FOUND OR m.state<>'queued' OR m.version<>p_version OR m.risk='high' THEN
    RAISE EXCEPTION 'mission not claimable' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM campus.mission_dependencies d
    JOIN campus.missions dep ON (dep.workspace_id,dep.project_id,dep.id)=(d.workspace_id,d.project_id,d.depends_on_id)
    WHERE (d.workspace_id,d.project_id,d.mission_id)=(p_workspace,p_project,p_mission) AND dep.state<>'accepted') THEN
    RAISE EXCEPTION 'unresolved prerequisites' USING ERRCODE='55000';
  END IF;
  SELECT * INTO s FROM campus.agent_sessions WHERE workspace_id=p_workspace AND project_id=p_project AND id=p_session FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'session unavailable' USING ERRCODE='55000'; END IF;
  SELECT * INTO a FROM campus.agents WHERE workspace_id=p_workspace AND id=s.agent_id FOR UPDATE;
  t := clock_timestamp();
  IF NOT FOUND OR NOT a.enabled OR s.state<>'active' OR s.expires_at<=t OR NOT a.capabilities @> m.required_capabilities THEN
    RAISE EXCEPTION 'session unavailable or missing capabilities' USING ERRCODE='55000';
  END IF;
  UPDATE campus.missions SET state='running',version=version+1,fence=fence+1
    WHERE (workspace_id,project_id,id)=(p_workspace,p_project,p_mission) RETURNING * INTO m;
  INSERT INTO campus.attempts(workspace_id,project_id,id,mission_id,session_id,fence,state,lease_until,started_at)
    VALUES(p_workspace,p_project,gen_random_uuid(),p_mission,p_session,m.fence,'running',
      least(s.expires_at,t+make_interval(secs=>p_lease_seconds)),t) RETURNING * INTO result;
  INSERT INTO campus.events(workspace_id,project_id,id,type,entity_id,actor_id,payload,correlation_id)
    VALUES(p_workspace,p_project,gen_random_uuid(),'mission.claimed',p_mission,a.id,
      jsonb_build_object('attemptId',result.id,'fence',result.fence::text,'version',m.version),p_correlation);
  RETURN result;
END $$;
REVOKE EXECUTE ON FUNCTION campus.claim_mission(uuid,uuid,uuid,uuid,integer,integer,text) FROM PUBLIC;

CREATE FUNCTION campus.heartbeat_attempt(p_workspace uuid,p_project uuid,p_mission uuid,p_session uuid,
  p_attempt uuid,p_fence bigint,p_lease_seconds integer,p_correlation text)
RETURNS campus.attempts LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE m campus.missions; s campus.agent_sessions; a campus.agents; result campus.attempts; t timestamptz;
BEGIN
  IF p_fence IS NULL OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'invalid heartbeat parameters' USING ERRCODE='22023';
  END IF;
  UPDATE campus.projects SET event_cursor=event_cursor WHERE workspace_id=p_workspace AND id=p_project;
  SELECT * INTO m FROM campus.missions WHERE (workspace_id,project_id,id)=(p_workspace,p_project,p_mission) FOR UPDATE;
  IF NOT FOUND OR m.state<>'running' OR m.fence<>p_fence THEN RAISE EXCEPTION 'stale fence' USING ERRCODE='55000'; END IF;
  SELECT * INTO s FROM campus.agent_sessions WHERE (workspace_id,project_id,id)=(p_workspace,p_project,p_session) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'session unavailable' USING ERRCODE='55000'; END IF;
  SELECT * INTO a FROM campus.agents WHERE workspace_id=p_workspace AND id=s.agent_id FOR UPDATE;
  IF NOT FOUND OR NOT a.enabled OR s.state<>'active' THEN RAISE EXCEPTION 'session unavailable' USING ERRCODE='55000'; END IF;
  SELECT * INTO result FROM campus.attempts WHERE (workspace_id,project_id,id,mission_id,session_id,fence)=(p_workspace,p_project,p_attempt,p_mission,p_session,p_fence) FOR UPDATE;
  t:=clock_timestamp();
  IF NOT FOUND OR result.state<>'running' OR result.lease_until<=t OR s.expires_at<=t THEN RAISE EXCEPTION 'expired or foreign attempt' USING ERRCODE='55000'; END IF;
  UPDATE campus.attempts SET lease_until=least(s.expires_at,greatest(lease_until,t+make_interval(secs=>p_lease_seconds)))
    WHERE (workspace_id,project_id,id)=(p_workspace,p_project,p_attempt) RETURNING * INTO result;
  INSERT INTO campus.events(workspace_id,project_id,id,type,entity_id,actor_id,payload,correlation_id)
    VALUES(p_workspace,p_project,gen_random_uuid(),'mission.heartbeat',p_mission,a.id,
      jsonb_build_object('attemptId',result.id,'fence',result.fence::text),p_correlation);
  RETURN result;
END $$;
REVOKE EXECUTE ON FUNCTION campus.heartbeat_attempt(uuid,uuid,uuid,uuid,uuid,bigint,integer,text) FROM PUBLIC;

-- migrate:down
DO $$ BEGIN RAISE EXCEPTION 'Mission storage is forward-only; use reviewed corrective migration or restore'; END $$;
