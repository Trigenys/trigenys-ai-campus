import type { components } from "../../../contracts/generated/api.js";
type S = components["schemas"];
export type HumanRole = "viewer" | "operator" | "reviewer" | "admin" | "finops";
export type AgentPermission = "mission:claim" | "mission:heartbeat" | "mission:result" | "review:submit";
// Internal result of credential verification, never derived from body/query parameters.
// Actual machine credential issuance and the IdP adapter are separate work packages.
export type CommandIdentity =
  | { readonly kind: "human"; readonly subject: string; readonly organizationId: string; readonly expiresAtMs: number; readonly roles: readonly HumanRole[] }
  | { readonly kind: "agent"; readonly subject: string; readonly organizationId: string; readonly expiresAtMs: number; readonly sessionId: string; readonly permissions: readonly AgentPermission[] };

export type MissionCommand =
  | { kind: "claim"; body: S["Claim"] }
  | { kind: "heartbeat"; body: S["Lease"] }
  | { kind: "result"; body: S["SubmitResult"] }
  | { kind: "review"; body: S["SubmitReview"] }
  | { kind: "decision"; body: S["Decision"] }
  | { kind: "queue" | "cancel"; body: S["VersionedCommand"] };

export interface MissionCommandInput {
  identity: CommandIdentity;
  workspaceId: string;
  projectId: string;
  missionId: string;
  idempotencyKey: string;
  correlationId: string;
  command: MissionCommand;
}
export type MissionCommandValue = S["Mission"] | S["Attempt"] | S["Review"];
export interface CommandExecution { value: MissionCommandValue; replayed: boolean }
export type CommandErrorCode = "UNAUTHENTICATED" | "FORBIDDEN" | "INVALID_COMMAND" | "CONFLICT" |
  "IDEMPOTENCY_CONFLICT" | "IDEMPOTENCY_EXPIRED" | "UNAVAILABLE";
export class CommandError extends Error {
  constructor(readonly code: CommandErrorCode) { super(code); this.name = "CommandError"; }
}
export interface MissionCommandPort {
  execute(input: MissionCommandInput): Promise<CommandExecution>;
}
