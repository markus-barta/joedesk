#!/usr/bin/env node
import { staticCheck } from "./check-static.mjs";

const { fail, parseJSON, read, verify } = staticCheck("check-fleet-config");

// The legacy flip-plane editor retired with GridStack in P3 (JOED-23); the
// rebuilt Settings screen (P5) is checked by check-joe-ui, test/settings-model.mjs
// and scripts/browser-p5.mjs. The schema, example, propagate contract and docs
// stay checked here.
const files = [
  "package.json", "public/joe/fleet-config.schema.json", "public/joe/fleet-config-actions.schema.json",
  "public/joe/fleet-config.example.json", "docs/joe-fleet-config-secrets.md", "docs/fleet-config-human.md",
  "docs/fleet-config-scatter-map.md",
];
await verify(["fleet-config.mjs", ...files]);
const [{ validateFleetConfig, nextFleetRevision, FLEET_CONFIG_SCHEMA }, texts] = await Promise.all([
  import("../fleet-config.mjs"), read(files),
]);
const [packageJson, schema, actionSchema, example, secretsDoc, humanDoc, scatterMap] =
  texts.map((text, i) => files[i].endsWith(".json") ? parseJSON(text, files[i]) : text);

function required(condition, message) {
  if (!condition) fail(message);
}

const closed = value => value?.type === "object" && value.additionalProperties === false &&
  !Object.hasOwn(value, "patternProperties") &&
  Array.isArray(value.required) && new Set(value.required).size === value.required.length &&
  value.required.every(key => typeof key === "string" && Object.hasOwn(value.properties ?? {}, key));
// A draft 2020-12 prefix would exempt the first entries from the items rule.
const bounded = (value, max) => value?.type === "array" && value.maxItems === max && !Object.hasOwn(value, "prefixItems");
const exactNames = (value, names) => Array.isArray(value) && value.length === names.length && names.every(name => value.includes(name));
const revisionPattern = "^fc-[0-9]{6}$";

required(typeof packageJson?.version === "string" && packageJson.version.trim(), "package.json must provide a version");
required(closed(schema) && schema.$id === "urn:inspr:joe:fleet-config:v1" && schema.required.includes("schema") &&
  schema.properties?.schema?.const === FLEET_CONFIG_SCHEMA && schema.properties.mode?.const === "paper" &&
  schema.required.includes("mode"), "Fleet Config schema must be paper-only");
required(schema.required.includes("rev") && schema.properties.rev?.type === "string" &&
  schema.properties.rev.pattern === revisionPattern, "Fleet Config schema must require a six-digit revision");
const slots = schema.properties.secretSlots, refs = schema.$defs?.secretRefs;
required(schema.required.includes("secretSlots") && closed(slots) && exactNames(slots.required, ["agenix", "janus"]) &&
  exactNames(Object.keys(slots.properties ?? {}), ["agenix", "janus"]) &&
  slots.required.every(name => slots.properties[name]?.$ref === "#/$defs/secretRefs") &&
  bounded(refs, 32) && refs.uniqueItems === true &&
  refs.items?.type === "string" && refs.items.minLength === 1 && refs.items.maxLength === 96 &&
  refs.items.pattern === "^[a-z][a-z0-9]*(?:[._/-][a-z0-9]+)*$",
  "Fleet Config schema must define bounded reference-only secret slots");
required(closed(actionSchema) && actionSchema.properties?.schema?.const === "inspr.joe.fleet-config.actions.v1",
  "Fleet action-log schema id is invalid");
const entries = actionSchema.properties.entries, logFields = ["schema", "entries"];
required(exactNames(actionSchema.required, logFields) && exactNames(Object.keys(actionSchema.properties), logFields) &&
  bounded(entries, 200) && entries.items?.$ref === "#/$defs/action", "Fleet action log must be bounded and validate each action");
const action = actionSchema.$defs?.action;
required(closed(action) &&
  ["changedKeys", "outcome"].every(key => action.required.includes(key) && action.properties?.[key]),
  "Fleet action schema must require redacted changed keys and outcomes");
const fields = ["id", "at", "actor", "revBefore", "revAfter", "changedKeys", "outcome", "reason"];
required(exactNames(action.required, fields) && exactNames(Object.keys(action.properties), fields),
  "Fleet action schema must require exactly the eight audit fields");
for (const key of ["revBefore", "revAfter"]) {
  const field = action.properties[key];
  required(exactNames(field?.type, ["string", "null"]) && field.pattern === revisionPattern,
    `Fleet action ${key} must allow only null or a six-digit revision`);
}
const { id, at, actor, reason, changedKeys: keys } = action.properties;
required(id?.type === "string" && id.pattern === "^fa-[0-9]+-[a-f0-9]{8}$" &&
  at?.type === "string" && at.format === "date-time" &&
  actor?.type === "string" && actor.pattern === "^[A-Za-z0-9][A-Za-z0-9@._+\\-]{0,159}$",
  "Fleet action id, timestamp and actor must be constrained");
required(exactNames(reason?.enum, [
  "write_started", "propagated", "origin_rejected", "content_type_rejected", "body_too_large", "body_rejected",
  "json_rejected", "envelope_rejected", "config_unavailable", "revision_conflict", "schema_rejected",
  "read_only_tools", "read_only_secret_slots", "no_changes", "store_failed",
]), "Fleet action reasons are invalid");
const names = keys.items?.enum;
required(bounded(keys, 24) && keys.uniqueItems === true && keys.items?.type === "string" &&
  Array.isArray(names) && names.every(name => typeof name === "string" && name.length && name.trim() === name) &&
  new Set(names).size === names.length &&
  exactNames(names, [
    "mode", "quota.grok.reservePct", "quota.codex.reservePct", "quota.behavior.green", "quota.behavior.amber",
    "quota.behavior.red", "desks.maxBusyDesks", "desks.stage0.capEur", "desks.keep", "cadence.timeZone",
    "cadence.usOpenArm", "cadence.deskWatch", "cadence.darwin", "cadence.quotaGovernor", "cadence.wakeWindows",
    "amy.routines.morning", "amy.routines.review", "amy.routines.close", "mac.shared.configPath", "mac.shared.docsPath",
    "mac.knobs.syncMode", "tools.[read-only]", "secretSlots.[redacted]",
  ]),
  "Fleet action changed keys must be bounded, unique and redacted");
required(exactNames(action.properties.outcome.enum, ["pending", "success", "failure"]), "Fleet action outcomes are invalid");
const validated = validateFleetConfig(example);
required(typeof validated?.ok === "boolean" && Array.isArray(validated.errors) && validated.ok === (validated.errors.length === 0),
  "Fleet Config validator must return a boolean ok consistent with its errors array");
if (!validated.ok) fail(`Fleet Config example is invalid: ${validated.errors.join("; ")}`);
required(exactNames(schema.required, Object.keys(example)) && exactNames(Object.keys(schema.properties), Object.keys(example)),
  "Fleet Config schema must require exactly the example fields");
required(example.rev === "fc-000000" && nextFleetRevision(example.rev) === "fc-000001", "Fleet Config revision fixture is invalid");
required(nextFleetRevision("fc-999998") === "fc-999999", "Fleet Config must reach its final revision");
for (const rev of ["fc-999999", "fc-00001", "fc-1000000"]) {
  let rejected = false;
  try { nextFleetRevision(rev); } catch { rejected = true; }
  required(rejected, `Fleet Config must reject advancing revision ${rev}`);
}
required(example.mode === "paper", "Fleet Config example must remain paper-only");
required(!/(?:password|apiKey|tokenValue|secretValue)/i.test(JSON.stringify(example)), "Fleet Config example contains a plaintext-secret field");
required(slots.required.every(name => Array.isArray(example.secretSlots?.[name]) &&
  example.secretSlots[name].every(ref => typeof ref === "string")), "example secret slots must be reference names");
required(typeof slots.description === "string" && /plaintext/i.test(slots.description), "schema must forbid plaintext credentials on secret slots");
required(/Plaintext policy vs AGE secrets/.test(secretsDoc) && /Janus\/agenix ops/.test(secretsDoc), "secrets doc must explain AGE vs plaintext and point at ops");
required(/click \*\*Fleet Config\*\*/.test(humanDoc) && /\*\*Propagate\*\*/.test(humanDoc), "human Fleet Config guide is incomplete");
required(/single source of truth/.test(scatterMap) && /quota-state\.json/.test(scatterMap) && /trading-team\/CONFIG\.md/.test(scatterMap) && /nixcfg/.test(scatterMap), "scatter map lacks required surfaces");

console.log(JSON.stringify({
  ok: true,
  version: packageJson.version,
  propagate: "atomic shared-file adapter",
  exampleRev: example.rev,
}, null, 2));
