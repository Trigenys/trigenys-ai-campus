import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import pg from "pg";
import {createLocalJWKSet,exportJWK,generateKeyPair,SignJWT} from "jose";
import {createHumanTokenVerifier,type CampusOidcConfig} from "../../src/adapters/identity/trigenys-auth.js";
import {createHumanMissionServer} from "../../src/transport/http/human-mission-server.js";
import {createPostgresMissionCommands} from "../../src/adapters/postgres/mission-commands.js";
import type {components} from "../../contracts/generated/api.js";
const w="00000000-0000-0000-0000-000000000001",p="00000000-0000-0000-0000-000000000101",u="00000000-0000-0000-0000-000000000011";
const m="00000000-0000-0000-0000-000000000511",m2="00000000-0000-0000-0000-000000000512",reviewer="00000000-0000-0000-0000-000000000013";
const session="00000000-0000-0000-0000-000000000411";

test("signed human access token -> scoped SQL grants -> HTTP queue/review/decision/cancel with transactional replay",async()=>{
  assert.equal(process.env.CAMPUS_PG_INTEGRATION,"synthetic-fixture-only");
  const connectionString=process.env.DATABASE_URL;assert.ok(connectionString);
  const db=new URL(connectionString);assert.equal(db.hostname,"127.0.0.1");assert.equal(db.pathname,"/campus_test");
  const pool=new pg.Pool({connectionString,max:4,connectionTimeoutMillis:5000});
  const issuer="https://identity.example.test",audience="https://campus.example.test/api";
  const config:CampusOidcConfig={issuer,audience,application:"campus-fixture",humanClientIds:["human-client"],algorithm:"EdDSA"};
  const pair=await generateKeyPair("EdDSA");
  const verify=createHumanTokenVerifier(config,createLocalJWKSet({keys:[{...await exportJWK(pair.publicKey),kid:"fixture",alg:"EdDSA"}]}));
  async function token(sub:string,roles:string[],extra:Record<string,unknown>={}) {
    const n=Math.floor(Date.now()/1000);
    return new SignJWT({iss:issuer,aud:audience,sub,roles,iat:n,exp:n+300,app:"campus-fixture",
      scope:"openid org roles",client_id:"human-client",org:{id:"org-a"},...extra})
      .setProtectedHeader({alg:"EdDSA",kid:"fixture",typ:"at+jwt"}).sign(pair.privateKey);
  }
  const server=createHumanMissionServer({name:"fixture",version:"0"},pool,verify);
  server.listen(0,"127.0.0.1");await once(server,"listening");
  try {
    await pool.query("INSERT INTO campus.principals(workspace_id,id,kind,external_subject) VALUES($1,$2,'human','synthetic-reviewer')",[w,reviewer]);
    await pool.query("INSERT INTO campus.workspace_memberships VALUES($1,$2,'reviewer',true)",[w,reviewer]);
    await pool.query("INSERT INTO campus.project_memberships VALUES($1,$2,$3,'reviewer',true)",[w,p,reviewer]);
    await pool.query(`INSERT INTO campus.missions(workspace_id,project_id,id,room_id,title,objective,risk,creator_id)
      SELECT $1,$2,id,'00000000-0000-0000-0000-000000000201','HTTP fixture','test','low',$3 FROM unnest($4::uuid[]) id`,[w,p,u,[m,m2]]);
    const address=server.address();assert.ok(address&&typeof address==="object");
    const root="http://127.0.0.1:"+address.port;
    const operator=await token("synthetic-a",["operator"]),rev=await token("synthetic-reviewer",["reviewer"]);
    const send=(mid:string,route:string,auth:string,body:unknown,key:string)=>fetch(root+"/api/v1/projects/"+p+"/missions/"+mid+"/"+route,{
      method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+auth,"idempotency-key":key},body:JSON.stringify(body)});
    const q1=await send(m,"queue",operator,{expectedVersion:1,reason:"fixture"},"http-queue");
    assert.equal(q1.status,200);const q=await q1.json() as components["schemas"]["Mission"];assert.equal(q.state,"queued");
    const q2=await send(m,"queue",operator,{reason:"fixture",expectedVersion:1},"http-queue");
    assert.equal(q2.status,200);assert.deepEqual(await q2.json(),q);
    await pool.query("UPDATE campus.workspace_memberships SET active=false WHERE (workspace_id,principal_id,role)=($1,$2,'operator')",[w,u]);
    try{assert.equal((await send(m,"queue",operator,{expectedVersion:1,reason:"fixture"},"http-queue")).status,403);}
    finally{await pool.query("UPDATE campus.workspace_memberships SET active=true WHERE (workspace_id,principal_id,role)=($1,$2,'operator')",[w,u]);}
    assert.equal((await send(m,"claim",operator,{expectedVersion:q.version},"http-claim")).status,403);
    assert.equal((await send(m,"queue",await token("synthetic-a",["operator"],{org:{id:"org-b"}}),{expectedVersion:1,reason:"fixture"},"http-queue")).status,403);
    // The machine side remains synthetic internal test setup, not an authenticated
    // external engine. There is deliberately no machine HTTP verifier.
    const adapter=createPostgresMissionCommands(pool,{leaseSeconds:120});
    const identity={kind:"agent" as const,subject:"synthetic-agent-a",organizationId:"org-a",sessionId:session,
      expiresAtMs:Date.now()+300000,permissions:["mission:claim","mission:result"] as const};
    const claim=await adapter.execute({identity,workspaceId:w,projectId:p,missionId:m,idempotencyKey:"http-fixture-claim",correlationId:"http-fixture-claim",
      command:{kind:"claim",body:{expectedVersion:q.version}}});
    const at=claim.value as components["schemas"]["Attempt"];
    await adapter.execute({identity,workspaceId:w,projectId:p,missionId:m,idempotencyKey:"http-fixture-result",correlationId:"http-fixture-result",
      command:{kind:"result",body:{attemptId:at.id,fence:at.fence,summary:"fixture",artifactRefs:[]}}});
    const reviewBody={attemptId:at.id,verdict:"recommend_accept",summary:"reviewed fixture",artifactIds:[]};
    assert.equal((await send(m,"reviews",operator,reviewBody,"http-review")).status,403);
    const reviewed=await send(m,"reviews",rev,reviewBody,"http-review");
    assert.equal(reviewed.status,201);assert.equal((await reviewed.json()).reviewerId,reviewer);
    const version=(await pool.query("SELECT version FROM campus.missions WHERE id=$1",[m])).rows[0].version;
    assert.equal((await send(m,"decision",rev,{expectedVersion:version,decision:"accept",reason:"review"},"http-decision")).status,403);
    const decision=await send(m,"decision",operator,{expectedVersion:version,decision:"accept",reason:"review"},"http-decision");
    assert.equal(decision.status,200);assert.equal((await decision.json()).state,"accepted");
    const canceled=await send(m2,"cancel",operator,{expectedVersion:1,reason:"fixture"},"http-cancel");
    assert.equal(canceled.status,200);assert.equal((await canceled.json()).state,"canceled");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM campus.events WHERE entity_id=$1 AND type='mission.queued'",[m])).rows[0].n,1);
  }finally{server.close();await once(server,"close");await pool.end();}
});
