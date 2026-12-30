#!/usr/bin/env node
// One browser suite at a time. Positional zones retain the full matrix;
// --full/--subset choose which complete views repeat in other zones.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createP4Views, createP4Summarizer, inZoneSubset, parseResultsGateArgs, selectP4Views, P4_DATE_PATHS } from './results-gate-plan.mjs';
import { realResultsFixtureNames } from './results-fixtures.mjs';

const script = fileURLToPath(new URL('./browser-p4.mjs', import.meta.url));

// Only the status, host zone and output directory vary between runs of
// the same mode. Always report the unfocused subset, even for focused runs.
export function planZoneRuns(zones, allViews, { only = [], deferBudget = false } = {}) {
  if (!Array.isArray(zones) || !zones.length) throw new Error('Results gate needs at least one zone');
  // Validate the inventory and focus once. Only build listings for modes
  // that will actually run. Budget deferral cannot change the static subset.
  const full = selectP4Views({ only, deferBudget }, allViews);
  const baseline = allViews.filter(inZoneSubset);
  const summarize = createP4Summarizer(allViews);
  const subset = summarize(baseline);
  const modes = new Map();
  const plan = zones.map(run => {
    if (run.mode !== 'full' && run.mode !== 'subset') throw new Error(`Unknown Results gate mode: ${run.mode}`);
    if (!modes.has(run.mode)) {
      const views = run.mode === 'full' ? full : only.length ? full.filter(inZoneSubset) : baseline;
      modes.set(run.mode, {
        summary: views === baseline ? subset : summarize(views.length === allViews.length ? allViews : views),
        listing: views.map(v => `- \`${v.name}\` — ${v.checks} checks; ${v.reason}`).join('\n'),
      });
    }
    return { ...run, ...modes.get(run.mode), status: 'not run', directory: run.timeZone.replaceAll('/', '-') };
  });
  return { plan, subset };
}

// Check only the paths this plan will publish. Inspect each directory before
// looking inside it, leaving platform aliases above the QA root alone.
function preflightReports(qaRoot, plan) {
  if (!qaRoot) throw new Error('Results gate root directory is empty');
  const root = resolve(qaRoot);
  const claimed = new Map();
  const options = { bigint: true, throwIfNoEntry: false };

  function claim(path, entry, owner) {
    // Missing zone directories have only their planned path for now.
    const key = entry ? `${entry.dev}:${entry.ino}` : path;
    if (claimed.has(key)) throw new Error(`shared with ${claimed.get(key)}`);
    claimed.set(key, owner);
  }

  function check(owner, dir) {
    let component = 'directory';
    try {
      let directory = lstatSync(dir, options);
      if (!directory && dir === root) {
        mkdirSync(dir, { recursive: true });
        directory = lstatSync(dir, { bigint: true });
      }
      if (directory && !directory.isDirectory()) throw new Error('expected a plain directory');
      claim(dir, directory, owner);
      if (!directory) return;
      accessSync(dir, constants.W_OK | constants.X_OK);

      component = 'index.md';
      const path = join(dir, component);
      const report = lstatSync(path, options);
      if (!report) return;
      if (!report.isFile() || report.nlink !== 1n) throw new Error('expected a regular file with a single link');
      claim(path, report, owner);
      accessSync(path, constants.W_OK);
    } catch (error) {
      error.message = `Results gate ${owner} ${component} in ${dir}: ${error.message}`;
      throw error;
    }
  }

  check('root', root);
  for (const run of plan) check(run.timeZone, join(root, run.directory));
}

export function runResultsGate(args, {
  env = process.env,
  qaRoot = env.JOED_QA_DIR ?? join(homedir(), '.local/share/joedesk-qa/p4'),
  spawn = spawnSync,
} = {}) {
  const zones = parseResultsGateArgs(args);
  const allViews = createP4Views(realResultsFixtureNames());
  const { plan, subset } = planZoneRuns(zones, allViews, {
    only: env.JOED_P4_ONLY ? env.JOED_P4_ONLY.split(',') : [],
    deferBudget: env.JOED_DEFER_BUDGET === '1',
  });
  preflightReports(qaRoot, plan);
  const header = `# Results gate · zone runs

${env.JOED_P4_ONLY ? 'Focused by JOED_P4_ONLY.\n' : ''}
Static subset: **${subset.views}/${allViews.length} views**, **${subset.checks}/${subset.fullChecks} checks (${(100 * subset.share).toFixed(2)}% of P4)**.
Counts describe the successful baseline plan; each zone report records actual executed checks.
Subset target: at most 25% of full P4 checks. Host-zone checks, measured screenshot variants and one representative per date code path repeat in UTC and New York.

| Date code path | Representative view |
| --- | --- |
${P4_DATE_PATHS.map(path => `| ${path.name} | \`${path.representative}\` |`).join('\n')}

| Group | Sensitive views | Independent views |
| --- | --- | --- |
${subset.groups.map(g => `| ${g.name} | ${g.sensitive} | ${g.independent} |`).join('\n')}

| Host zone | Mode | Views | Static checks | P4 share | Result | Report |
| --- | --- | --- | --- | --- | --- | --- |`;
  const details = plan.map(run => `## ${run.timeZone} · ${run.mode}\n\n${run.listing}`).join('\n\n');
  const index = () => {
    const rows = plan.map(run => `| ${run.timeZone} | ${run.mode} | ${run.summary.views} | ${run.summary.checks} | ${(100 * run.summary.share).toFixed(2)}% | ${run.status} | [zone index](${run.directory}/index.md) |`);
    writeFileSync(join(qaRoot, 'index.md'), `${header}\n${rows.join('\n')}\n\n${details}\n`);
  };
  index();
  for (const run of plan) {
    console.log(`Results gate: ${run.mode} in ${run.timeZone} (${run.summary.views} views, ${run.summary.checks} static checks, ${(100 * run.summary.share).toFixed(2)}% of P4; server, page and worker)`);
    let result;
    try {
      result = spawn(process.execPath, [script, ...(run.mode === 'subset' ? ['--zone-subset'] : [])], {
        stdio: 'inherit',
        env: { ...env, TZ: run.timeZone, JOED_QA_DIR: join(qaRoot, run.directory) },
      });
    } catch (error) {
      result = { status: 1, error };
    }
    const passed = result?.status === 0 && !result.error && !result.signal;
    run.status = passed ? 'passed' : 'failed';
    index();
    if (result?.error?.code === 'ETIMEDOUT') console.error(`Results gate: ${run.timeZone} timed out`);
    else if (result?.error) console.error(`Results gate: ${run.timeZone} failed to start: ${result.error.message}`);
    if (result?.signal) console.error(`Results gate: ${run.timeZone} terminated by ${result.signal}`);
    if (!passed) return Number.isInteger(result?.status) && result.status > 0 && result.status <= 255 ? result.status : 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runResultsGate(process.argv.slice(2));
}
