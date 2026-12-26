DO $$
DECLARE
  wa uuid := '00000000-0000-0000-0000-000000000001';
  pa uuid := '00000000-0000-0000-0000-000000000101';
  ua uuid := '00000000-0000-0000-0000-000000000011';
  actual bigint;
BEGIN
  IF (SELECT array_agg(seq ORDER BY seq) FROM campus.events
      WHERE workspace_id=wa AND project_id=pa) IS DISTINCT FROM ARRAY[1,2,3,4]::bigint[]
    THEN RAISE EXCEPTION 'lost or reordered committed events'; END IF;
  IF (SELECT count(*) FROM campus.outbox) <> 5
    OR (SELECT count(*) FROM campus.idempotency_keys) <> 1
    OR (SELECT event_cursor FROM campus.projects WHERE id=pa) <> 4
    THEN RAISE EXCEPTION 'restored durable state incomplete'; END IF;
  INSERT INTO campus.events(workspace_id,project_id,id,type,entity_id,actor_id,payload,correlation_id)
    VALUES (wa,pa,'00000000-0000-0000-0000-000000000306','room.created',pa,ua,'{}','after-restore')
    RETURNING seq INTO actual;
  IF actual <> 5 THEN RAISE EXCEPTION 'restored sequence failed to advance'; END IF;
  IF (SELECT count(*) FROM campus.outbox) <> 6 THEN RAISE EXCEPTION 'restored trigger failed'; END IF;
END $$;
