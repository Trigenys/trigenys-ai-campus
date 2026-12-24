-- Run only after foundation.sql on an isolated database.
DO $$
DECLARE
  w uuid := '00000000-0000-0000-0000-000000000001';
  p uuid := '00000000-0000-0000-0000-000000000101';
  u uuid := '00000000-0000-0000-0000-000000000011';
  room uuid := '00000000-0000-0000-0000-000000000201';
  a uuid := '00000000-0000-0000-0000-000000000401';
  b uuid := '00000000-0000-0000-0000-000000000402';
  sa uuid := '00000000-0000-0000-0000-000000000411';
  sb uuid := '00000000-0000-0000-0000-000000000412';
  p2 uuid := '00000000-0000-0000-0000-000000000103';
  sc uuid := '00000000-0000-0000-0000-000000000413';
  m uuid := '00000000-0000-0000-0000-000000000501';
  d uuid := '00000000-0000-0000-0000-000000000502';
  r uuid := '00000000-0000-0000-0000-000000000503';
  h uuid := '00000000-0000-0000-0000-000000000504';
  at campus.attempts;
  renewed campus.attempts;
  cursor_before bigint;
BEGIN
  INSERT INTO campus.principals(workspace_id,id,kind,external_subject) VALUES
    (w,a,'agent','synthetic-agent-a'),(w,b,'agent','synthetic-agent-b');
  BEGIN
    INSERT INTO campus.agents(workspace_id,id,display_name,engine) VALUES(w,u,'invalid human','fixture');
    RAISE EXCEPTION 'human registered as agent';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  INSERT INTO campus.agents(workspace_id,id,display_name,engine,capabilities) VALUES
    (w,a,'A','fixture',ARRAY['code']),(w,b,'B','fixture',ARRAY['review']);
  INSERT INTO campus.agent_sessions(workspace_id,project_id,id,agent_id,connector_kind,external_session_key,last_seen_at,expires_at,state) VALUES
    (w,p,sa,a,'mcp','a',clock_timestamp(),clock_timestamp()+interval '15 min','active'),
    (w,p,sb,b,'mcp','b',clock_timestamp(),clock_timestamp()+interval '15 min','active');
  INSERT INTO campus.projects(workspace_id,id,name) VALUES(w,p2,'Other project in same workspace');
  INSERT INTO campus.agent_sessions(workspace_id,project_id,id,agent_id,connector_kind,external_session_key,last_seen_at,expires_at,state)
    VALUES(w,p2,sc,a,'mcp','c',clock_timestamp(),clock_timestamp()+interval '15 min','active');
  INSERT INTO campus.missions(workspace_id,project_id,id,room_id,title,objective,risk,state,required_capabilities,creator_id) VALUES
    (w,p,m,room,'candidate','code','low','draft',ARRAY['code'],u),
    (w,p,d,room,'prerequisite','code','low','draft','{}',u),
    (w,p,r,room,'race','either agent','low','queued','{}',u),
    (w,p,h,room,'high','approval needed','high','queued','{}',u);
  BEGIN
    PERFORM campus.claim_mission(w,p,r,sc,1,30,'cross-project');
    RAISE EXCEPTION 'foreign project session accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  INSERT INTO campus.mission_dependencies VALUES(w,p,m,d);
  BEGIN
    INSERT INTO campus.mission_dependencies VALUES(w,p,d,m);
    RAISE EXCEPTION 'cycle accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE campus.missions SET state='queued' WHERE id=m;
  BEGIN
    DELETE FROM campus.mission_dependencies WHERE mission_id=m;
    RAISE EXCEPTION 'dependency changed after queue';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM campus.claim_mission(w,p,m,sa,1,30,'unresolved');
    RAISE EXCEPTION 'unresolved prerequisites accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  UPDATE campus.missions SET state='accepted' WHERE id=d;
  BEGIN
    PERFORM campus.claim_mission(w,p,m,sb,1,30,'capability');
    RAISE EXCEPTION 'ineligible agent accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM campus.claim_mission(w,p,h,sa,1,30,'high');
    RAISE EXCEPTION 'high risk accepted before approval implementation';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  SELECT event_cursor INTO cursor_before FROM campus.projects WHERE id=p;
  BEGIN
    PERFORM campus.claim_mission(w,p,m,sa,1,30,'');
    RAISE EXCEPTION 'invalid event correlation accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF (SELECT state FROM campus.missions WHERE id=m)<>'queued'
      OR EXISTS(SELECT 1 FROM campus.attempts WHERE mission_id=m)
      OR (SELECT event_cursor FROM campus.projects WHERE id=p)<>cursor_before THEN
    RAISE EXCEPTION 'failed event did not roll back claim';
  END IF;
  at:=campus.claim_mission(w,p,m,sa,1,30,'claim-test');
  IF at.fence<>1 OR at.session_id<>sa OR (SELECT version FROM campus.missions WHERE id=m)<>2 THEN
    RAISE EXCEPTION 'claim state inconsistent';
  END IF;
  BEGIN
    PERFORM campus.claim_mission(w,p,m,sa,1,30,'duplicate');
    RAISE EXCEPTION 'second claim accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    INSERT INTO campus.attempts(workspace_id,project_id,id,mission_id,session_id,fence,state,lease_until,started_at)
      VALUES(w,p,gen_random_uuid(),m,sb,2,'running',clock_timestamp()+interval '30 sec',clock_timestamp());
    RAISE EXCEPTION 'second running attempt accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM campus.heartbeat_attempt(w,p,m,sb,at.id,at.fence,60,'wrong-session');
    RAISE EXCEPTION 'foreign session accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM campus.heartbeat_attempt(w,p,m,sa,at.id,at.fence+1,60,'wrong-fence');
    RAISE EXCEPTION 'wrong fence accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  renewed:=campus.heartbeat_attempt(w,p,m,sa,at.id,at.fence,60,'heartbeat-test');
  IF renewed.lease_until <= at.lease_until THEN RAISE EXCEPTION 'lease did not extend'; END IF;
  -- Force expiry in the synthetic fixture only, no real runtime role has been granted.
  UPDATE campus.attempts SET lease_until=started_at+interval '1 microsecond' WHERE id=at.id;
  PERFORM pg_sleep(0.01);
  BEGIN
    PERFORM campus.heartbeat_attempt(w,p,m,sa,at.id,at.fence,60,'expired');
    RAISE EXCEPTION 'expired holder renewed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  IF (SELECT count(*) FROM campus.events WHERE entity_id=m AND type IN ('mission.claimed','mission.heartbeat'))<>2
    OR (SELECT count(*) FROM campus.outbox o JOIN campus.events e USING(workspace_id,project_id,seq)
      WHERE e.entity_id=m AND e.type IN ('mission.claimed','mission.heartbeat'))<>2 THEN
    RAISE EXCEPTION 'missing or spurious claim/heartbeat journal facts';
  END IF;
END $$;
