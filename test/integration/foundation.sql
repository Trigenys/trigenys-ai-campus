-- Synthetic fixture only. Run on a dedicated disposable test database.
INSERT INTO campus.workspaces(id,organization_id,name) VALUES
('00000000-0000-0000-0000-000000000001','org-a','A'),
('00000000-0000-0000-0000-000000000002','org-b','B');
INSERT INTO campus.principals(workspace_id,id,kind,external_subject) VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','human','synthetic-a'),
('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000022','human','synthetic-b');
INSERT INTO campus.projects(workspace_id,id,name) VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000101','Project A'),
('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000102','Project B');
DO $$
DECLARE
  wa uuid := '00000000-0000-0000-0000-000000000001';
  wb uuid := '00000000-0000-0000-0000-000000000002';
  pa uuid := '00000000-0000-0000-0000-000000000101';
  pb uuid := '00000000-0000-0000-0000-000000000102';
  ua uuid := '00000000-0000-0000-0000-000000000011';
  ub uuid := '00000000-0000-0000-0000-000000000022';
  room uuid := '00000000-0000-0000-0000-000000000201';
  e1 uuid := '00000000-0000-0000-0000-000000000301';
  e2 uuid := '00000000-0000-0000-0000-000000000302';
  e3 uuid := '00000000-0000-0000-0000-000000000303';
  hash bytea := decode(repeat('ab',32),'hex');
  actual bigint;
BEGIN
  INSERT INTO campus.workspace_memberships VALUES (wa,ua,'operator',true);
  INSERT INTO campus.project_memberships VALUES (wa,pa,ua,'operator',true);
  BEGIN
    INSERT INTO campus.project_memberships VALUES (wa,pa,ua,'admin',true);
    RAISE EXCEPTION 'missing workspace role accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO campus.rooms VALUES (wa,pb,room,'Invalid','general');
    RAISE EXCEPTION 'cross-workspace room accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  INSERT INTO campus.rooms VALUES (wa,pa,room,'Valid','general');

  INSERT INTO campus.events(workspace_id,project_id,seq,id,type,entity_id,actor_id,payload,correlation_id)
    VALUES (wa,pa,999,e1,'room.created',room,ua,'{}','test') RETURNING seq INTO actual;
  IF actual <> 1 THEN RAISE EXCEPTION 'sequence not allocated by DB'; END IF;
  BEGIN
    INSERT INTO campus.events(workspace_id,project_id,id,type,entity_id,actor_id,payload,correlation_id)
      VALUES (wa,pa,e2,'room.created',room,ub,'{}','test');
    RAISE EXCEPTION 'cross-workspace actor accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO campus.events(workspace_id,project_id,id,type,entity_id,actor_id,payload,correlation_id)
      VALUES (wa,pa,e2,'room.created',room,ua,'{}','test');
    RAISE EXCEPTION 'simulated rollback' USING ERRCODE='P0002';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  IF (SELECT event_cursor FROM campus.projects WHERE id=pa) <> 1
    OR (SELECT count(*) FROM campus.events) <> 1
    OR (SELECT count(*) FROM campus.outbox) <> 1 THEN
    RAISE EXCEPTION 'rollback did not undo all durable state';
  END IF;
  INSERT INTO campus.events(workspace_id,project_id,id,type,entity_id,actor_id,payload,correlation_id)
    VALUES (wa,pa,e2,'room.created',room,ua,'{}','test') RETURNING seq INTO actual;
  IF actual <> 2 THEN RAISE EXCEPTION 'replay sequence not contiguous'; END IF;
  INSERT INTO campus.events(workspace_id,project_id,id,type,entity_id,actor_id,payload,correlation_id)
    VALUES (wb,pb,e3,'room.created',pb,ub,'{}','test') RETURNING seq INTO actual;
  IF actual <> 1 THEN RAISE EXCEPTION 'cursor is not project scoped'; END IF;
  IF (SELECT count(*) FROM campus.outbox) <> 3 THEN RAISE EXCEPTION 'missing outbox'; END IF;
  IF (SELECT count(*) FROM campus.events WHERE workspace_id=wa AND project_id=pa AND seq>1) <> 1
    THEN RAISE EXCEPTION 'scoped replay failed'; END IF;
  BEGIN
    UPDATE campus.events SET payload='{"modified":true}' WHERE id=e1;
    RAISE EXCEPTION 'journal modified';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    DELETE FROM campus.events WHERE id=e1;
    RAISE EXCEPTION 'journal deleted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    TRUNCATE campus.events CASCADE;
    RAISE EXCEPTION 'journal truncated';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  INSERT INTO campus.idempotency_keys VALUES (wa,pa,ua,'room:create','test-key',hash,'{"id":"synthetic"}',now()+interval '1 day');
  BEGIN
    INSERT INTO campus.idempotency_keys VALUES (wa,pa,ua,'room:create','test-key',hash,NULL,now()+interval '1 day');
    RAISE EXCEPTION 'duplicate command key accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
