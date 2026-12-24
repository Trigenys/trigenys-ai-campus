-- Run only on dedicated synthetic DB after mission-storage fixture.
DO $$
DECLARE
  w uuid := '00000000-0000-0000-0000-000000000001';
  p uuid := '00000000-0000-0000-0000-000000000101';
  u uuid := '00000000-0000-0000-0000-000000000011';
  a uuid := '00000000-0000-0000-0000-000000000401';
  b uuid := '00000000-0000-0000-0000-000000000402';
  sa uuid := '00000000-0000-0000-0000-000000000411';
  sb uuid := '00000000-0000-0000-0000-000000000412';
  sys uuid := '00000000-0000-0000-0000-000000000019';
  m uuid := '00000000-0000-0000-0000-000000000501';
  room uuid := '00000000-0000-0000-0000-000000000201';
  artifact uuid := '00000000-0000-0000-0000-000000000601';
  old_at campus.attempts;
  at campus.attempts;
  second_at campus.attempts;
  st campus.missions;
  rev campus.reviews;
  other uuid := '00000000-0000-0000-0000-000000000507';
  failure uuid := '00000000-0000-0000-0000-000000000509';
  refs jsonb;
BEGIN
  INSERT INTO campus.principals(workspace_id,id,kind,external_subject) VALUES(w,sys,'system','synthetic-reaper');
  SELECT * INTO old_at FROM campus.attempts WHERE mission_id=m AND state='running';
  IF old_at.id IS NULL THEN RAISE EXCEPTION 'missing expired fixture'; END IF;
  BEGIN
    PERFORM campus.submit_mission_result(w,p,m,sa,old_at.id,old_at.fence,'stale','[]','expired-result');
    RAISE EXCEPTION 'expired result accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM campus.reap_attempt(w,p,m,old_at.id,old_at.fence,u,'human-reaper');
    RAISE EXCEPTION 'non-system reaper accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  st:=campus.reap_attempt(w,p,m,old_at.id,old_at.fence,sys,'reap');
  IF st.state<>'blocked' OR st.fence<=old_at.fence OR
    (SELECT state FROM campus.attempts WHERE id=old_at.id)<>'expired' THEN RAISE EXCEPTION 'reap inconsistent'; END IF;
  BEGIN
    PERFORM campus.claim_mission(w,p,m,sa,st.version,120,'auto-retry');
    RAISE EXCEPTION 'blocked mission retried automatically';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  st:=campus.operator_mission_command(w,p,m,u,st.version,'queue','reconciled synthetic operation','retry');
  at:=campus.claim_mission(w,p,m,sa,st.version,120,'new-claim');
  IF at.id=old_at.id OR at.fence<=old_at.fence THEN RAISE EXCEPTION 'fence reused'; END IF;
  BEGIN
    PERFORM campus.reap_attempt(w,p,m,at.id,at.fence,sys,'early-reap');
    RAISE EXCEPTION 'live lease reaped';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM campus.submit_mission_result(w,p,m,sa,old_at.id,old_at.fence,'stale','[]','stale-result');
    RAISE EXCEPTION 'stale result accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM campus.submit_mission_result(w,p,m,sb,at.id,at.fence,'wrong holder','[]','foreign-result');
    RAISE EXCEPTION 'foreign result accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM campus.submit_mission_result(w,p,m,sa,at.id,at.fence,'bad','[{"kind":"file"}]','invalid-artifact');
    RAISE EXCEPTION 'invalid ref accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF EXISTS(SELECT 1 FROM campus.results WHERE attempt_id=at.id) THEN RAISE EXCEPTION 'partial result persisted'; END IF;
  refs:=jsonb_build_array(jsonb_build_object('id',artifact,'kind','test_report','locator','fixture:report'));
  st:=campus.submit_mission_result(w,p,m,sa,at.id,at.fence,'synthetic result',refs,'result');
  IF st.state<>'review_required' OR (SELECT state FROM campus.attempts WHERE id=at.id)<>'submitted' THEN
    RAISE EXCEPTION 'result transition invalid'; END IF;
  BEGIN
    PERFORM campus.decide_mission(w,p,m,u,st.version,'accept','no review','early-decision');
    RAISE EXCEPTION 'accepted without review';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM campus.submit_mission_review(w,p,m,at.id,a,sa,'recommend_accept','self review',ARRAY[artifact],'self-review');
    RAISE EXCEPTION 'self-review accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    PERFORM campus.submit_mission_review(w,p,m,at.id,b,sb,'recommend_accept','foreign evidence',ARRAY[gen_random_uuid()],'foreign-evidence');
    RAISE EXCEPTION 'foreign evidence accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  rev:=campus.submit_mission_review(w,p,m,at.id,b,sb,'request_changes','synthetic rework',ARRAY[artifact],'review');
  BEGIN
    PERFORM campus.decide_mission(w,p,m,u,st.version,'accept','stale version','stale-decision');
    RAISE EXCEPTION 'stale decision accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  SELECT * INTO st FROM campus.missions WHERE id=m;
  BEGIN
    PERFORM campus.decide_mission(w,p,m,b,st.version,'accept','agent cannot decide','agent-decision');
    RAISE EXCEPTION 'agent decided';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  st:=campus.decide_mission(w,p,m,u,st.version,'request_rework','independent review changes','rework');
  IF st.state<>'rework_requested' THEN RAISE EXCEPTION 'rework transition failed'; END IF;
  st:=campus.operator_mission_command(w,p,m,u,st.version,'queue','rework queued','requeue');
  second_at:=campus.claim_mission(w,p,m,sa,st.version,120,'second-claim');
  st:=campus.submit_mission_result(w,p,m,sa,second_at.id,second_at.fence,'revised result','[]','second-result');
  BEGIN
    PERFORM campus.submit_mission_review(w,p,m,at.id,b,sb,'recommend_accept','old result','{}','old-review');
    RAISE EXCEPTION 'past attempt review accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  rev:=campus.submit_mission_review(w,p,m,second_at.id,b,sb,'recommend_accept','revised result reviewed','{}','second-review');
  SELECT * INTO st FROM campus.missions WHERE id=m;
  st:=campus.decide_mission(w,p,m,u,st.version,'accept','reviewed','accept');
  IF st.state<>'accepted' OR (SELECT count(*) FROM campus.results WHERE mission_id=m)<>2
    OR (SELECT count(*) FROM campus.decisions WHERE mission_id=m)<>2 THEN
    RAISE EXCEPTION 'acceptance lost history'; END IF;
  BEGIN
    PERFORM campus.operator_mission_command(w,p,m,u,st.version,'cancel','terminal','terminal-cancel');
    RAISE EXCEPTION 'terminal mission canceled';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  INSERT INTO campus.missions(workspace_id,project_id,id,room_id,title,objective,risk,creator_id)
    VALUES(w,p,other,room,'Cancel case','test','low',u);
  st:=campus.operator_mission_command(w,p,other,u,1,'queue','test','queue-cancel');
  at:=campus.claim_mission(w,p,other,sa,st.version,120,'claim-cancel');
  SELECT * INTO st FROM campus.missions WHERE id=other;
  st:=campus.operator_mission_command(w,p,other,u,st.version,'cancel','human cancelled','cancel');
  IF st.state<>'canceled' OR st.fence<=at.fence OR (SELECT state FROM campus.attempts WHERE id=at.id)<>'canceled' THEN
    RAISE EXCEPTION 'cancel failed to invalidate fence'; END IF;
  BEGIN
    PERFORM campus.submit_mission_result(w,p,other,sa,at.id,at.fence,'late','[]','late');
    RAISE EXCEPTION 'late canceled result accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  INSERT INTO campus.missions(workspace_id,project_id,id,room_id,title,objective,risk,creator_id)
    VALUES(w,p,failure,room,'Failure case','test','low',u);
  st:=campus.operator_mission_command(w,p,failure,u,1,'queue','test','queue-fail');
  at:=campus.claim_mission(w,p,failure,sa,st.version,120,'claim-fail');
  st:=campus.report_mission_failure(w,p,failure,sa,at.id,at.fence,'failed','test error','fail');
  IF st.state<>'failed' OR (SELECT state FROM campus.attempts WHERE id=at.id)<>'failed' THEN
    RAISE EXCEPTION 'failed state not persisted'; END IF;
  BEGIN
    PERFORM campus.submit_mission_result(w,p,failure,sa,at.id,at.fence,'late','[]','late-fail');
    RAISE EXCEPTION 'late failed result accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    UPDATE campus.decisions SET reason='tampered' WHERE mission_id=m;
    RAISE EXCEPTION 'decision mutated';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  IF EXISTS(SELECT 1 FROM campus.events e WHERE e.project_id=p AND NOT EXISTS(
    SELECT 1 FROM campus.outbox o WHERE (o.workspace_id,o.project_id,o.seq)=(e.workspace_id,e.project_id,e.seq))) THEN
    RAISE EXCEPTION 'journal/outbox mismatch'; END IF;
END $$;
