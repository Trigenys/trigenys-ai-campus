// Verified human identity is not a project permission. The IdP adapter authenticates;
// an explicit scoped membership must still authorize each operation.
export const campusRoles = ["viewer", "operator", "reviewer", "admin", "finops"] as const;
export type CampusRole = typeof campusRoles[number];
export interface VerifiedHuman {
  readonly kind: "human";
  readonly issuer: string;
  readonly subject: string;
  readonly organizationId: string;
  readonly clientId: string;
  readonly roles: readonly CampusRole[];
  readonly expiresAtMs: number;
}

export class CampusAccessError extends Error {
  constructor(readonly code: "UNAUTHENTICATED" | "FORBIDDEN" | "ACCESS_UNAVAILABLE") {
    super(code);
    this.name = "CampusAccessError";
  }
}

export function isCampusRole(value: unknown): value is CampusRole {
  return (campusRoles as readonly unknown[]).includes(value);
}
