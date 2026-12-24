// Conservative V1 compatibility gate: existing wire shapes are immutable.
// Descriptions/examples may evolve and new operations/schemas may be added.
// An intentional incompatible change must introduce a separately reviewed API version.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const ignored = new Set(["description", "summary", "example", "examples", "externalDocs", "title"]);
function normalize(v, declaration = true) {
  if (Array.isArray(v)) return v.map(x => normalize(x, declaration));
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.keys(v).sort().filter(k => !declaration || !ignored.has(k))
    .map(k => {
      // Property names and component names are wire identifiers, not documentation.
      const namespace = ["properties", "schemas", "securitySchemes", "content", "responses", "headers", "patternProperties", "$defs"].includes(k);
      if (namespace && v[k] && typeof v[k] === "object" && !Array.isArray(v[k])) {
        return [k, Object.fromEntries(Object.keys(v[k]).sort().map(name => [name, normalize(v[k][name])]))];
      }
      return [k, normalize(v[k], true)];
    }));
}
const equal = (a,b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

export function compatible(base, next) {
  const errors = [];
  const check = (label, previous, current) => {
    if (!equal(previous, current)) errors.push(label + " changed or removed");
  };
  check("OpenAPI version", base.openapi, next.openapi);
  check("global security", base.security, next.security);
  check("servers", base.servers, next.servers);
  for (const group of ["schemas", "securitySchemes"]) {
    for (const [name, schema] of Object.entries(base.components?.[group] ?? {})) {
      check(group + "." + name, schema, next.components?.[group]?.[name]);
    }
  }
  for (const [path, item] of Object.entries(base.paths ?? {})) {
    for (const [method, op] of Object.entries(item)) {
      check(method.toUpperCase() + " " + path, op, next.paths?.[path]?.[method]);
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const filename = "contracts/openapi.v1.json";
  const read = path => JSON.parse(readFileSync(path, "utf8"));
  const sha = process.env.CONTRACT_BASE_SHA;
  let base;
  if (process.argv[2]) {
    base = read(process.argv[2]);
  } else {
    if (!/^[a-f0-9]{40}$/.test(sha ?? "")) {
      throw new Error("CONTRACT_BASE_SHA must identify the exact reviewed base commit");
    }
    base = JSON.parse(execFileSync("git", ["show", sha + ":" + filename], {encoding:"utf8", maxBuffer: 8*1024*1024}));
  }
  const errors = compatible(base, read(filename));
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("V1 existing API operations and schemas are compatible with base");
  }
}
