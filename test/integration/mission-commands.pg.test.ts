import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createPostgresMissionCommands } from "../../src/adapters/postgres/mission-commands.js";
import { CommandError, type CommandIdentity, type MissionCommand, type MissionCommandInput } from "../../src/application/ports/mission-commands.js";
import type { components } from "../../contracts/generated/api.js";
type S=components["schemas"];

const w="00000000-0000-0000-0000-000000000001";
const p="00000000-0000-0000-0000-000000000101";
const m="00000000-0000-0000-0000-000000000510";
const u="00000000-0000-0000-0000-000000000011";
const a="00000000-0000-0000-0000-000000000401";
const b="00000000-0000-0000-0000-000000000402";
const sa="00000000-0000-0000-0000-000000000411";
const sb="00000000-0000-0000-0000-000000000412";
const sc="00000000-0000-0000-0000-000000000413";
function expectCode(code:string) {return (err:unknown)=>err instanceof CommandError&&err.code===code;}
function human():CommandIdentity {return {kind:"human",subject:"synthetic-a",organizationId:"org-a",roles:["operator"],expiresAtMs:Date.now()+300_000};}
function agent(subject:string,sessionId:string):CommandIdentity {return {kind:"agent",subject,organizationId:"org-a",sessionId,
  permissions:["mission:claim","mission:heartbeat","mission:result","review:submit"],expiresAtMs:Date.now()+300_000};}
const ia=()=>agent("synthetic-agent-a",sa);
const ib=()=>agent("synthetic-agent-b",sb);
function input(identity:CommandIdentity,command:MissionCommand,key:string):MissionCommandInput {
  return {identity,workspaceId:w,projectId:p,missionId:m,command,idempotencyKey:key,correlationId:"adapter-test-"+key};
}

// Explicit opt-in, isolated CI fixture database only. No arbitrary DATABASE_URL use.
test("real PostgreSQL command adapter: authorization, concurrent idempotency, rollback, restart, lifecycle",async()=>{
  assert.equal(process.env.CAMPUS_PG_INTEGRATION,"synthetic-fixture-only");
  const connectionString=process.env.DATABASE_URL;
  assert.ok(connectionString,"missing synthetic database");
  const parsed=new URL(connectionString);
  assert.equal(parsed.hostname,"127.0.0.1");
  assert.equal(parsed.pathname,"/campus_test");
  let pool=new pg.Pool({connectionString,max:4,connectionTimeoutMillis:5000});
  try {
    await pool.query(`INSERT INTO campus.missions(workspace_id,project_id,id,room_id,title,objective,risk,creator_id)
       VALUES($1,$2,$3,'00000000-0000-0000-0000-000000000201','Adapter race','test','low',$4)`,[w,p,m,u]);
    let adapter=createPostgresMissionCommands(pool,{leaseSeconds:120});
    const queue=input(human(),{kind:"queue",body:{expectedVersion:1,reason:"fixture"}},"queue");
    const wrongRole={...queue,identity:{...human(),roles:["viewer"]} as CommandIdentity};
    await assert.rejects(adapter.execute(wrongRole),expectCode("FORBIDDEN"));
    await assert.rejects(adapter.execute({...queue,identity:{...human(),organizationId:"org-b"}}),expectCode("FORBIDDEN"));
    const [q1,q2]=await Promise.all([adapter.execute(queue),adapter.execute({...queue,correlationId:"different-correlation"})]);
    assert.deepEqual(q1.value,q2.value);
    assert.equal(Number(q1.replayed)+Number(q2.replayed),1);
    assert.equal((q1.value as S["Mission"]).version,2);
    await assert.rejects(adapter.execute({...queue,command:{kind:"queue",body:{expectedVersion:1,reason:"different"}}}),expectCode("IDEMPOTENCY_CONFLICT"));
    // Authorization is required before even reading a replay.
    await pool.query("UPDATE campus.project_memberships SET active=false WHERE (workspace_id,project_id,principal_id,role)=($1,$2,$3,'operator')",[w,p,u]);
    try {await assert.rejects(adapter.execute(queue),expectCode("FORBIDDEN"));}
    finally {await pool.query("UPDATE campus.project_memberships SET active=true WHERE (workspace_id,project_id,principal_id,role)=($1,$2,$3,'operator')",[w,p,u]);}
    await assert.rejects(adapter.execute({...queue,identity:{...human(),expiresAtMs:0}}),expectCode("UNAUTHENTICATED"));
    const claim=input(ia(),{kind:"claim",body:{expectedVersion:2}},"claim");
    await assert.rejects(adapter.execute({...claim,identity:agent("synthetic-agent-b",sa)}),expectCode("FORBIDDEN"));
    await assert.rejects(adapter.execute({...claim,identity:agent("synthetic-agent-a",sc)}),expectCode("FORBIDDEN"));
    await assert.rejects(adapter.execute({...claim,identity:{...ia(),permissions:[]} as CommandIdentity}),expectCode("FORBIDDEN"));
    await assert.rejects(adapter.execute({...claim,identity:human()}),expectCode("FORBIDDEN"));
    const [c1,c2]=await Promise.all([adapter.execute(claim),adapter.execute(claim)]);
    assert.deepEqual(c1.value,c2.value);
    assert.equal(Number(c1.replayed)+Number(c2.replayed),1);
    const at=c1.value as S["Attempt"];
    assert.equal(at.fence,"1");
    assert.equal(at.sessionId,sa);
    const heartbeat=input(ia(),{kind:"heartbeat",body:{attemptId:at.id,fence:at.fence}},"heartbeat");
    const h1=await adapter.execute(heartbeat);
    const h2=await adapter.execute({...heartbeat,command:{kind:"heartbeat",body:{fence:at.fence,attemptId:at.id}}});
    assert.equal(h2.replayed,true);
    assert.deepEqual(h1.value,h2.value);
    // SQL failure must roll back the reserved key and all result state.
    const bad=input(ia(),{kind:"result",body:{attemptId:at.id,fence:"999",summary:"test",artifactRefs:[]}},"result");
    await assert.rejects(adapter.execute(bad),expectCode("CONFLICT"));
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM campus.idempotency_keys WHERE (workspace_id,project_id,principal_id,scope,key)=($1,$2,$3,'mission:result','result')",[w,p,a])).rows[0].n,0);
    const good=input(ia(),{kind:"result",body:{attemptId:at.id,fence:at.fence,summary:"synthetic result",artifactRefs:[]}},"result");
    const result=await adapter.execute(good);
    assert.equal((result.value as S["Mission"]).state,"review_required");
    const review=input(ib(),{kind:"review",body:{attemptId:at.id,verdict:"recommend_accept",summary:"independent synthetic review",artifactIds:[]}},"review");
    await assert.rejects(adapter.execute({...review,identity:ia()}),expectCode("CONFLICT"));
    const reviewed=await adapter.execute(review);
    assert.equal((reviewed.value as S["Review"]).reviewerId,b);
    const version=(await pool.query("SELECT version FROM campus.missions WHERE id=$1",[m])).rows[0].version as number;
    const decide=input(human(),{kind:"decision",body:{expectedVersion:version,decision:"accept",reason:"fixture review"}},"decision");
    await assert.rejects(adapter.execute({...decide,identity:ib()}),expectCode("FORBIDDEN"));
    const accepted=await adapter.execute(decide);
    assert.equal((accepted.value as S["Mission"]).state,"accepted");
    // New connection pool proves replay comes from committed database facts,
    // not in-process memory. Original response is not the new state.
    await pool.end();
    pool=new pg.Pool({connectionString,max:2,connectionTimeoutMillis:5000});
    adapter=createPostgresMissionCommands(pool);
    const replay=await adapter.execute(good);
    assert.equal(replay.replayed,true);
    assert.deepEqual(replay.value,result.value);
    await pool.query("UPDATE campus.agent_sessions SET state='closed' WHERE id=$1",[sa]);
    try {await assert.rejects(adapter.execute(good),expectCode("FORBIDDEN"));}
    finally {await pool.query("UPDATE campus.agent_sessions SET state='active' WHERE id=$1",[sa]);}
    await pool.query("UPDATE campus.idempotency_keys SET expires_at=clock_timestamp()-interval '1 second' WHERE (workspace_id,project_id,principal_id,scope,key)=($1,$2,$3,'mission:queue','queue')",[w,p,u]);
    await assert.rejects(adapter.execute(queue),expectCode("IDEMPOTENCY_EXPIRED"));
    const eventCounts=await pool.query("SELECT type,count(*)::int AS n FROM campus.events WHERE entity_id=$1 GROUP BY type ORDER BY type",[m]);
    assert.deepEqual(Object.fromEntries(eventCounts.rows.map(row=>[row.type,row.n])),{
      "mission.accepted":1,"mission.claimed":1,"mission.heartbeat":1,"mission.queued":1,"mission.result_submitted":1,"mission.review_submitted":1
    });
  } finally {await pool.end();}
});
