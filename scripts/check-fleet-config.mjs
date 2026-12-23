#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { validateFleetConfig, nextFleetRevision } from "../fleet-config.mjs";

const repoRoot = new URL("..", import.meta.url);
async function readJSON(name) {
  const text = await readFile(new URL(name, repoRoot), "utf8");
  try { return JSON.parse(text); }
  catch { throw new Error(`${name}: invalid JSON`); }
}

// The legacy flip-plane editor retired with GridStack in P3 (JOED-23); the
// rebuilt Settings screen (P5) is checked by check-joe-ui, test/settings-model.mjs
// and scripts/browser-p5.mjs. The schema, example, propagate contract and docs
// stay checked here.
const [packageJson, schema, actionSchema, example, secretsDoc, humanDoc, scatterMap] = await Promise.all([
  readJSON("package.json"),
  readJSON("public/joe/fleet-config.schema.json"),
  readJSON("public/joe/fleet-config-actions.schema.json"),
  readJSON("public/joe/fleet-config.example.json"),
  readFile(new URL("docs/joe-fleet-config-secrets.md", repoRoot), "utf8"),
  readFile(new URL("docs/fleet-config-human.md", repoRoot), "utf8"),
  readFile(new URL("docs/fleet-config-scatter-map.md", repoRoot), "utf8"),
]);

function required(condition, message) {
  if (!condition) throw new Error(message);
}

required(typeof packageJson?.version === "string" && packageJson.version.trim(), "package.json must provide a version");
required(schema?.$id && schema.properties?.mode?.const === "paper" && Array.isArray(schema.required) && schema.required.includes("mode"), "Fleet Config schema must be paper-only");
required(schema.required.includes("secretSlots") && schema.properties?.secretSlots, "Fleet Config schema must define secret slots");
required(actionSchema?.properties?.schema?.const === "inspr.joe.fleet-config.actions.v1", "Fleet action-log schema id is invalid");
const entries = actionSchema.properties.entries;
required(Array.isArray(actionSchema.required) && actionSchema.required.includes("entries") && actionSchema.required.includes("schema") &&
  entries?.type === "array" && entries.maxItems === 200 && entries.items?.$ref === "#/$defs/action", "Fleet action log must be bounded and validate each action");
const action = actionSchema.$defs?.action;
required(action?.additionalProperties === false && Array.isArray(action.required) &&
  ["changedKeys", "outcome"].every(key => action.required.includes(key) && action.properties?.[key]),
  "Fleet action schema must require redacted changed keys and outcomes");
const validated = validateFleetConfig(example);
required(validated.ok, `Fleet Config example is invalid: ${validated.errors.join("; ")}`);
required(example.rev === "fc-000000" && nextFleetRevision(example.rev) === "fc-000001", "Fleet Config revision fixture is invalid");
required(example.mode === "paper", "Fleet Config example must remain paper-only");
required(!/(?:password|apiKey|tokenValue|secretValue)/i.test(JSON.stringify(example)), "Fleet Config example contains a plaintext-secret field");
required(Array.isArray(example.secretSlots?.agenix) && example.secretSlots.agenix.every((ref) => typeof ref === "string"), "example secret slots must be reference names");
required(schema.properties?.secretSlots?.description && /plaintext/i.test(schema.properties.secretSlots.description), "schema must forbid plaintext credentials on secret slots");
required(/Plaintext policy vs AGE secrets/.test(secretsDoc) && /Janus\/agenix ops/.test(secretsDoc), "secrets doc must explain AGE vs plaintext and point at ops");
required(/click \*\*Fleet Config\*\*/.test(humanDoc) && /\*\*Propagate\*\*/.test(humanDoc), "human Fleet Config guide is incomplete");
required(/single source of truth/.test(scatterMap) && /quota-state\.json/.test(scatterMap) && /trading-team\/CONFIG\.md/.test(scatterMap) && /nixcfg/.test(scatterMap), "scatter map lacks required surfaces");

console.log(JSON.stringify({
  ok: true,
  version: packageJson.version,
  propagate: "atomic shared-file adapter",
  exampleRev: example.rev,
}, null, 2));
