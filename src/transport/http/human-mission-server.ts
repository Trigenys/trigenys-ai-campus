import type {Pool} from "pg";
import {createServiceServer,type ServiceInfo} from "../../server.js";
import {createHumanMissionHandler,type HumanMissionHttpDependencies} from "./human-mission-routes.js";
import {createPostgresAccessMembership} from "../../adapters/postgres/access-membership.js";
import {createPostgresMissionCommands} from "../../adapters/postgres/mission-commands.js";
import {createDiscoveredHumanVerifier,type CampusOidcConfig} from "../../adapters/identity/trigenys-auth.js";

/** Composition seam. The supplied pool and verifier are trusted infrastructure,
 * not request-derived. No default executable activation or privilege provisioning. */
export function createHumanMissionServer(info:ServiceInfo,pool:Pool,verifyHuman:HumanMissionHttpDependencies["verifyHuman"]) {
  return createServiceServer(info,createHumanMissionHandler({verifyHuman,
    membership:createPostgresAccessMembership(pool),commands:createPostgresMissionCommands(pool)}));
}
export function createOidcHumanMissionServer(info:ServiceInfo,pool:Pool,config:CampusOidcConfig) {
  return createHumanMissionServer(info,pool,createDiscoveredHumanVerifier(config));
}
