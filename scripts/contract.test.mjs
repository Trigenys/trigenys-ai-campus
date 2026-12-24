import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {compatible} from "./contract-compat.mjs";

const load = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const spec = load("../contracts/openapi.v1.json");
const fixtures = load("../contracts/fixtures/v1.json");
const schemas = spec.components.schemas;
const registry = "urn:trigenys:campus:contract:v1";
const ajv = new Ajv2020({strict: true, allErrors: true, allowUnionTypes: true});
addFormats(ajv);

// OpenAPI's component pointers are translated into standard JSON Schema $defs.
// No custom validation of JSON Schema semantics is attempted.
function resolveRefs(v) {
  if (Array.isArray(v)) return v.map(resolveRefs);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k,x]) =>
    [k, k === "$ref" && typeof x === "string" && x.startsWith("#/components/schemas/")
      ? registry + "#/$defs/" + x.slice("#/components/schemas/".length) : resolveRefs(x)]));
}
ajv.addSchema({$id: registry, $schema:"https://json-schema.org/draft/2020-12/schema", $defs:resolveRefs(schemas)});
const schemaFor = name => ({$ref:"#/components/schemas/" + name});
function validator(schema) {
  return ajv.compile(resolveRefs(schema));
}
function validates(schema, value, context) {
  const check = validator(schema);
  assert.equal(check(value), true, context + ": " + ajv.errorsText(check.errors));
}
function rejects(name, value) {
  const check=validator(schemaFor(name));
  assert.equal(check(value), false, name + " must reject malformed fixture");
}
function checkSse(frame) {
  // Contract SSE events are one JSON data line and end with a blank line.
  const lines=frame.trimEnd().split("\n");
  assert.match(frame, /\n\n$/);
  assert.equal(lines.length,3);
  assert.equal(lines[1],"event: campus.event");
  assert.ok(lines[2].startsWith("data: "));
  const event=JSON.parse(lines[2].slice(6));
  validates(schemaFor("Event"),event,"SSE data");
  assert.equal(lines[0],"id: "+event.seq);
}

test("every component schema has a valid synthetic fixture", () => {
  assert.equal(fixtures.mode,"fixture-only");
  assert.deepEqual(Object.keys(fixtures.schemas).sort(),Object.keys(schemas).sort());
  for (const [name,data] of Object.entries(fixtures.schemas)) {
    validates(schemaFor(name),data,name);
  }
});
test("every operation is uniquely identified and fixture-covered", () => {
  const operationIds = new Set();
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      assert.ok(op.operationId, path);
      assert.equal(operationIds.has(op.operationId),false,op.operationId);
      operationIds.add(op.operationId);
      const declared = (op.parameters ?? []).filter(p=>p.in==="path");
      assert.deepEqual(declared.map(p=>p.name).sort(),[...path.matchAll(/\{([^}]+)\}/g)].map(m=>m[1]).sort());
      assert.ok(declared.every(p=>p.required));
      assert.ok(!(op.parameters ?? []).some(p=>p.in==="query" && /token|secret|credential/i.test(p.name)));
      assert.ok(op.responses["401"] && op.responses["403"]);
      const fixture=fixtures.operations[op.operationId];
      assert.ok(fixture,op.operationId);
      if (method === "post") {
        const key=op.parameters.find(p=>p.in==="header" && p.name.toLowerCase()==="idempotency-key");
        assert.ok(key?.required,op.operationId + " idempotency");
        assert.ok(op.requestBody?.required,op.operationId + " body");
        validates(op.requestBody.content["application/json"].schema,fixture.request,op.operationId+" request");
      } else {
        assert.equal("request" in fixture,false);
      }
      const response=op.responses[fixture.status];
      assert.match(fixture.status,/^2\d\d$/);
      assert.ok(response,op.operationId);
      if (response.content?.["application/json"]) {
        validates(response.content["application/json"].schema,fixture.response,op.operationId+" response");
      } else {
        assert.equal(op.operationId,"streamEvents");
        checkSse(fixture.response);
        checkSse(response.content["text/event-stream"].example);
        assert.ok(op.responses["410"],"cursor expiry requires snapshot reset");
      }
      for (const [code, error] of Object.entries(op.responses)) {
        if (/^[45]/.test(code)) validates(error.content["application/json"].schema,fixtures.schemas.Error,op.operationId+" "+code);
      }
    }
  }
  assert.deepEqual([...operationIds].sort(),Object.keys(fixtures.operations).sort());
});
test("commands reject malformed or forged fields", () => {
  const f=fixtures.schemas;
  rejects("CreateMission",{...f.CreateMission,roomId:"invalid"});
  rejects("CreateMission",{...f.CreateMission,actorId:f.Project.id});
  rejects("Decision",{...f.Decision,expectedVersion:0});
  rejects("Decision",{...f.Decision,decision:"approved"});
  rejects("Decision",{...f.Decision,role:"operator"});
  rejects("Lease",{...f.Lease,fence:9007199254740992});
  rejects("SubmitResult",{...f.SubmitResult,fence:"-1"});
  rejects("SubmitReview",{...f.SubmitReview,verdict:"accept"});
  rejects("Agent",{...f.Agent,lastSeenAt:"yesterday"});
  rejects("Event",{...f.Event,seq:42});
  rejects("Event",{...f.Event,schemaVersion:2});
  rejects("ArtifactRef",{...f.ArtifactRef,digest:"not-a-hash"});
  rejects("Usage",{...f.Usage,unknownCount:-1});
});
test("compatibility gate rejects changed wire shapes and allows documentation or additive operations", () => {
  const altered=structuredClone(spec);
  altered.info.description="Updated documentation";
  altered.paths["/api/v1/projects"].get.description="Clarified";
  assert.deepEqual(compatible(spec,altered),[]);
  altered.paths["/api/v1/future"]={get:{operationId:"future"}};
  assert.deepEqual(compatible(spec,altered),[]);
  delete altered.paths["/api/v1/projects"].post;
  assert.ok(compatible(spec,altered).some(e=>e.startsWith("POST /api/v1/projects")));
  const modified=structuredClone(spec);
  modified.components.schemas.Mission.properties.version.minimum=0;
  assert.ok(compatible(spec,modified).includes("schemas.Mission changed or removed"));
  const weaker=structuredClone(spec);
  weaker.security=[];
  assert.ok(compatible(spec,weaker).includes("global security changed or removed"));
  const property=structuredClone(spec);
  property.components.schemas.Project.properties.description={type:"string"};
  assert.ok(compatible(spec,property).includes("schemas.Project changed or removed"));
});
