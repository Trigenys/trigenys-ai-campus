import assert from "node:assert/strict";
import {test} from "node:test";
import {createLocalJWKSet, exportJWK, generateKeyPair, SignJWT} from "jose";
import {createHumanTokenVerifier,createDiscoveredHumanVerifier, type CampusOidcConfig} from "../src/adapters/identity/trigenys-auth.js";
import {createHumanProjectAccess,type AccessMembershipPort} from "../src/application/security/access.js";
import {CampusAccessError,type VerifiedHuman} from "../src/application/security/principal.js";

const issuer="https://identity.example.test";
const audience="https://campus.example.test/api";
const config:CampusOidcConfig={issuer,audience,application:"campus-fixture",humanClientIds:["demo-human-client"],algorithm:"RS256"};
const at=Date.now();
const epoch=Math.floor(at/1000);
const keypair=await generateKeyPair("RS256");
const other=await generateKeyPair("RS256");
const jwk={...await exportJWK(keypair.publicKey),kid:"demo-key",alg:"RS256",use:"sig"};
const keys=createLocalJWKSet({keys:[jwk]});
const verify=createHumanTokenVerifier(config,keys,()=>at);
async function make(overrides:Record<string,unknown>={}, opts:{typ?:string;other?:boolean;kid?:string}={}) {
  const claims={iss:issuer,aud:audience,sub:"demo-human",iat:epoch,exp:epoch+300,app:"campus-fixture",
    client_id:"demo-human-client",org:{id:"demo-org"},roles:["operator","viewer","reviewer"],scope:"openid org roles",...overrides};
  return new SignJWT(claims).setProtectedHeader({alg:"RS256",kid:opts.kid??"demo-key",typ:opts.typ??"at+jwt"})
    .sign(opts.other?other.privateKey:keypair.privateKey);
}
function isError(code:CampusAccessError["code"]){
  return (e:unknown)=>e instanceof CampusAccessError && e.code===code && e.message===code;
}

test("verify a signed, dedicated human access token; identity is not a permission",async()=>{
  const p=await verify(await make());
  assert.deepEqual(p,{kind:"human",issuer,subject:"demo-human",organizationId:"demo-org",
    clientId:"demo-human-client",roles:["operator","viewer","reviewer"],expiresAtMs:(epoch+300)*1000});
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.roles));
});
test("reject incorrect issuer, audience, app, client, type, signature, expiry or missing claims, without raw token details",async()=>{
  const tokens=await Promise.all([
    make({iss:"https://other.example.test"}),make({aud:"https://other.example.test/api"}),
    make({app:"other"}),make({client_id:"directory-client"}),make({azp:"different-client"}),
    make({exp:epoch-1}),make({iat:epoch-901,exp:epoch+300}),make({iat:epoch+60}),
    make({exp:undefined}),make({sub:undefined}),make({org:undefined}),make({roles:undefined}),
    make({roles:["superuser"]}),make({scope:"openid roles"}),make({scope:"openid org roles directory"}),
    make({sub:"demo-human-client"}),make({}, {typ:"JWT"}),make({}, {other:true}),make({}, {kid:"wrong-key"})
  ]);
  for (const [index,token] of tokens.entries()) await assert.rejects(verify(token),isError("UNAUTHENTICATED"), "negative fixture " + index);
  await assert.rejects(verify("private-not-a-token"),isError("UNAUTHENTICATED"));
});
test("discovery and JWKS verify signed token using issuer-bound URLs and reject foreign key host",async()=>{
  const requests:string[]=[];
  const fetchFixture:typeof fetch=async (input,init)=>{
    const url=String(input);requests.push(url);
    assert.equal(init?.redirect,"error");
    if(url===issuer+"/.well-known/openid-configuration")return new Response(JSON.stringify({
      issuer,jwks_uri:issuer+"/keys",id_token_signing_alg_values_supported:["RS256"]
    }),{headers:{"content-type":"application/json"}});
    if(url===issuer+"/keys")return new Response(JSON.stringify({keys:[jwk]}),{headers:{"content-type":"application/json"}});
    throw Error("unrecognized fixture URL");
  };
  const discovered=createDiscoveredHumanVerifier(config,fetchFixture);
  const token=await make();
  assert.equal((await discovered(token)).subject,"demo-human");
  await discovered(token);
  assert.deepEqual(requests,[issuer+"/.well-known/openid-configuration",issuer+"/keys"]);
  const foreign=createDiscoveredHumanVerifier(config,async()=>new Response(JSON.stringify({
    issuer,jwks_uri:"https://foreign.example.test/keys",id_token_signing_alg_values_supported:["RS256"]
  })));
  await assert.rejects(foreign(token),isError("UNAUTHENTICATED"));
  assert.throws(()=>createDiscoveredHumanVerifier({...config,issuer:"http://bad.example.test"}));
});

const grant={subject:"demo-human",organizationId:"demo-org",workspaceId:"demo-workspace",
  active:true,roles:["operator","reviewer","viewer"] as const};
const project={...grant,projectId:"demo-project"};
const good:AccessMembershipPort={
  workspace:async query=>query.subject===grant.subject&&query.organizationId===grant.organizationId&&query.workspaceId===grant.workspaceId?grant:null,
  project:async query=>query.subject===project.subject&&query.organizationId===project.organizationId&&query.projectId===project.projectId?project:null
};
test("authorize explicit workspace and project grants; deny crossing project or org",async()=>{
  const p=await verify(await make());
  const access=createHumanProjectAccess(good,()=>at);
  assert.equal((await access.workspace(p,grant.workspaceId,"project:create")).workspaceId,grant.workspaceId);
  assert.equal((await access.project(p,project.projectId,"mission:create")).projectId,project.projectId);
  assert.equal((await access.project(p,project.projectId,"review:submit")).action,"review:submit");
  await assert.rejects(access.project(p,"other-project","project:read"),isError("FORBIDDEN"));
  await assert.rejects(access.workspace(p,"other-workspace","project:list"),isError("FORBIDDEN"));
  const otherOrg=await verify(await make({org:{id:"other-org"}}));
  await assert.rejects(access.project(otherOrg,project.projectId,"project:read"),isError("FORBIDDEN"));
});
test("defend against an incorrectly scoped adapter and revoked workspace membership",async()=>{
  const p=await verify(await make());
  const cases:AccessMembershipPort[]=[
    {...good,project:async()=>({...project,projectId:"wrong"})},
    {...good,project:async()=>({...project,organizationId:"wrong"})},
    {...good,project:async()=>({...project,subject:"wrong"})},
    {...good,project:async()=>({...project,active:false})},
    {...good,workspace:async()=>({...grant,active:false})},
    {...good,workspace:async()=>({...grant,workspaceId:"wrong"})},
    {...good,workspace:async()=>null},
    {...good,workspace:async()=>({...grant,roles:["viewer"]})}
  ];
  for (const port of cases) await assert.rejects(createHumanProjectAccess(port,()=>at).project(p,project.projectId,"mission:create"),isError("FORBIDDEN"));
  const failing={...good,project:async()=>{throw Error("private-db-error")}};
  await assert.rejects(createHumanProjectAccess(failing,()=>at).project(p,project.projectId,"project:read"),isError("ACCESS_UNAVAILABLE"));
});
test("token roles and local grants intersect; human cannot claim, execute tools or deploy",async()=>{
  const viewer=await verify(await make({roles:["viewer"]}));
  const access=createHumanProjectAccess(good,()=>at);
  await access.project(viewer,project.projectId,"project:read");
  for(const action of ["mission:create","mission:decide","review:submit","usage:read","agent:register","agent:claim","tool:execute","release:deploy"] as const) {
    await assert.rejects(access.project(viewer,project.projectId,action),isError("FORBIDDEN"));
  }
  const op=await verify(await make());
  for(const action of ["agent:claim","agent:heartbeat","agent:submit-result","tool:execute","release:deploy"] as const) {
    await assert.rejects(access.project(op,project.projectId,action),isError("FORBIDDEN"));
  }
});
test("deny expired credentials before and after membership lookup",async()=>{
  const p=await verify(await make());
  const expired=createHumanProjectAccess(good,()=>p.expiresAtMs);
  await assert.rejects(expired.project(p,project.projectId,"project:read"),isError("UNAUTHENTICATED"));
  let clock=at;
  const slow:AccessMembershipPort={...good,project:async()=>{clock=p.expiresAtMs;return project}};
  await assert.rejects(createHumanProjectAccess(slow,()=>clock).project(p,project.projectId,"project:read"),isError("UNAUTHENTICATED"));
});
