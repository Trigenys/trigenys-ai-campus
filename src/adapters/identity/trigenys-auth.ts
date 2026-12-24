import {createRemoteJWKSet, customFetch, decodeProtectedHeader, jwtVerify, type JWTVerifyGetKey} from "jose";
import {CampusAccessError, isCampusRole, type VerifiedHuman} from "../../application/security/principal.js";

export interface CampusOidcConfig {
  issuer: string;
  audience: string;
  application: string;
  humanClientIds: readonly string[];
  algorithm: "EdDSA" | "RS256";
  maxAgeSeconds?: number;
}

const invalid = () => new CampusAccessError("UNAUTHENTICATED");
function https(s: string): URL {
  const u = new URL(s);
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) {
    throw new Error("CAMPUS_OIDC_CONFIG_INVALID");
  }
  return u;
}
const bounded = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 512 && !/\s/.test(v);

function validateConfig(c: CampusOidcConfig) {
  const issuer = https(c.issuer);
  https(c.audience);
  const age = c.maxAgeSeconds ?? 900;
  if (c.issuer.endsWith("/") || !bounded(c.application) ||
      !["EdDSA","RS256"].includes(c.algorithm) ||
      !Number.isSafeInteger(age) || age < 60 || age > 900 ||
      !Array.isArray(c.humanClientIds) || !c.humanClientIds.length ||
      !c.humanClientIds.every(bounded) || new Set(c.humanClientIds).size !== c.humanClientIds.length) {
    throw new Error("CAMPUS_OIDC_CONFIG_INVALID");
  }
  return {issuer, age, clients: new Set(c.humanClientIds), audience:c.audience, application:c.application, algorithm:c.algorithm, issuerValue:c.issuer};
}

/** Access-token verifier only. No login, token minting or privilege issuance in Campus.
 * Client-credentials and session cookies are deliberately unsupported until qualified. */
export function createHumanTokenVerifier(config: CampusOidcConfig, keys: JWTVerifyGetKey,
                                          now: () => number = Date.now) {
  const c = validateConfig(config);
  return async (token: string): Promise<VerifiedHuman> => {
    try {
      if (typeof token !== "string" || token.length === 0 || token.length > 8192) throw invalid();
      const header = decodeProtectedHeader(token);
      if (header.typ !== "at+jwt" || header.alg !== c.algorithm ||
          !bounded(header.kid) || header.kid.length > 128) throw invalid();
      const time = now();
      if (!Number.isFinite(time)) throw invalid();
      const {payload:p} = await jwtVerify(token, keys, {
        issuer:c.issuerValue, audience:c.audience, algorithms:[c.algorithm], typ:"at+jwt",
        requiredClaims:["sub","exp","iat","client_id"], maxTokenAge:c.age,
        clockTolerance:5, currentDate:new Date(time)
      });
      if (!bounded(p.sub) || !bounded(p.client_id) || !c.clients.has(p.client_id) ||
          p.sub === p.client_id || (p.azp !== undefined && p.azp !== p.client_id) ||
          p.app !== c.application || typeof p.exp !== "number" || !Number.isSafeInteger(p.exp) ||
          p.exp * 1000 <= time || typeof p.iat !== "number" || !Number.isSafeInteger(p.iat) || p.iat * 1000 < time - c.age * 1000 ||
          p.iat * 1000 > time + 5000 || p.exp <= p.iat) throw invalid();
      const org = p.org;
      if (typeof org !== "object" || org === null || Array.isArray(org) || !bounded((org as Record<string,unknown>).id)) throw invalid();
      const scopes = typeof p.scope === "string" && p.scope.length <= 2048 ? p.scope.split(/\s+/) : [];
      if (!["openid","org","roles"].every(x => scopes.includes(x)) || scopes.includes("directory")) throw invalid();
      if (!Array.isArray(p.roles) || p.roles.length > 50 || !p.roles.every(isCampusRole)) throw invalid();
      const roles = Object.freeze([...new Set(p.roles)]);
      return Object.freeze({kind:"human",issuer:c.issuerValue,subject:p.sub,
        organizationId:(org as {id:string}).id,clientId:p.client_id,roles,expiresAtMs:p.exp * 1000});
    } catch {
      // Avoid token/raw JOSE details in error messages or logs.
      throw invalid();
    }
  };
}

/** Configured, same-origin discovery and JWKS. No URL from an incoming token is used.
 * Discovery and keys are cached; a failed discovery is retried on the next request. */
export function createDiscoveredHumanVerifier(config: CampusOidcConfig, http: typeof fetch = fetch) {
  const c = validateConfig(config);
  let discovery: Promise<ReturnType<typeof createRemoteJWKSet>> | undefined;
  const load = () => {
    discovery ??= (async () => {
      const response = await http(c.issuerValue + "/.well-known/openid-configuration", {
        headers:{accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(5000)
      });
      if (!response.ok) throw invalid();
      const raw = await response.text();
      if (raw.length > 64_000) throw invalid();
      const data: unknown = JSON.parse(raw);
      if (typeof data !== "object" || data === null || Array.isArray(data)) throw invalid();
      const d = data as Record<string,unknown>;
      if (d.issuer !== c.issuerValue || typeof d.jwks_uri !== "string" ||
          !Array.isArray(d.id_token_signing_alg_values_supported) ||
          !d.id_token_signing_alg_values_supported.includes(c.algorithm)) throw invalid();
      const url = https(d.jwks_uri);
      const issuerPrefix = c.issuer.pathname.replace(/\/$/,"") + "/";
      if (url.origin !== c.issuer.origin || !url.pathname.startsWith(issuerPrefix)) throw invalid();
      return createRemoteJWKSet(url,{
        timeoutDuration:5000, cooldownDuration:30000, cacheMaxAge:300000,
        [customFetch]: (input, init) => {
          if (String(input) !== url.href) throw invalid();
          return http(input,{...init,redirect:"error"});
        }
      });
    })().catch(() => { discovery = undefined; throw invalid(); });
    return discovery;
  };
  // JOSE performs actual signature validation and bounded RemoteJWKSet caching.
  const getKey: JWTVerifyGetKey = async (header, token) => (await load())(header,token);
  return createHumanTokenVerifier(config,getKey);
}
