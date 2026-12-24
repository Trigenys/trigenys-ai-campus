-- migrate:up
ALTER TABLE campus.attempts ADD UNIQUE(workspace_id,project_id,mission_id,id);
CREATE TABLE campus.results (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  mission_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  summary text NOT NULL CHECK(length(summary) BETWEEN 1 AND 8000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,project_id,mission_id,attempt_id),
  FOREIGN KEY(workspace_id,project_id,mission_id,attempt_id) REFERENCES campus.attempts(workspace_id,project_id,mission_id,id)
);
CREATE TABLE campus.artifacts (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  mission_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  kind text NOT NULL CHECK(kind IN ('file','commit','pull_request','test_report','document','other')),
  locator text NOT NULL CHECK(length(locator) BETWEEN 1 AND 2048),
  digest text CHECK(digest ~ '^[a-fA-F0-9]{64}$'),
  PRIMARY KEY(workspace_id,project_id,mission_id,attempt_id,id),
  FOREIGN KEY(workspace_id,project_id,mission_id,attempt_id) REFERENCES campus.results(workspace_id,project_id,mission_id,attempt_id)
);
CREATE TABLE campus.reviews (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  mission_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  id uuid NOT NULL UNIQUE,
  reviewer_id uuid NOT NULL,
  verdict text NOT NULL CHECK(verdict IN ('recommend_accept','request_changes')),
  summary text NOT NULL CHECK(length(summary) BETWEEN 1 AND 8000),
  artifact_ids uuid[] NOT NULL CHECK(array_position(artifact_ids,NULL) IS NULL AND cardinality(artifact_ids)<=64),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,project_id,mission_id,attempt_id,reviewer_id),
  FOREIGN KEY(workspace_id,project_id,mission_id,attempt_id) REFERENCES campus.results(workspace_id,project_id,mission_id,attempt_id),
  FOREIGN KEY(workspace_id,reviewer_id) REFERENCES campus.principals(workspace_id,id)
);
CREATE TABLE campus.decisions (
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  mission_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  expected_version integer NOT NULL CHECK(expected_version>=1),
  decision text NOT NULL CHECK(decision IN ('accept','request_rework')),
  reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,project_id,mission_id,attempt_id),
  FOREIGN KEY(workspace_id,project_id,mission_id,attempt_id) REFERENCES campus.results(workspace_id,project_id,mission_id,attempt_id),
  FOREIGN KEY(workspace_id,actor_id) REFERENCES campus.principals(workspace_id,id)
);
-- Reuse the append-only trigger for immutable facts.
CREATE TRIGGER immutable_results BEFORE UPDATE OR DELETE ON campus.results FOR EACH ROW EXECUTE FUNCTION campus.prevent_event_mutation();
CREATE TRIGGER immutable_artifacts BEFORE UPDATE OR DELETE ON campus.artifacts FOR EACH ROW EXECUTE FUNCTION campus.prevent_event_mutation();
CREATE TRIGGER immutable_reviews BEFORE UPDATE OR DELETE ON campus.reviews FOR EACH ROW EXECUTE FUNCTION campus.prevent_event_mutation();
CREATE TRIGGER immutable_decisions BEFORE UPDATE OR DELETE ON campus.decisions FOR EACH ROW EXECUTE FUNCTION campus.prevent_event_mutation();

-- Internal, invoker-rights helpers. Project first preserves prior lock order.
CREATE FUNCTION campus.lock_mission(p_w uuid,p_p uuid,p_m uuid) RETURNS campus.missions
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE m campus.missions;
BEGIN
  UPDATE campus.projects SET event_cursor=event_cursor WHERE (workspace_id,id)=(p_w,p_p);
  SELECT * INTO m FROM campus.missions WHERE (workspace_id,project_id,id)=(p_w,p_p,p_m) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'mission not found in scope' USING ERRCODE='55000'; END IF;
  RETURN m;
END $$;
CREATE FUNCTION campus.require_human_role(p_w uuid,p_p uuid,p_actor uuid,p_roles text[]) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  PERFORM 1 FROM campus.principals k JOIN campus.workspace_memberships w
    ON (w.workspace_id,w.principal_id)=(k.workspace_id,k.id)
    JOIN campus.project_memberships p ON (p.workspace_id,p.principal_id,p.role)=(w.workspace_id,w.principal_id,w.role)
    WHERE k.workspace_id=p_w AND k.id=p_actor AND k.kind='human' AND p.project_id=p_p
      AND w.active AND p.active AND p.role=ANY(p_roles)
    FOR SHARE OF k,w,p;
  IF NOT FOUND THEN RAISE EXCEPTION 'human grant unavailable' USING ERRCODE='55000'; END IF;
END $$;
CREATE FUNCTION campus.require_agent_session(p_w uuid,p_p uuid,p_session uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE s campus.agent_sessions; a campus.agents;
BEGIN
  SELECT * INTO s FROM campus.agent_sessions WHERE (workspace_id,project_id,id)=(p_w,p_p,p_session) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'session unavailable' USING ERRCODE='55000'; END IF;
  SELECT * INTO a FROM campus.agents WHERE (workspace_id,id)=(p_w,s.agent_id) FOR UPDATE;
  IF NOT FOUND OR NOT a.enabled OR s.state<>'active' OR s.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'session unavailable' USING ERRCODE='55000';
  END IF;
  RETURN a.id;
END $$;
CREATE FUNCTION campus.mission_event(p_w uuid,p_p uuid,p_m uuid,p_actor uuid,p_type text,p_payload jsonb,p_correlation text) RETURNS void
LANGUAGE sql SET search_path=pg_catalog AS $$
  INSERT INTO campus.events(workspace_id,project_id,id,type,entity_id,actor_id,payload,correlation_id)
  VALUES(p_w,p_p,gen_random_uuid(),p_type,p_m,p_actor,p_payload,p_correlation)
$$;

CREATE FUNCTION campus.submit_mission_result(p_w uuid,p_p uuid,p_m uuid,p_session uuid,p_attempt uuid,p_fence bigint,
  p_summary text,p_refs jsonb,p_correlation text) RETURNS campus.missions
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE m campus.missions; at campus.attempts; actor uuid; ref jsonb; t timestamptz;
BEGIN
  IF p_fence IS NULL OR p_refs IS NULL OR jsonb_typeof(p_refs)<>'array' OR octet_length(p_refs::text)>262144 THEN
    RAISE EXCEPTION 'invalid result references' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_refs)>64 THEN RAISE EXCEPTION 'too many references' USING ERRCODE='22023'; END IF;
  m:=campus.lock_mission(p_w,p_p,p_m);
  IF m.state<>'running' OR m.fence<>p_fence THEN RAISE EXCEPTION 'stale result fence' USING ERRCODE='55000'; END IF;
  actor:=campus.require_agent_session(p_w,p_p,p_session);
  SELECT * INTO at FROM campus.attempts
    WHERE (workspace_id,project_id,mission_id,id,session_id,fence)=(p_w,p_p,p_m,p_attempt,p_session,p_fence) FOR UPDATE;
  t:=clock_timestamp();
  IF NOT FOUND OR at.state<>'running' OR at.lease_until<=t OR
    NOT EXISTS(SELECT 1 FROM campus.agent_sessions WHERE (workspace_id,project_id,id)=(p_w,p_p,p_session) AND expires_at>t) THEN
    RAISE EXCEPTION 'expired or foreign result holder' USING ERRCODE='55000';
  END IF;
  INSERT INTO campus.results(workspace_id,project_id,mission_id,attempt_id,summary) VALUES(p_w,p_p,p_m,p_attempt,p_summary);
  FOR ref IN SELECT value FROM jsonb_array_elements(p_refs) LOOP
    IF jsonb_typeof(ref)<>'object' OR jsonb_typeof(ref->'id') IS DISTINCT FROM 'string'
       OR jsonb_typeof(ref->'kind') IS DISTINCT FROM 'string' OR jsonb_typeof(ref->'locator') IS DISTINCT FROM 'string'
       OR (ref ? 'digest' AND jsonb_typeof(ref->'digest') IS DISTINCT FROM 'string')
       OR (ref - ARRAY['id','kind','locator','digest']) <> '{}'::jsonb THEN
       RAISE EXCEPTION 'invalid artifact reference' USING ERRCODE='22023';
    END IF;
    INSERT INTO campus.artifacts(workspace_id,project_id,mission_id,attempt_id,id,kind,locator,digest)
      VALUES(p_w,p_p,p_m,p_attempt,(ref->>'id')::uuid,ref->>'kind',ref->>'locator',ref->>'digest');
  END LOOP;
  -- Recheck wall clock after validating/persisting references. No stale lease may commit a result.
  t:=clock_timestamp();
  IF at.lease_until<=t OR NOT EXISTS(SELECT 1 FROM campus.agent_sessions
      WHERE (workspace_id,project_id,id)=(p_w,p_p,p_session) AND expires_at>t) THEN
    RAISE EXCEPTION 'expired result holder' USING ERRCODE='55000';
  END IF;
  UPDATE campus.attempts SET state='submitted',ended_at=t WHERE (workspace_id,project_id,id)=(p_w,p_p,p_attempt);
  UPDATE campus.missions SET state='review_required',version=version+1 WHERE (workspace_id,project_id,id)=(p_w,p_p,p_m) RETURNING * INTO m;
  PERFORM campus.mission_event(p_w,p_p,p_m,actor,'mission.result_submitted',jsonb_build_object('attemptId',p_attempt,'version',m.version),p_correlation);
  RETURN m;
END $$;

-- Expiry is deliberately blocked, not automatically queued or externally retried.
CREATE FUNCTION campus.reap_attempt(p_w uuid,p_p uuid,p_m uuid,p_attempt uuid,p_fence bigint,p_system uuid,p_correlation text)
RETURNS campus.missions LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE m campus.missions; at campus.attempts; t timestamptz;
BEGIN
  IF p_fence IS NULL THEN RAISE EXCEPTION 'missing fence' USING ERRCODE='22023'; END IF;
  m:=campus.lock_mission(p_w,p_p,p_m);
  PERFORM 1 FROM campus.principals WHERE (workspace_id,id)=(p_w,p_system) AND kind='system' FOR SHARE;
  IF NOT FOUND OR m.state<>'running' OR m.fence<>p_fence THEN RAISE EXCEPTION 'not reapable' USING ERRCODE='55000'; END IF;
  SELECT * INTO at FROM campus.attempts WHERE (workspace_id,project_id,mission_id,id,fence)=(p_w,p_p,p_m,p_attempt,p_fence) FOR UPDATE;
  t:=clock_timestamp();
  IF NOT FOUND OR at.state<>'running' OR at.lease_until>t THEN RAISE EXCEPTION 'not expired' USING ERRCODE='55000'; END IF;
  UPDATE campus.attempts SET state='expired',ended_at=t WHERE (workspace_id,project_id,id)=(p_w,p_p,p_attempt);
  UPDATE campus.missions SET state='blocked',version=version+1,fence=fence+1 WHERE (workspace_id,project_id,id)=(p_w,p_p,p_m) RETURNING * INTO m;
  PERFORM campus.mission_event(p_w,p_p,p_m,p_system,'mission.lease_expired',jsonb_build_object('attemptId',p_attempt,'state','blocked','version',m.version),p_correlation);
  RETURN m;
END $$;

CREATE FUNCTION campus.operator_mission_command(p_w uuid,p_p uuid,p_m uuid,p_actor uuid,p_version integer,p_action text,p_reason text,p_correlation text)
RETURNS campus.missions LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE m campus.missions; changed integer; ev text;
BEGIN
  IF p_version IS NULL OR p_reason IS NULL OR length(p_reason) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'invalid operator command' USING ERRCODE='22023';
  END IF;
  m:=campus.lock_mission(p_w,p_p,p_m);
  PERFORM campus.require_human_role(p_w,p_p,p_actor,ARRAY['operator','admin']);
  IF m.version<>p_version THEN RAISE EXCEPTION 'stale mission version' USING ERRCODE='55000'; END IF;
  IF p_action='queue' AND m.state IN ('draft','blocked','failed','rework_requested') THEN
    IF EXISTS(SELECT 1 FROM campus.mission_dependencies d JOIN campus.missions dep
      ON (dep.workspace_id,dep.project_id,dep.id)=(d.workspace_id,d.project_id,d.depends_on_id)
      WHERE (d.workspace_id,d.project_id,d.mission_id)=(p_w,p_p,p_m) AND dep.state<>'accepted') THEN
      RAISE EXCEPTION 'unresolved prerequisites' USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT 1 FROM campus.attempts WHERE (workspace_id,project_id,mission_id)=(p_w,p_p,p_m) AND state='running') THEN
      RAISE EXCEPTION 'active attempt exists' USING ERRCODE='55000'; END IF;
    UPDATE campus.missions SET state='queued',version=version+1 WHERE (workspace_id,project_id,id)=(p_w,p_p,p_m) RETURNING * INTO m;
    ev:='mission.queued';
  ELSIF p_action='cancel' AND m.state NOT IN ('accepted','canceled') THEN
    IF m.state='running' THEN
      UPDATE campus.attempts SET state='canceled',ended_at=clock_timestamp()
        WHERE (workspace_id,project_id,mission_id,fence)=(p_w,p_p,p_m,m.fence) AND state='running';
      GET DIAGNOSTICS changed=ROW_COUNT;
      IF changed<>1 THEN RAISE EXCEPTION 'inconsistent running attempt' USING ERRCODE='55000'; END IF;
    END IF;
    UPDATE campus.missions SET state='canceled',version=version+1,fence=fence+1 WHERE (workspace_id,project_id,id)=(p_w,p_p,p_m) RETURNING * INTO m;
    ev:='mission.canceled';
  ELSE RAISE EXCEPTION 'invalid mission transition' USING ERRCODE='55000';
  END IF;
  PERFORM campus.mission_event(p_w,p_p,p_m,p_actor,ev,jsonb_build_object('version',m.version,'reason',p_reason),p_correlation);
  RETURN m;
END $$;

CREATE FUNCTION campus.submit_mission_review(p_w uuid,p_p uuid,p_m uuid,p_attempt uuid,p_reviewer uuid,
  p_session uuid,p_verdict text,p_summary text,p_artifacts uuid[],p_correlation text)
RETURNS campus.reviews LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE m campus.missions; submitting_agent uuid; actor uuid; r campus.reviews;
BEGIN
  m:=campus.lock_mission(p_w,p_p,p_m);
  IF m.state<>'review_required' THEN RAISE EXCEPTION 'not reviewable' USING ERRCODE='55000'; END IF;
  IF p_session IS NULL THEN
    PERFORM campus.require_human_role(p_w,p_p,p_reviewer,ARRAY['reviewer']);
    actor:=p_reviewer;
  ELSE
    actor:=campus.require_agent_session(p_w,p_p,p_session);
    IF actor IS DISTINCT FROM p_reviewer THEN RAISE EXCEPTION 'reviewer mismatch' USING ERRCODE='55000'; END IF;
  END IF;
  SELECT s.agent_id INTO submitting_agent FROM campus.attempts a JOIN campus.agent_sessions s
    ON (s.workspace_id,s.project_id,s.id)=(a.workspace_id,a.project_id,a.session_id)
    WHERE (a.workspace_id,a.project_id,a.mission_id,a.id,a.fence)=(p_w,p_p,p_m,p_attempt,m.fence) AND a.state='submitted';
  IF NOT FOUND OR submitting_agent=actor THEN RAISE EXCEPTION 'independent current review required' USING ERRCODE='55000'; END IF;
  IF p_artifacts IS NULL OR cardinality(p_artifacts)>64 OR array_position(p_artifacts,NULL) IS NOT NULL OR EXISTS(
    SELECT 1 FROM unnest(p_artifacts) AS x(id) WHERE NOT EXISTS(
      SELECT 1 FROM campus.artifacts a WHERE (a.workspace_id,a.project_id,a.mission_id,a.attempt_id,a.id)=(p_w,p_p,p_m,p_attempt,x.id)
    )) THEN RAISE EXCEPTION 'foreign review evidence' USING ERRCODE='55000'; END IF;
  INSERT INTO campus.reviews(workspace_id,project_id,mission_id,attempt_id,id,reviewer_id,verdict,summary,artifact_ids)
    VALUES(p_w,p_p,p_m,p_attempt,gen_random_uuid(),actor,p_verdict,p_summary,p_artifacts) RETURNING * INTO r;
  UPDATE campus.missions SET version=version+1 WHERE (workspace_id,project_id,id)=(p_w,p_p,p_m) RETURNING * INTO m;
  PERFORM campus.mission_event(p_w,p_p,p_m,actor,'mission.review_submitted',jsonb_build_object('reviewId',r.id,'attemptId',p_attempt,'version',m.version,'verdict',r.verdict),p_correlation);
  RETURN r;
END $$;

CREATE FUNCTION campus.decide_mission(p_w uuid,p_p uuid,p_m uuid,p_actor uuid,p_version integer,p_decision text,p_reason text,p_correlation text)
RETURNS campus.missions LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE m campus.missions; at_id uuid; ev text; next_state text;
BEGIN
  IF p_version IS NULL OR p_decision IS NULL OR p_decision NOT IN ('accept','request_rework') THEN
    RAISE EXCEPTION 'invalid decision' USING ERRCODE='22023'; END IF;
  m:=campus.lock_mission(p_w,p_p,p_m);
  PERFORM campus.require_human_role(p_w,p_p,p_actor,ARRAY['operator','admin']);
  IF m.state<>'review_required' OR m.version<>p_version THEN RAISE EXCEPTION 'stale or invalid decision' USING ERRCODE='55000'; END IF;
  SELECT id INTO at_id FROM campus.attempts WHERE (workspace_id,project_id,mission_id,fence)=(p_w,p_p,p_m,m.fence) AND state='submitted';
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM campus.reviews WHERE (workspace_id,project_id,mission_id,attempt_id)=(p_w,p_p,p_m,at_id)) THEN
    RAISE EXCEPTION 'independent current review required' USING ERRCODE='55000'; END IF;
  next_state:=CASE p_decision WHEN 'accept' THEN 'accepted' ELSE 'rework_requested' END;
  ev:=CASE p_decision WHEN 'accept' THEN 'mission.accepted' ELSE 'mission.rework_requested' END;
  INSERT INTO campus.decisions(workspace_id,project_id,mission_id,attempt_id,actor_id,expected_version,decision,reason)
    VALUES(p_w,p_p,p_m,at_id,p_actor,p_version,p_decision,p_reason);
  UPDATE campus.missions SET state=next_state,version=version+1
    WHERE (workspace_id,project_id,id)=(p_w,p_p,p_m) RETURNING * INTO m;
  PERFORM campus.mission_event(p_w,p_p,p_m,p_actor,ev,jsonb_build_object('attemptId',at_id,'version',m.version,'reason',p_reason),p_correlation);
  RETURN m;
END $$;

-- An authenticated running holder can report a failed/blocked execution;
-- only the operator may reconcile and queue a replacement.
CREATE FUNCTION campus.report_mission_failure(p_w uuid,p_p uuid,p_m uuid,p_session uuid,p_attempt uuid,p_fence bigint,
  p_state text,p_reason text,p_correlation text) RETURNS campus.missions
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE m campus.missions; at campus.attempts; actor uuid; t timestamptz;
BEGIN
  IF p_fence IS NULL OR p_state IS NULL OR p_state NOT IN ('failed','blocked')
    OR p_reason IS NULL OR length(p_reason) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'invalid failure report' USING ERRCODE='22023'; END IF;
  m:=campus.lock_mission(p_w,p_p,p_m);
  IF m.state<>'running' OR m.fence<>p_fence THEN RAISE EXCEPTION 'stale failure fence' USING ERRCODE='55000'; END IF;
  actor:=campus.require_agent_session(p_w,p_p,p_session);
  SELECT * INTO at FROM campus.attempts
    WHERE (workspace_id,project_id,mission_id,id,session_id,fence)=(p_w,p_p,p_m,p_attempt,p_session,p_fence) FOR UPDATE;
  t:=clock_timestamp();
  IF NOT FOUND OR at.state<>'running' OR at.lease_until<=t OR NOT EXISTS(
    SELECT 1 FROM campus.agent_sessions WHERE (workspace_id,project_id,id)=(p_w,p_p,p_session) AND expires_at>t) THEN
    RAISE EXCEPTION 'expired or foreign failure holder' USING ERRCODE='55000'; END IF;
  UPDATE campus.attempts SET state='failed',ended_at=t WHERE (workspace_id,project_id,id)=(p_w,p_p,p_attempt);
  UPDATE campus.missions SET state=p_state,version=version+1,fence=fence+1 WHERE (workspace_id,project_id,id)=(p_w,p_p,p_m) RETURNING * INTO m;
  PERFORM campus.mission_event(p_w,p_p,p_m,actor,'mission.'||p_state,jsonb_build_object('attemptId',p_attempt,'version',m.version,'reason',p_reason),p_correlation);
  RETURN m;
END $$;

CREATE TRIGGER immutable_results_truncate BEFORE TRUNCATE ON campus.results FOR EACH STATEMENT EXECUTE FUNCTION campus.prevent_event_mutation();
CREATE TRIGGER immutable_artifacts_truncate BEFORE TRUNCATE ON campus.artifacts FOR EACH STATEMENT EXECUTE FUNCTION campus.prevent_event_mutation();
CREATE TRIGGER immutable_reviews_truncate BEFORE TRUNCATE ON campus.reviews FOR EACH STATEMENT EXECUTE FUNCTION campus.prevent_event_mutation();
CREATE TRIGGER immutable_decisions_truncate BEFORE TRUNCATE ON campus.decisions FOR EACH STATEMENT EXECUTE FUNCTION campus.prevent_event_mutation();

REVOKE EXECUTE ON FUNCTION campus.lock_mission(uuid,uuid,uuid), campus.require_human_role(uuid,uuid,uuid,text[]),
  campus.require_agent_session(uuid,uuid,uuid), campus.mission_event(uuid,uuid,uuid,uuid,text,jsonb,text),
  campus.submit_mission_result(uuid,uuid,uuid,uuid,uuid,bigint,text,jsonb,text),
  campus.reap_attempt(uuid,uuid,uuid,uuid,bigint,uuid,text), campus.operator_mission_command(uuid,uuid,uuid,uuid,integer,text,text,text),
  campus.submit_mission_review(uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid[],text),
  campus.decide_mission(uuid,uuid,uuid,uuid,integer,text,text,text),
  campus.report_mission_failure(uuid,uuid,uuid,uuid,uuid,bigint,text,text,text) FROM PUBLIC;
-- migrate:down
DO $$ BEGIN RAISE EXCEPTION 'Lifecycle storage is forward-only; use reviewed corrective migration or restore'; END $$;
