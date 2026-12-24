import {CampusAccessError, type CampusRole, type VerifiedHuman} from "./principal.js";

export type WorkspaceAction = "project:list" | "project:create";
export type ProjectAction =
  | "project:read" | "room:create" | "mission:create" | "mission:queue" | "mission:cancel"
  | "mission:decide" | "review:submit" | "message:post" | "event:read" | "usage:read" | "agent:register"
  | "agent:claim" | "agent:heartbeat" | "agent:submit-result" | "tool:execute" | "release:deploy";

interface Membership {
  subject: string;
  organizationId: string;
  workspaceId: string;
  active: boolean;
  roles: readonly CampusRole[];
}
export interface ProjectMembership extends Membership {
  projectId: string;
}

export interface AccessMembershipPort {
  /** Adapter must query by all keys. No ambient org-owner privilege. */
  workspace(input: {workspaceId:string; organizationId:string; subject:string}): Promise<Membership | null>;
  project(input: {projectId:string; organizationId:string; subject:string}): Promise<ProjectMembership | null>;
}

const workspaceRules: Record<WorkspaceAction, readonly CampusRole[]> = {
  "project:list":["viewer","operator","reviewer","admin","finops"],
  "project:create":["operator","admin"]
};
const read: readonly CampusRole[] = ["viewer","operator","reviewer","admin","finops"];
const operate: readonly CampusRole[] = ["operator","admin"];
const projectRules: Record<ProjectAction, readonly CampusRole[]> = {
  "project:read":read,"room:create":operate,"mission:create":operate,"mission:queue":operate,
  "mission:cancel":operate,"mission:decide":operate,
  "review:submit":["reviewer"],
  "message:post":["operator","reviewer","admin"],"event:read":read,"usage:read":["finops","admin"],
  "agent:register":["admin"],
  // No human credential may impersonate an agent or invoke arbitrary external tools.
  "agent:claim":[],"agent:heartbeat":[],"agent:submit-result":[],"tool:execute":[],"release:deploy":[]
};

function requireFresh(p: VerifiedHuman, now: number) {
  if (p.kind !== "human" || !Number.isFinite(now) || !Number.isFinite(p.expiresAtMs) ||
      p.expiresAtMs <= now) throw new CampusAccessError("UNAUTHENTICATED");
}
function allows(p: VerifiedHuman, m: Membership | null, roles: readonly CampusRole[] | undefined) {
  if (!m || !m.active || !m.workspaceId || m.subject !== p.subject ||
      m.organizationId !== p.organizationId || !roles?.some(role => p.roles.includes(role) && m.roles.includes(role))) {
    throw new CampusAccessError("FORBIDDEN");
  }
}
async function lookup<T>(fn:()=>Promise<T>): Promise<T> {
  try { return await fn(); } catch { throw new CampusAccessError("ACCESS_UNAVAILABLE"); }
}
export interface AuthorizedWorkspace {
  readonly organizationId:string;
  readonly workspaceId:string;
  readonly subject:string;
  readonly action:WorkspaceAction;
}
export interface AuthorizedProject extends Omit<AuthorizedWorkspace,"action"> {
  readonly projectId:string;
  readonly action:ProjectAction;
}

/** Caller must pass verified identity, not body/URL-supplied role claims.
 * Membership is read for every decision. Durable transaction/query scoping is a separate store responsibility. */
export function createHumanProjectAccess(port: AccessMembershipPort, now:()=>number = Date.now) {
  return {
    async workspace(p:VerifiedHuman, workspaceId:string, action:WorkspaceAction):Promise<AuthorizedWorkspace> {
      requireFresh(p,now());
      if (!Object.hasOwn(workspaceRules,action)) throw new CampusAccessError("FORBIDDEN");
      const m=await lookup(()=>port.workspace({workspaceId,organizationId:p.organizationId,subject:p.subject}));
      requireFresh(p,now());
      if (m?.workspaceId !== workspaceId) throw new CampusAccessError("FORBIDDEN");
      allows(p,m,workspaceRules[action]);
      return Object.freeze({organizationId:p.organizationId,workspaceId,subject:p.subject,action});
    },
    async project(p:VerifiedHuman, projectId:string, action:ProjectAction):Promise<AuthorizedProject> {
      requireFresh(p,now());
      if (!Object.hasOwn(projectRules,action) || projectRules[action].length===0) throw new CampusAccessError("FORBIDDEN");
      const m=await lookup(()=>port.project({projectId,organizationId:p.organizationId,subject:p.subject}));
      requireFresh(p,now());
      if (!m || m.projectId!==projectId) throw new CampusAccessError("FORBIDDEN");
      allows(p,m,projectRules[action]);
      // A revoked workspace cannot retain project-level access.
      const workspace=await lookup(()=>port.workspace({workspaceId:m.workspaceId,organizationId:p.organizationId,subject:p.subject}));
      requireFresh(p,now());
      if (workspace?.workspaceId!==m.workspaceId) throw new CampusAccessError("FORBIDDEN");
      // Require the same role in the token, project grant and workspace grant.
      const effective=projectRules[action].filter(role=>m.roles.includes(role));
      allows(p,workspace,effective);
      return Object.freeze({organizationId:p.organizationId,workspaceId:m.workspaceId,subject:p.subject,projectId,action});
    }
  };
}
