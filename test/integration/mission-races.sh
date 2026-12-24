#!/usr/bin/env bash
# Only invoked by the dedicated PostgreSQL CI service after synthetic fixtures.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
w=00000000-0000-0000-0000-000000000001
p=00000000-0000-0000-0000-000000000101
m=00000000-0000-0000-0000-000000000503
claim() {
  local s="$1" label="$2"
  psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -v w="$w" -v p="$p" -v m="$m" -v s="$s" >"$tmp/$label.log" 2>&1 <<'SQL'
BEGIN;
SELECT id FROM campus.claim_mission(:'w',:'p',:'m',:'s',1,60,'race-test');
SELECT pg_sleep(0.5);
COMMIT;
SQL
}
(claim 00000000-0000-0000-0000-000000000411 a && echo 0 >"$tmp/a.status" || echo 1 >"$tmp/a.status") &
first=$!
(claim 00000000-0000-0000-0000-000000000412 b && echo 0 >"$tmp/b.status" || echo 1 >"$tmp/b.status") &
second=$!
wait "$first"; wait "$second"
cat "$tmp/a.log" "$tmp/b.log"
test "$(cat "$tmp/a.status" "$tmp/b.status" | sort | tr -d '\n')" = 01
grep -q '55000: mission not claimable' "$tmp/"*.log
test "$(psql -XAtc "SELECT count(*) FROM campus.attempts WHERE mission_id='$m' AND state='running'")" = 1
test "$(psql -XAtc "SELECT count(*) FROM campus.events WHERE entity_id='$m' AND type='mission.claimed'")" = 1
test "$(psql -XAtc "SELECT version || ':' || fence FROM campus.missions WHERE id='$m'")" = 2:1

# Concurrent opposite dependency edges may not both commit.
x=00000000-0000-0000-0000-000000000505
y=00000000-0000-0000-0000-000000000506
psql -X -v ON_ERROR_STOP=1 -v w="$w" -v p="$p" -v x="$x" -v y="$y" <<'SQL'
INSERT INTO campus.missions(workspace_id,project_id,id,room_id,title,objective,risk,creator_id)
VALUES (:'w',:'p',:'x','00000000-0000-0000-0000-000000000201','X','test','low','00000000-0000-0000-0000-000000000011'),
       (:'w',:'p',:'y','00000000-0000-0000-0000-000000000201','Y','test','low','00000000-0000-0000-0000-000000000011');
SQL
edge() {
  local source="$1" target="$2" label="$3"
  psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -v w="$w" -v p="$p" -v x="$source" -v y="$target" >"$tmp/$label.log" 2>&1 <<'SQL'
BEGIN;
INSERT INTO campus.mission_dependencies VALUES(:'w',:'p',:'x',:'y');
SELECT pg_sleep(0.5);
COMMIT;
SQL
}
(edge "$x" "$y" x && echo 0 >"$tmp/x.status" || echo 1 >"$tmp/x.status") &
first=$!
(edge "$y" "$x" y && echo 0 >"$tmp/y.status" || echo 1 >"$tmp/y.status") &
second=$!
wait "$first"; wait "$second"
cat "$tmp/x.log" "$tmp/y.log"
test "$(cat "$tmp/x.status" "$tmp/y.status" | sort | tr -d '\n')" = 01
grep -q '23514: cyclic mission dependencies' "$tmp/x.log" "$tmp/y.log"
test "$(psql -XAtc "SELECT count(*) FROM campus.mission_dependencies WHERE mission_id IN ('$x','$y')")" = 1
