import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { CommandError, type AgentPermission, type CommandExecution, type CommandIdentity,
  type MissionCommandInput, type MissionCommandPort, type MissionCommandValue } from "../../application/ports/mission-commands.js";

type Json = null | boolean | number | string | Json[] | { [key:string]: Json };
const invalid = (): never => { throw new CommandError("INVALID_COMMAND"); };
const denied = (): never => { throw new CommandError("FORBIDDEN"); };
// Canonical JSON for the already contract-validated command body; no undefined,
// custom objects, cycles, non-finite numbers or ambiguous serialization.
function normalize(value: unknown, depth=0): Json {
  if (depth>32) return invalid();
  if (value===null || typeof value==="boolean" || typeof value==="string") return value;
  if (typeof value==="number" && Number.isFinite(value)) return Object.is(value,-0)?0:value;
  if (Array.isArray(value)) return Array.from(value, v=>normalize(v,depth+1));
  if (value && typeof value==="object" && (Object.getPrototypeOf(value)===Object.prototype || Object.getPrototypeOf(value)===null)) {
    return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,normalize(v,depth+1)]));
  }
  return invalid();
}
function canonical(value: unknown): string {
  // JSON.stringify orders integer-like keys deterministically; all other keys are sorted.
  const json=JSON.stringify(normalize(value));
  if (Buffer.byteLength(json)>300_000) return invalid();
  return json;
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validateInput(i: MissionCommandInput) {
  if (![i.workspaceId,i.projectId,i.missionId].every(v=>typeof v==="string"&&uuid.test(v)) ||
    typeof i.idempotencyKey!=="string" || !/^[\x21-\x7e]{1,256}$/.test(i.idempotencyKey) ||
    typeof i.correlationId!=="string" || !/^[\x21-\x7e]{1,256}$/.test(i.correlationId) ||
    !["claim","heartbeat","result","review","decision","queue","cancel"].includes(i.command?.kind)) invalid();
}
function requireFresh(identity: CommandIdentity) {
  if (!identity || !Number.isFinite(identity.expiresAtMs) || identity.expiresAtMs<=Date.now() ||
    !identity.subject || !identity.organizationId) throw new CommandError("UNAUTHENTICATED");
}
function mappedError(error: unknown): CommandError {
  if (error instanceof CommandError) return error;
  const code=(error as {code?:string}|null)?.code;
  if (code==="55000" || code==="23505" || code==="23503" || code==="23514") return new CommandError("CONFLICT");
  if (code?.startsWith("22") || code==="23502") return new CommandError("INVALID_COMMAND");
  if (code==="42501") return new CommandError("FORBIDDEN");
  // Includes timeouts, serialization failure and uncertain commit. Never expose
  // raw DB errors; callers may retry deliberately with the same key.
  return new CommandError("UNAVAILABLE");
}

type Bound = { actorId: string; sessionId: string | null };
const permissions: Partial<Record<MissionCommandInput["command"]["kind"],AgentPermission>>={
  claim:"mission:claim",heartbeat:"mission:heartbeat",result:"mission:result",review:"review:submit"
};
async function authorize(c: PoolClient,i: MissionCommandInput): Promise<Bound> {
  const {workspaceId:w,projectId:p,identity:id,command}=i;
  requireFresh(id);
  // Project lock first, even on replay; same lock order as SQL mutations.
  const project=await c.query(
    "SELECT p.id FROM campus.projects p JOIN campus.workspaces w ON w.id=p.workspace_id WHERE p.workspace_id=$1 AND p.id=$2 AND w.organization_id=$3 FOR UPDATE OF p FOR SHARE OF w",
    [w,p,id.organizationId]);
  if (!project.rowCount) return denied();
  requireFresh(id);
  if (id.kind==="human") {
    const needed=command.kind==="review"?["reviewer"]:
      ["queue","cancel","decision"].includes(command.kind)?["operator","admin"]:[];
    const roles=needed.filter(role=>id.roles.includes(role as (typeof id.roles)[number]));
    if (!roles.length) return denied();
    const result=await c.query<{id:string}>(`
      SELECT k.id FROM campus.principals k
      JOIN campus.workspace_memberships w ON (w.workspace_id,w.principal_id)=(k.workspace_id,k.id)
      JOIN campus.project_memberships p ON (p.workspace_id,p.principal_id,p.role)=(w.workspace_id,w.principal_id,w.role)
      WHERE k.workspace_id=$1 AND k.kind='human' AND k.external_subject=$2 AND p.project_id=$3
        AND w.active AND p.active AND p.role=ANY($4::text[])
      FOR SHARE OF k,w,p`,[w,id.subject,p,roles]);
    if (!result.rowCount) return denied();
    return {actorId:result.rows[0].id,sessionId:null};
  }
  if (id.kind!=="agent" || !uuid.test(id.sessionId)) return denied();
  const permission=permissions[command.kind];
  if (!permission || !id.permissions.includes(permission)) return denied();
  const result=await c.query<{id:string}>(`
    SELECT a.id FROM campus.agent_sessions s
    JOIN campus.agents a ON (a.workspace_id,a.id)=(s.workspace_id,s.agent_id)
    JOIN campus.principals k ON (k.workspace_id,k.id)=(a.workspace_id,a.id)
    WHERE s.workspace_id=$1 AND s.project_id=$2 AND s.id=$3 AND k.kind='agent' AND k.external_subject=$4
      AND a.enabled AND s.state='active' AND s.expires_at>clock_timestamp()
    FOR UPDATE OF s,a FOR SHARE OF k`,[w,p,id.sessionId,id.subject]);
  // Re-evaluate session time after acquiring row locks.
  if (!result.rowCount || !(await c.query(
    "SELECT 1 FROM campus.agent_sessions WHERE (workspace_id,project_id,id)=($1,$2,$3) AND expires_at>clock_timestamp()",
    [w,p,id.sessionId])).rowCount) return denied();
  return {actorId:result.rows[0].id,sessionId:id.sessionId};
}

const attemptJson=`jsonb_build_object('id',a.id,'missionId',a.mission_id,'sessionId',a.session_id,
  'fence',a.fence::text,'leaseUntil',a.lease_until,'state',a.state)`;
async function perform(c: PoolClient,i: MissionCommandInput,b: Bound,leaseSeconds:number): Promise<MissionCommandValue> {
  const {command:k,workspaceId:w,projectId:p,missionId:m,correlationId:cid}=i;
  const prefix=[w,p,m]; const actor=b.actorId; const session=b.sessionId;
  let r;
  switch(k.kind) {
    case "claim":
      r=await c.query<{value:MissionCommandValue}>(`SELECT ${attemptJson} AS value FROM campus.claim_mission($1,$2,$3,$4,$5,$6,$7) a`,
        [...prefix,session,k.body.expectedVersion,leaseSeconds,cid]);
      return r.rows[0].value;
    case "heartbeat":
      r=await c.query<{value:MissionCommandValue}>(`SELECT ${attemptJson} AS value FROM campus.heartbeat_attempt($1,$2,$3,$4,$5,$6,$7,$8) a`,
        [...prefix,session,k.body.attemptId,k.body.fence,leaseSeconds,cid]);
      return r.rows[0].value;
    case "review":
      r=await c.query<{value:MissionCommandValue}>(`SELECT jsonb_build_object('id',r.id,'missionId',r.mission_id,'attemptId',r.attempt_id,
        'reviewerId',r.reviewer_id,'verdict',r.verdict,'summary',r.summary,'createdAt',r.created_at) AS value
        FROM campus.submit_mission_review($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) r`,
        [...prefix,k.body.attemptId,actor,session,k.body.verdict,k.body.summary,k.body.artifactIds,cid]);
      return r.rows[0].value;
    case "result":
      await c.query("SELECT id FROM campus.submit_mission_result($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)",
        [...prefix,session,k.body.attemptId,k.body.fence,k.body.summary,JSON.stringify(k.body.artifactRefs),cid]);
      break;
    case "decision":
      await c.query("SELECT id FROM campus.decide_mission($1,$2,$3,$4,$5,$6,$7,$8)",
        [...prefix,actor,k.body.expectedVersion,k.body.decision,k.body.reason,cid]);
      break;
    case "queue": case "cancel":
      await c.query("SELECT id FROM campus.operator_mission_command($1,$2,$3,$4,$5,$6,$7,$8)",
        [...prefix,actor,k.body.expectedVersion,k.kind,k.body.reason,cid]);
      break;
    default: return invalid();
  }
  r=await c.query<{value:MissionCommandValue}>(`
    SELECT jsonb_build_object('id',m.id,'projectId',m.project_id,'roomId',m.room_id,'title',m.title,'objective',m.objective,
      'state',m.state,'risk',m.risk,'requiredCapabilities',m.required_capabilities,'version',m.version,'createdAt',m.created_at,
      'dependencyIds',COALESCE((SELECT jsonb_agg(d.depends_on_id ORDER BY d.depends_on_id) FROM campus.mission_dependencies d
        WHERE (d.workspace_id,d.project_id,d.mission_id)=(m.workspace_id,m.project_id,m.id)),'[]'::jsonb),
      'activeAttemptId',(SELECT a.id FROM campus.attempts a WHERE
        (a.workspace_id,a.project_id,a.mission_id)=(m.workspace_id,m.project_id,m.id) AND a.state='running')) AS value
    FROM campus.missions m WHERE (m.workspace_id,m.project_id,m.id)=($1,$2,$3)`,prefix);
  if (!r.rowCount) throw new CommandError("UNAVAILABLE");
  return r.rows[0].value;
}

export interface CommandAdapterOptions { leaseSeconds?:number; idempotencyTtlSeconds?:number }
// No connection is opened until execute. The pool belongs to the composition root,
// is externally configured (TLS/credentials) and must use a reviewed runtime role.
export function createPostgresMissionCommands(pool: Pool, options:CommandAdapterOptions={}): MissionCommandPort {
  const leaseSeconds=options.leaseSeconds??60;
  const ttl=options.idempotencyTtlSeconds??86400;
  if (!Number.isInteger(leaseSeconds)||leaseSeconds<1||leaseSeconds>300||!Number.isInteger(ttl)||ttl<1||ttl>604800) invalid();
  return {
    async execute(input):Promise<CommandExecution> {
      let c:PoolClient|undefined; let discard=false; let committing=false;
      try {
        validateInput(input); requireFresh(input.identity);
        if (input.identity.kind==="agent" && (typeof input.identity.sessionId!=="string" || !uuid.test(input.identity.sessionId))) denied();
        // Snapshot before any asynchronous boundary; prevent mutation while DB waits.
        const i:MissionCommandInput=structuredClone(input);
        const hash=createHash("sha256").update(canonical({
          projectId:i.projectId.toLowerCase(),missionId:i.missionId.toLowerCase(),
          sessionId:i.identity.kind==="agent"?i.identity.sessionId.toLowerCase():null,command:i.command
        })).digest();
        c=await pool.connect();
        await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        await c.query("SET LOCAL statement_timeout='10s'; SET LOCAL lock_timeout='5s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
        const b=await authorize(c,i);
        requireFresh(i.identity);
        const key=[i.workspaceId,i.projectId,b.actorId,"mission:"+i.command.kind,i.idempotencyKey];
        const inserted=await c.query(`INSERT INTO campus.idempotency_keys
          (workspace_id,project_id,principal_id,scope,key,request_hash,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+make_interval(secs=>$7))
          ON CONFLICT(workspace_id,project_id,principal_id,scope,key) DO NOTHING RETURNING key`,[...key,hash,ttl]);
        let value:MissionCommandValue;
        const replayed=!inserted.rowCount;
        if (replayed) {
          const existing=await c.query<{request_hash:Buffer;response_ref:{value?:MissionCommandValue}|null;live:boolean}>(`
            SELECT request_hash,response_ref,expires_at>clock_timestamp() AS live FROM campus.idempotency_keys
            WHERE (workspace_id,project_id,principal_id,scope,key)=($1,$2,$3,$4,$5) FOR UPDATE`,key);
          const row=existing.rows[0];
          if (!row) throw new CommandError("UNAVAILABLE");
          if (!row.request_hash.equals(hash)) throw new CommandError("IDEMPOTENCY_CONFLICT");
          if (!row.live) throw new CommandError("IDEMPOTENCY_EXPIRED");
          if (!row.response_ref?.value) throw new CommandError("UNAVAILABLE");
          value=row.response_ref.value;
        } else {
          value=await perform(c,i,b,leaseSeconds);
          const response=canonical({value});
          if (Buffer.byteLength(response)>65536) throw new CommandError("INVALID_COMMAND");
          await c.query(`UPDATE campus.idempotency_keys SET response_ref=$6::jsonb
            WHERE (workspace_id,project_id,principal_id,scope,key)=($1,$2,$3,$4,$5)`,[...key,response]);
        }
        requireFresh(i.identity);
        // A replay never bypasses session expiry. Rows are held locked by authorize.
        if (b.sessionId && !(await c.query("SELECT 1 FROM campus.agent_sessions WHERE (workspace_id,project_id,id)=($1,$2,$3) AND expires_at>clock_timestamp()",
          [i.workspaceId,i.projectId,b.sessionId])).rowCount) denied();
        committing=true; await c.query("COMMIT"); committing=false;
        return {value,replayed};
      } catch(error) {
        if (c) {
          if (committing) discard=true;
          try { await c.query("ROLLBACK"); } catch { discard=true; }
        }
        throw mappedError(error);
      } finally { if(c) c.release(discard); }
    }
  };
}
