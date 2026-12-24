#!/usr/bin/env bash
# Isolated PostgreSQL CI only: race a valid result and an operator cancellation.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
w=00000000-0000-0000-0000-000000000001
p=00000000-0000-0000-0000-000000000101
m=00000000-0000-0000-0000-000000000508
s=00000000-0000-0000-0000-000000000411
u=00000000-0000-0000-0000-000000000011
psql -X -v ON_ERROR_STOP=1 -v w="$w" -v p="$p" -v m="$m" -v u="$u" <<'SQL'
INSERT INTO campus.missions(workspace_id,project_id,id,room_id,title,objective,risk,creator_id)
VALUES(:'w',:'p',:'m','00000000-0000-0000-0000-000000000201','Result/cancel race','test','low',:'u');
SELECT (campus.operator_mission_command(:'w',:'p',:'m',:'u',1,'queue','fixture','race-queue')).id;
SQL
at=$(psql -XAt -v ON_ERROR_STOP=1 -c "SELECT (campus.claim_mission('$w','$p','$m','$s',2,120,'race-claim')).id")
result() {
  psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -v w="$w" -v p="$p" -v m="$m" -v s="$s" -v at="$at" >"$tmp/result.log" 2>&1 <<'SQL'
BEGIN;
SELECT (campus.submit_mission_result(:'w',:'p',:'m',:'s',:'at',1,'race result','[]','race-result')).state;
SELECT pg_sleep(0.5);
COMMIT;
SQL
}
cancel() {
  psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -v w="$w" -v p="$p" -v m="$m" -v u="$u" >"$tmp/cancel.log" 2>&1 <<'SQL'
BEGIN;
SELECT (campus.operator_mission_command(:'w',:'p',:'m',:'u',3,'cancel','race cancellation','race-cancel')).state;
SELECT pg_sleep(0.5);
COMMIT;
SQL
}
(result && echo 0 >"$tmp/result.status" || echo 1 >"$tmp/result.status") &
first=$!
(cancel && echo 0 >"$tmp/cancel.status" || echo 1 >"$tmp/cancel.status") &
second=$!
wait "$first"; wait "$second"
cat "$tmp/"*.log
test "$(cat "$tmp/"*.status | sort | tr -d '\n')" = 01
if test "$(cat "$tmp/result.status")" = 0; then
  grep -q '55000: stale mission version' "$tmp/cancel.log"
  test "$(psql -XAtc "SELECT state FROM campus.missions WHERE id='$m'")" = review_required
  test "$(psql -XAtc "SELECT count(*) FROM campus.results WHERE mission_id='$m'")" = 1
else
  grep -q '55000: stale result fence' "$tmp/result.log"
  test "$(psql -XAtc "SELECT state FROM campus.missions WHERE id='$m'")" = canceled
  test "$(psql -XAtc "SELECT count(*) FROM campus.results WHERE mission_id='$m'")" = 0
fi
test "$(psql -XAtc "SELECT count(*) FROM campus.events WHERE entity_id='$m' AND type IN ('mission.result_submitted','mission.canceled')")" = 1
