import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import spec from "../../../contracts/openapi.v1.json" with {type:"json"};
import type { components } from "../../../contracts/generated/api.js";
import { CampusAccessError, type VerifiedHuman } from "../../application/security/principal.js";
import { createHumanProjectAccess, type AccessMembershipPort, type ProjectAction } from "../../application/security/access.js";
import { CommandError, type MissionCommand, type MissionCommandPort } from "../../application/ports/mission-commands.js";

type S=components["schemas"];
const routeShape=/^\/api\/v1\/projects\/([0-9a-fA-F-]{36})\/missions\/([0-9a-fA-F-]{36})\/(queue|cancel|reviews|decision|claim|heartbeat|result)$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actions={
  queue:"mission:queue",cancel:"mission:cancel",reviews:"review:submit",decision:"mission:decide",
  claim:"agent:claim",heartbeat:"agent:heartbeat",result:"agent:submit-result"
} as const satisfies Record<string,ProjectAction>;
type Route=keyof typeof actions;
const registry="urn:trigenys:campus:http:v1";
function refs(v:unknown):unknown {
  if(Array.isArray(v))return v.map(refs);
  if(v!==null && typeof v==="object")return Object.fromEntries(Object.entries(v).map(([k,x])=>
    [k,k==="$ref"&&typeof x==="string"&&x.startsWith("#/components/schemas/")?registry+"#/$defs/"+x.slice("#/components/schemas/".length):refs(x)]));
  return v;
}
const ajv=new Ajv2020({strict:true,allowUnionTypes:true});
(addFormats as unknown as (instance:Ajv2020)=>unknown)(ajv);
ajv.addSchema({$id:registry,$schema:"https://json-schema.org/draft/2020-12/schema",$defs:refs(spec.components.schemas)});
const validateVersion=ajv.compile<S["VersionedCommand"]>({$ref:registry+"#/$defs/VersionedCommand"});
const validateReview=ajv.compile<S["SubmitReview"]>({$ref:registry+"#/$defs/SubmitReview"});
const validateDecision=ajv.compile<S["Decision"]>({$ref:registry+"#/$defs/Decision"});
const validateMissionResponse=ajv.compile<S["Mission"]>({$ref:registry+"#/$defs/Mission"});
const validateReviewResponse=ajv.compile<S["Review"]>({$ref:registry+"#/$defs/Review"});
class HttpError extends Error { constructor(readonly status:number,readonly code:string) {super(code);} }
function bad():never {throw new HttpError(400,"INVALID_COMMAND");}
function header(req:IncomingMessage,key:string):string|undefined {
  const v=req.headersDistinct[key]; if(!v)return undefined;
  if(v.length!==1)bad(); return v[0];
}
function bearer(req:IncomingMessage):string {
  const values=req.headersDistinct.authorization;
  if(!values||values.length!==1)throw new HttpError(401,"UNAUTHENTICATED");
  const m=/^Bearer ([A-Za-z0-9._~-]{1,8192})$/i.exec(values[0]);
  if(!m)throw new HttpError(401,"UNAUTHENTICATED");
  return m[1];
}
const maxBody=64*1024;
async function readBody(req:IncomingMessage):Promise<unknown> {
  const type=header(req,"content-type");
  if(!type||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type))bad();
  if(header(req,"content-encoding")!==undefined)bad();
  const length=header(req,"content-length");
  if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>maxBody))bad();
  // Bounded buffer and deadline. Reject without retaining excess data.
  if(req.destroyed||req.readableEnded)bad();
  return new Promise((resolve,reject)=>{
    let size=0; const parts:Buffer[]=[];
    const timer=setTimeout(()=>fail(),5000);
    function clear(){clearTimeout(timer);req.off("data",data);req.off("end",end);req.off("error",fail);req.off("aborted",fail);}
    function fail(){clear();req.once("error",()=>{});req.pause();reject(new HttpError(400,"INVALID_COMMAND"));}
    function end(){clear();try{resolve(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts))));}catch{reject(new HttpError(400,"INVALID_COMMAND"));}}
    function data(chunk:Buffer){size+=chunk.length;if(size>maxBody){fail();return;}parts.push(chunk);}
    req.on("data",data);req.once("end",end);req.once("error",fail);req.once("aborted",fail);
    req.resume();
  });
}
function command(route:Route,body:unknown):MissionCommand {
  if(route==="queue"||route==="cancel"){if(!validateVersion(body))bad();return {kind:route,body};}
  if(route==="reviews"){if(!validateReview(body)||body.artifactIds.length>64)bad();return {kind:"review",body};}
  if(route==="decision"){if(!validateDecision(body))bad();return {kind:"decision",body};}
  throw new HttpError(403,"FORBIDDEN");
}
function respond(res:ServerResponse,status:number,value:unknown,cid:string,close=false) {
  if(res.destroyed||res.headersSent)return;
  res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store",
    "x-content-type-options":"nosniff","x-correlation-id":cid,...(status===401?{"www-authenticate":"Bearer"}:{}),
    ...(close?{"connection":"close"}:{})});
  res.end(JSON.stringify(value));
}
function safeError(e:unknown):HttpError {
  if(e instanceof HttpError)return e;
  if(e instanceof CampusAccessError)return new HttpError(e.code==="UNAUTHENTICATED"?401:e.code==="FORBIDDEN"?403:503,e.code);
  if(e instanceof CommandError) {
    const status={UNAUTHENTICATED:401,FORBIDDEN:403,INVALID_COMMAND:400,CONFLICT:409,
      IDEMPOTENCY_CONFLICT:409,IDEMPOTENCY_EXPIRED:409,UNAVAILABLE:503}[e.code];
    return new HttpError(status,e.code);
  }
  return new HttpError(503,"UNAVAILABLE");
}
export interface HumanMissionHttpDependencies {
  verifyHuman(token:string):Promise<VerifiedHuman>;
  membership:AccessMembershipPort;
  commands:MissionCommandPort;
}
/** Explicitly configured bearer-only human transport. No machine verifier,
 * cookie session, CORS, arbitrary actor field or public production startup. */
export function createHumanMissionHandler(deps:HumanMissionHttpDependencies) {
  const access=createHumanProjectAccess(deps.membership);
  return async (req:IncomingMessage,res:ServerResponse):Promise<boolean>=>{
    if(req.method!=="POST"||!req.url?.startsWith("/api/v1/projects/"))return false;
    const match=routeShape.exec(req.url);
    if(!match)return false;
    const cid=randomUUID();
    try{
      const [,projectId,missionId,rawRoute]=match;
      const route=rawRoute.toLowerCase() as Route;
      if(!uuid.test(projectId)||!uuid.test(missionId))bad();
      const principal=await deps.verifyHuman(bearer(req));
      // Existing policy rejects machine-only actions for humans before touching DB.
      const authorized=await access.project(principal,projectId.toLowerCase(),actions[route]);
      const key=header(req,"idempotency-key");
      if(!key||!/^[\x21-\x7e]{8,128}$/.test(key))bad();
      const body=await readBody(req);
      const k=command(route,body);
      const identity={kind:"human" as const,subject:principal.subject,organizationId:principal.organizationId,
        roles:principal.roles,expiresAtMs:principal.expiresAtMs};
      const r=await deps.commands.execute({identity,workspaceId:authorized.workspaceId,projectId:authorized.projectId,
        missionId:missionId.toLowerCase(),idempotencyKey:key,correlationId:cid,command:k});
      // Fail closed against accidental response drift or excess data.
      if(route==="reviews"?!validateReviewResponse(r.value):!validateMissionResponse(r.value))throw new HttpError(503,"UNAVAILABLE");
      respond(res,route==="reviews"?201:200,r.value,cid);
    }catch(e){
      const x=safeError(e);
      respond(res,x.status,{code:x.code,message:x.code,correlationId:cid},cid,true);
      if(!req.complete)req.resume();
    }
    return true;
  };
}
