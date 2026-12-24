import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { createPostgresMissionCommands } from "../src/adapters/postgres/mission-commands.js";
import { CommandError, type MissionCommandInput } from "../src/application/ports/mission-commands.js";
const id="00000000-0000-0000-0000-000000000001";
function input():MissionCommandInput {
  return {workspaceId:id,projectId:id,missionId:id,idempotencyKey:"test-key",correlationId:"test",
    identity:{kind:"human",subject:"synthetic",organizationId:"synthetic",roles:["operator"],expiresAtMs:Date.now()+60000},
    command:{kind:"queue",body:{expectedVersion:1,reason:"test"}}};
}
const code=(expected:string)=>(e:unknown)=>e instanceof CommandError&&e.code===expected&&e.message===expected;
test("invalid scopes/keys/expired identity are rejected before pool access",async()=>{
  let calls=0; const pool={connect:async()=>{calls++;throw Error("should not connect");}} as unknown as Pool;
  const adapter=createPostgresMissionCommands(pool);
  await assert.rejects(adapter.execute({...input(),projectId:"not-uuid"}),code("INVALID_COMMAND"));
  await assert.rejects(adapter.execute({...input(),idempotencyKey:"with space"}),code("INVALID_COMMAND"));
  const i=input(); i.identity={...i.identity,expiresAtMs:0};
  await assert.rejects(adapter.execute(i),code("UNAUTHENTICATED"));
  assert.equal(calls,0);
  assert.throws(()=>createPostgresMissionCommands(pool,{leaseSeconds:301}),code("INVALID_COMMAND"));
});
test("connection errors are sanitized, not leaked",async()=>{
  const pool={connect:async()=>{throw Error("database detail must not leak");}} as unknown as Pool;
  await assert.rejects(createPostgresMissionCommands(pool).execute(input()),code("UNAVAILABLE"));
});
