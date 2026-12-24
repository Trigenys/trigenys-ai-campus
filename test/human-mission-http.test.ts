import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import {createLocalJWKSet,exportJWK,generateKeyPair,SignJWT} from "jose";
import {createHumanTokenVerifier,type CampusOidcConfig} from "../src/adapters/identity/trigenys-auth.js";
import {createHumanMissionHandler} from "../src/transport/http/human-mission-routes.js";
import {createServiceServer} from "../src/server.js";
import type {MissionCommandInput} from "../src/application/ports/mission-commands.js";

const w="00000000-0000-0000-0000-000000000001",p="00000000-0000-0000-0000-000000000101",m="00000000-0000-0000-0000-000000000511";
const issuer="https://identity.example.test",audience="https://campus.example.test/api";
const config:CampusOidcConfig={issuer,audience,application:"campus-fixture",humanClientIds:["human-client"],algorithm:"EdDSA"};
const pair=await generateKeyPair("EdDSA");
const verifier=createHumanTokenVerifier(config,createLocalJWKSet({keys:[{...await exportJWK(pair.publicKey),alg:"EdDSA",kid:"fixture"}]}));
async function token(claims:Record<string,unknown>={}) {
  const now=Math.floor(Date.now()/1000);
  return new SignJWT({iss:issuer,aud:audience,sub:"synthetic-a",iat:now,exp:now+300,app:"campus-fixture",
    client_id:"human-client",scope:"openid org roles",org:{id:"org-a"},roles:["operator"],...claims})
    .setProtectedHeader({alg:"EdDSA",kid:"fixture",typ:"at+jwt"}).sign(pair.privateKey);
}
test("bearer-only HTTP validates known contract, actor binding, scoped grants and machine deny",async()=>{
  const calls:MissionCommandInput[]=[];
  const grant={workspaceId:w,organizationId:"org-a",subject:"synthetic-a",active:true,roles:["operator"] as const};
  const server=createServiceServer({name:"fixture",version:"0"},createHumanMissionHandler({
    verifyHuman:verifier,
    membership:{workspace:async i=>i.workspaceId===w&&i.organizationId==="org-a"&&i.subject==="synthetic-a"?grant:null,
      project:async i=>i.projectId===p&&i.organizationId==="org-a"&&i.subject==="synthetic-a"?{...grant,projectId:p}:null},
    commands:{execute:async i=>{calls.push(i);return {replayed:false,value:{id:m,projectId:p,roomId:w,title:"Fixture",objective:"test",
      state:"queued",risk:"low",version:2,createdAt:new Date().toISOString(),activeAttemptId:null,requiredCapabilities:[],dependencyIds:[]}};}}
  }));
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const addr=server.address();assert.ok(addr&&typeof addr==="object");
  const root="http://127.0.0.1:"+addr.port;
  const good=await token();
  const send=async(route:string,body:unknown,auth?:string,extras:Record<string,string>={})=>fetch(root+"/api/v1/projects/"+p+"/missions/"+m+"/"+route,{
    method:"POST",headers:{"content-type":"application/json","idempotency-key":"fixture-key",...(auth?{authorization:"Bearer "+auth}:{}),...extras},body:JSON.stringify(body)});
  try {
    assert.equal((await send("queue",{expectedVersion:1,reason:"fixture"},undefined,{cookie:"session=fixture"})).status,401);
    assert.equal((await send("queue",{expectedVersion:1,reason:"fixture"},await token({aud:"https://other.example.test/api"}))).status,401);
    assert.equal((await send("queue",{expectedVersion:1,reason:"fixture"},await token({roles:["viewer"]}))).status,403);
    assert.equal((await send("claim",{expectedVersion:1},good)).status,403);
    assert.equal((await send("queue",{expectedVersion:1,reason:"fixture",actorId:w},good)).status,400);
    assert.equal((await send("queue",{expectedVersion:1,reason:"fixture"},good,{"idempotency-key":"short"})).status,400);
    assert.equal((await send("queue",{expectedVersion:1,reason:"x".repeat(70000)},good)).status,400);
    assert.equal(calls.length,0);
    const res=await send("queue",{expectedVersion:1,reason:"fixture"},good);
    assert.equal(res.status,200);assert.equal(res.headers.get("cache-control"),"no-store");
    assert.equal((await res.json()).state,"queued");
    assert.equal(calls.length,1);
    assert.equal(calls[0].identity.subject,"synthetic-a");assert.equal(calls[0].workspaceId,w);
    assert.equal(calls[0].command.kind,"queue");
  }finally{server.close();await once(server,"close");}
});
