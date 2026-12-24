import type { Pool } from "pg";
import type { AccessMembershipPort, ProjectMembership } from "../../application/security/access.js";
import { isCampusRole } from "../../application/security/principal.js";
type Row = { workspace_id:string; organization_id:string; subject:string; roles:string[] };
function member(row: Row) {
  return {workspaceId:row.workspace_id,organizationId:row.organization_id,subject:row.subject,
    active:true,roles:row.roles.filter(isCampusRole)};
}
// This is a preflight authorization lookup, not a grant. The command adapter
// rechecks the same token/grant intersection inside the mutation transaction.
export function createPostgresAccessMembership(pool:Pool):AccessMembershipPort {
  return {
    async workspace(i) {
      const q=await pool.query<Row>(`
        SELECT w.id AS workspace_id,w.organization_id,k.external_subject AS subject,array_agg(g.role ORDER BY g.role) AS roles
        FROM campus.workspaces w JOIN campus.principals k ON k.workspace_id=w.id
        JOIN campus.workspace_memberships g ON (g.workspace_id,g.principal_id)=(k.workspace_id,k.id)
        WHERE w.id=$1 AND w.organization_id=$2 AND k.kind='human' AND k.external_subject=$3 AND g.active
        GROUP BY w.id,w.organization_id,k.external_subject`,[i.workspaceId,i.organizationId,i.subject]);
      return q.rows.length===1?member(q.rows[0]):null;
    },
    async project(i):Promise<ProjectMembership|null> {
      const q=await pool.query<Row&{project_id:string}>(`
        SELECT w.id AS workspace_id,w.organization_id,k.external_subject AS subject,p.id AS project_id,
          array_agg(g.role ORDER BY g.role) AS roles
        FROM campus.projects p JOIN campus.workspaces w ON w.id=p.workspace_id
        JOIN campus.principals k ON k.workspace_id=w.id
        JOIN campus.project_memberships g ON (g.workspace_id,g.project_id,g.principal_id)=(w.id,p.id,k.id)
        WHERE p.id=$1 AND w.organization_id=$2 AND k.kind='human' AND k.external_subject=$3 AND g.active
        GROUP BY w.id,w.organization_id,k.external_subject,p.id`,[i.projectId,i.organizationId,i.subject]);
      return q.rows.length===1?{...member(q.rows[0]),projectId:q.rows[0].project_id}:null;
    }
  };
}
