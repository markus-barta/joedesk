import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { join } from 'node:path';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { scratch, discard } from '../scripts/browser/scratch.mjs';
import { closeBrowserProcess } from '../scripts/browser/cdp.mjs';
import { parseVersion, reserveVersion, compareReleases } from '../release/versioning.mjs';
import { backupStore, restoreStore, migrateToV2, verifyBackup } from '../release/data-migration.mjs';
import { createReadModel } from '../server/read-model.mjs';
import { historyEnvelope, measureHistory } from '../server/history.mjs';
import { ACCOUNT_HISTORY_CAP, ACCOUNT_CLOSES_CAP } from '../server/account-history.mjs';
import { createBoardSettingsStore } from '../server/board-settings.mjs';
import { healthProjection } from '../server/health.mjs';
import { atomicWrite } from '../server/storage.mjs';
import { createJoeServer } from '../server.mjs';
import { smokeRelease, PROTECTED_READS, APP_ORIGIN_HEADER } from '../scripts/smoke-release.mjs';
import { checkRelease } from '../scripts/check-release.mjs';
import { validateContract, CONTRACTS } from '../contracts/index.mjs';

const read = file => JSON.parse(fs.readFileSync(new URL('../' + file, import.meta.url)));
const samples = read('fixtures/valid.json'), active = read('release.json'), prep = read('release/preparation.json');
const NOW = samples.data.receivedAt;
const OLD_FLEET_AGE_SECONDS = 4087950;
const ingress = () => { const v = structuredClone(samples.data); delete v.receivedAt; return v; };
const oldRelease = prep.previous_release, next = prep.reservation;
const lastDeployed = prep.last_deployed_release;
const legacyDeployed = { product: active.product, version_scheme: prep.anchor.legacy_scheme,
  version: prep.anchor.last_legacy_version, release_channel: active.release_channel, release_sequence: prep.anchor.last_legacy_sequence };
const audit = { schema: 'inspr.joe.fleet-config.actions.v1', entries: [
  { id: 'fa-123456-1234abcd', at: NOW, actor: 'fixture', revBefore: 'fc-000001', revAfter: 'fc-000002', changedKeys: ['desks.maxBusyDesks'], outcome: 'success', reason: 'propagated' },
  { id: 'fa-123457-1234abce', at: NOW, actor: 'fixture', revBefore: 'fc-000002', revAfter: null, changedKeys: [], outcome: 'failure', reason: 'revision_conflict' },
  { id: 'fa-123458-1234abcf', at: NOW, actor: 'fixture', revBefore: null, revAfter: null, changedKeys: [], outcome: 'pending', reason: 'write_started' },
] };
function temporary(t) { const dir = scratch('joed-p6-test-'); t.after(() => discard(dir, 'release test')); return dir; }
async function listen(t, server) {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  return `http://127.0.0.1:${server.address().port}/joe/`;
}

function browserProcess() {
  return Object.assign(new EventEmitter(), {
    exitCode: null, signalCode: null, signals: [],
    kill(signal) { this.signals.push(signal); return true; },
    exit(code = 0, signal = null) { this.exitCode = code; this.signalCode = signal; this.emit('exit', code, signal); },
  });
}
test('browser teardown: close acknowledgement does not permit profile cleanup before exit', async () => {
  const proc = browserProcess();
  let requested = false, cleaned = false;
  const closing = closeBrowserProcess(proc, async () => { requested = true; }).then(() => { cleaned = true; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requested, true);
    assert.equal(cleaned, false, 'Chrome can still be writing after acknowledging Browser.close');
  } finally { proc.exit(); }
  await closing;
  assert.equal(cleaned, true);
  assert.deepEqual(proc.signals, [], 'graceful exit needs no signal');
  assert.equal(proc.listenerCount('exit'), 0);
});
test('browser teardown: exit succeeds even if the CDP close reply never arrives', async () => {
  const proc = browserProcess();
  await closeBrowserProcess(proc, () => { queueMicrotask(() => proc.exit()); return new Promise(() => {}); });
  assert.deepEqual(proc.signals, []);
  for (const [code, signal] of [[0, null], [null, 'SIGTERM']]) {
    const gone = browserProcess(); gone.exit(code, signal);
    await closeBrowserProcess(gone, () => assert.fail('already exited'));
    assert.deepEqual(gone.signals, []);
  }
});
test('browser teardown: signal fallbacks still wait for exit; a stuck process retains its profile', async () => {
  for (const exitOn of ['SIGTERM', 'SIGKILL', null]) {
    const proc = browserProcess();
    proc.kill = signal => {
      proc.signals.push(signal);
      if (signal === exitOn) setImmediate(() => proc.exit(null, signal));
      return true;
    };
    let cleaned = false;
    const closing = closeBrowserProcess(proc, () => Promise.reject(new Error('CDP disconnected')), 10)
      .then(() => { assert.notEqual(proc.signalCode, null); cleaned = true; });
    if (exitOn) {
      await closing;
      assert.equal(cleaned, true);
    } else {
      await assert.rejects(closing, /Browser did not exit; profile retained/);
      assert.equal(cleaned, false);
    }
    assert.deepEqual(proc.signals, exitOn === 'SIGTERM' ? ['SIGTERM'] : ['SIGTERM', 'SIGKILL']);
    assert.equal(proc.listenerCount('exit'), 0);
  }
});

test('P6 version: explicit schemes, real UTC dates, no suffixes or 32-bit assumptions', () => {
  for (const version of ['280229120000.0.0', '991231235959.0.0', next.version]) {
    for (const version_scheme of ['inspr-calver-3', 'inspr-calendar-v2']) assert.equal(parseVersion({ version_scheme, version }).version, version);
    assert.ok(BigInt(version.split('.')[0]) > 2147483647n);
  }
  for (const version of ['260229120000.0.0', '260431120000.0.0', '260909240000.0.0', '260909116000.0.0', '090909113550.0.0', '20261016120000.0.0', '2610161200.0.0', '261016120000', '261016120000.1.0', '261016120000.0.1', '261016120000.0.0-rc1', '261016120000.0.0+abc', '26.10.16', '5.21.0']) {
    assert.throws(() => parseVersion({ version_scheme: 'inspr-calver-3', version }), undefined, version);
  }
  for (const version_scheme of [undefined, '', 'semver?', 'INSPR-CalVer3']) assert.throws(() => parseVersion({ version_scheme, version: next.version }));
  assert.equal(parseVersion(active).version, active.version);
  assert.equal(parseVersion({ version_scheme: 'legacy', version: '0.8.0' }).utc, null);
  assert.equal(parseVersion({ version_scheme: 'inspr-calendar-v1', version: '26.09.09.11.35.50' }).utc, '2026-09-09T11:35:50.000Z');
});
test('P6 reservation: one UTC second, no collisions, continued sequence, mixed-era anchor', () => {
  const reserved = reserveVersion(oldRelease, next.reserved_at);
  for (const key of Object.keys(reserved)) assert.equal(reserved[key], next[key]);
  assert.equal(compareReleases(oldRelease, next, prep.anchor), -1);
  assert.equal(compareReleases(next, oldRelease, prep.anchor), 1);
  assert.equal(compareReleases(oldRelease, next), -1, 'calendar successors share a coordinate space');
  assert.equal(compareReleases(lastDeployed, next, prep.anchor), -1);
  assert.throws(() => compareReleases(legacyDeployed, next), /anchor/);
  assert.throws(() => compareReleases(legacyDeployed, next, { ...prep.anchor, first_calendar_version: '260229120000.0.0' }), /calendar_date/);
  assert.throws(() => compareReleases({ ...oldRelease, version: '0.9.0', version_scheme: 'legacy' }, next, prep.anchor));
  assert.throws(() => compareReleases(legacyDeployed, { ...next, release_sequence: 23 }, prep.anchor));
  assert.throws(() => compareReleases(oldRelease, { ...next, release_channel: 'other' }, prep.anchor));
  for (const previous of [next, { ...next, version_scheme: 'inspr-calendar-v2' }]) assert.throws(() => reserveVersion(previous, next.reserved_at), /not_later/);
  assert.throws(() => reserveVersion(oldRelease, '2026-10-16T15:12:18+00:00'));
  assert.throws(() => reserveVersion(oldRelease, '2026-02-30T00:00:00Z'));
  const laterUTC = new Date(Date.parse(next.reserved_at) + 1000).toISOString().replace('.000Z', 'Z');
  const later = reserveVersion({ ...next, version_scheme: 'inspr-calendar-v2' }, laterUTC);
  assert.equal(later.version_scheme, 'inspr-calver-3'); assert.equal(later.release_sequence, next.release_sequence + 1);
});
test('release 112: closure names the active candidate version', () => {
  assert.equal(read('release/closure.json').candidate_version, active.version);
});
test('release 112: sequence 112 follows deployed 111 and preserves About history', () => {
  assert.equal(prep.ticket, null, 'no release-112 ticket is recorded; feature and integration PR numbers are not release tickets');
  assert.equal(next.release_sequence, 112);
  assert.equal(active.status, 'candidate');
  assert.equal(active.note, "Release 112: Show observed date ranges for Curve changes across missing dates (r193-c) (#682). Reuse retained JSON for unchanged signed-out Node preview trees (r194-a) (#686). Run the 15 missing navigation tests in package CI (r194-b) (#687). Show which paper trades count toward each desk’s win rate (r194-c) (#688). Run 15 existing navigation, System and Account start tests in the Settings entry (r195-c) (#689). Validate P3–P5 worker checks before compacting passes (r195-b) (#690). Walk mixed preview selector lists once per subtree (r195-a) (#691). The contract set is unchanged.");
  assert.deepEqual(oldRelease, {
    product: 'JoeDesk', version_scheme: 'inspr-calver-3', version: '270102122417.0.0',
    release_channel: 'stable', release_sequence: 111, status: 'published-candidate',
    source_branch: 'main', source_commit: '9875185bb0ea2045f8c41dfbc170e4bd8f7ea478',
    release_set_ticket: null, disposition: 'deployed', deployed: true,
    note: 'live on csb0 since 2027-01-02 14:23 Europe/Vienna; /joe/healthz verified; no adoption record in this repository',
  });
  // Sequence 46 stays adopted; its supplied record is kept byte for byte.
  const adoption = read('adoption/261111154448.0.0.json');
  assert.equal(fs.existsSync(new URL('../adoption/261031052151.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261119221928.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261208140953.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261209003050.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261209142652.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261209215452.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261210192410.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261211103635.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261212040337.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261212190328.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261213080134.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261213152118.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261213220421.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261214071025.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261215112047.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261215163345.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261216032215.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261216102805.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261216172247.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261217032824.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261217102040.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261217135658.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261217172825.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261217222823.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261218031828.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261218074104.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261218113405.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261218154345.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261218211634.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261219032050.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261219092917.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261219152704.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261220084908.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261220144810.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261221022505.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261221211913.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261222092530.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261223102446.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261223205457.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261224002700.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261224070413.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261224111726.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261225011941.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261225052729.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261225074838.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261225091454.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261226111241.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261228085508.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261229022543.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261229100556.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261229204934.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261230084158.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261230141016.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261230191424.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261231013149.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261231095647.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261231134439.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261231164327.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261231185646.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/261231224818.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/270101075441.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/270101134117.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/270101180929.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/270102064726.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/270102092053.0.0.json', import.meta.url)), false);
  assert.equal(fs.existsSync(new URL('../adoption/270102122417.0.0.json', import.meta.url)), false);
  assert.equal(adoption.version, '261111154448.0.0');
  assert.equal(adoption.release_sequence, 46);
  assert.equal(adoption.source.commit, '6d5d25708206abeb0e4cb1e9bade7c11ed6f51b7');
  assert.equal(adoption.deployment.deployed_at, '2026-11-12T10:28:41Z');
  assert.equal(adoption.adopted_at, '2026-11-12T10:30:54Z');
  assert.deepEqual(prep.anchor, { legacy_scheme: 'calendar', last_legacy_version: '26.09.21.12.00',
    last_legacy_sequence: 23, first_calendar_version: '261016151218.0.0', first_calendar_sequence: 24 });
  assert.equal(lastDeployed.version, '270102122417.0.0');
  assert.equal(lastDeployed.release_sequence, 111);
  assert.equal(lastDeployed.note, 'live on csb0 since 2027-01-02 14:23 Europe/Vienna; /joe/healthz verified; no adoption record in this repository');
  const releaseContracts = read('release/contracts.json');
  assert.equal(releaseContracts.manifest_revision, 12);
  assert.equal(releaseContracts.contract_set_sha256, 'abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f');
  for (const participant of ['pusher', 'executor', 'producer']) {
    const record = releaseContracts.participants[participant];
    assert.equal(record.required_contract_set_sha256, releaseContracts.contract_set_sha256);
    assert.match(record.status, /revision 12/);
    assert.match(record.status, /rev-12 sign-off/);
    assert.doesNotMatch(record.status, /revision 11|rev-11/);
  }
  const versionSource = fs.readFileSync(new URL('../public/joe/joe-version.js', import.meta.url), 'utf8');
  const ui = new Function('window', `${versionSource}; return window.JoeVersion;`)({});
  assert.equal(ui.APP_VERSION, active.version);
  assert.equal(ui.RELEASE_SEQUENCE, next.release_sequence);
  assert.equal(ui.VERSION_HISTORY[0].version, active.version);
  assert.equal(ui.VERSION_HISTORY[0].date, next.reserved_at.slice(0, 10));
  assert.deepEqual(ui.VERSION_HISTORY[0].changes, [
    active.note,
  ]);
  assert.deepEqual(ui.VERSION_HISTORY[1], {
    version: oldRelease.version, versionScheme: 'inspr-calver-3', date: '2027-01-02',
    title: "Release 111 · #683, #679, #681",
    changes: ["Release 111: Show last-known board values calmly while the broker is off for nights and weekends (#683). Run History health clock and Results store ambiguity checks in package CI (r193-b) (#679). Reuse exact opening tags in the Node preview DOM (r193-a) (#681). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[2], {
    version: '270102092053.0.0', versionScheme: 'inspr-calver-3', date: '2027-01-02',
    title: "Release 110 · #676, #674, #675",
    changes: ["Release 110: Show which paper trade wins stayed profitable after fees (r192-c) (#676). Run all 22 browser selection checks and catch workflow renames (r192-b) (#674). Speed up element construction in the Node preview (r192-a) (#675). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[3], {
    version: '270102064726.0.0', versionScheme: 'inspr-calver-3', date: '2027-01-02',
    title: "Release 109 · #670, #671, #667, #672",
    changes: ["Release 109: Reuse plain attribute pairs in Node preview captures (r191-a) (#670). Run 27 Board, term focus and Results regressions in package CI (r191-b) (#671). Show Max drawdown and Biggest drop intervals in Account (r190-c) (#667). Date and validate state starts on expanded Desk cards (r191-c) (#672). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[4], {
    version: '270101180929.0.0', versionScheme: 'inspr-calver-3', date: '2027-01-01',
    title: "Release 108 · #661, #662, #663, #665, #666",
    changes: ["Release 108: Parse the signed-out Node preview shell once per isolate (r189-a) (#661). Restore 35 signed-out harness checks to package CI (r189-b) (#662). Filter Desk changes by Vienna date in Results → Curve (r189-c) (#663). Run 42 Settings sweep, scheduling and report checks in package CI (r190-b) (#665). Speed up P4 Results period-hint checks (r190-a) (#666). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[5], {
    version: '270101134117.0.0', versionScheme: 'inspr-calver-3', date: '2027-01-01',
    title: "Release 107 · #653, #654, #655, #656, #657, #658",
    changes: ["Release 107: Retry only the P3 signed-out readiness read after navigation (r187-a) (#653). Run 16 Desk and Account Node tests in package CI (r187-b) (#654). Explain daily gaps in a paper Account companion (r187-c) (#655). Index only the eight retained classes in signed-out Node snapshots (r188-a) (#656). Restore 45 signed-out paper display checks in package CI (r188-b) (#657). Show Vienna years in multi-year paper trade reports (r188-c) (#658). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[6], {
    version: '270101075441.0.0', versionScheme: 'inspr-calver-3', date: '2027-01-01',
    title: "Release 106 · #648, #649, #650",
    changes: ["Release 106: Run 26 existing Summary and Curve checks in package CI (r186-a) (#648). Reject stale P5 phone header crops and restore package checks (r186-b) (#649). Explain why the calendar shows +€8 on a −€3 day in Results (r186-c) (#650). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[7], {
    version: '261231224818.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-31',
    title: "Release 105 · #643, #645, #644",
    changes: ["Release 105: Keep fee rows and pager focus visible in Results (r185-a) (#643). Keep Results → Curve Controls readable near the header (r185-b) (#645). Collapse the counted setting reference in System → Where this is defined (r185-c) (#644). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[8], {
    version: '261231185646.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-31',
    title: "Release 104 · #640, #638, #639",
    changes: ["Release 104: Show the Vienna window on Results → Curve and lighten hidden desk samples (r184-a) (#640). Find a symbol across Results fee pages in the existing order (r184-b) (#638). Keep the current System setting visible and cover phone Sections corners (r184-c) (#639). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[9], {
    version: '261231164327.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-31',
    title: "Release 103 · #634, #633, #635",
    changes: ["Release 103: Polish wrapping and keyboard focus for paper Desk shortcuts (r183-a) (#634). Add Today to the paper Results calendar and steady date errors (r183-b) (#633). Filter the read-only System change log by setting name (r183-c) (#635). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[10], {
    version: '261231134439.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-31',
    title: "Release 102 · #628, #629, #630",
    changes: ["Release 102: Separate record coverage from update age in Settings (r182-c) (#628). Put the plot and dates first on Results → Curve (r182-b) (#629). Simplify paper Board status details and add Close (r182-a) (#630). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[11], {
    version: '261231095647.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-31',
    title: "Release 101 · #617, #619, #620, #621, #622, #623, #624",
    changes: ["Release 101: Explain how ALP can be the best trade and worst symbol in Results (r179-c) (#617). Jump from expanded Desk guidance to the matching paper position (r180-a) (#619). Make Curve legend swatches accessible line toggles (r180-b) (#620). Make Settings and System section links usable on phones and short desktops (r180-c) (#621). Search all recorded Desk changes in Results → Curve (r181-c) (#622). Add Latest to the paper account chart without resetting zoom (r181-b) (#623). Jump to a Vienna date from Results → Summary (r181-a) (#624). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[12], {
    version: '261231013149.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-31',
    title: "Release 100 · #608, #609, #610, #612, #613, #614, #615, #616",
    changes: ["Release 100: Run 102 signed-out feed and recovery tests in Desk package CI (r177-b) (#608). Catch silent History and Results worker copies in package CI (r177-a) (#609). Explain paper Desk exposure and the one-cent warning offline (r177-c) (#610). Guard paper Desk Positions refreshes in package CI (r178-b) (#612). Compare paper desks with offline Results Curve links (r178-c) (#613). Catch silent History and Results workers before the page fallback (r178-a) (#614). Restore 49 Desk and browser helper tests to package CI (r179-a) (#615). Reject P3 Curve changes that conflict with plotted amounts (r179-b) (#616). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[13], {
    version: '261230191424.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-30',
    title: "Release 99 · #599, #598, #600, #602, #603, #604, #605, #606, #607",
    changes: ["Release 99: Catch broken paper dashboard startup tags in package CI (r174-a) (#599). Run 48 paper Settings regressions in package CI (r174-b) (#598). Add offline Curve keyboard practice for the paper dashboard (r174-c) (#600). Run 42 offline dashboard reader tests in package CI (r175-b) (#602). Catch broken browser imports in the package job (r175-a) (#603). Explain Account’s three drops in an offline example (r175-c) (#604). Exercise 12 Desk concentration and position cache regressions in package CI (r176-b) (#605). Check Appearance palettes and recover five package UI tests (r176-a) (#606). Explain Week totals across months in an offline Results example (r176-c) (#607). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[14], {
    version: '261230141016.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-30',
    title: "Release 98 · #588, #589, #590, #592, #593, #594, #595, #596, #597",
    changes: ["Release 98: Reject invalid P3, P4 and P5 check rows before merging reports (r171-b) (#588). Check Results report destinations before launching P4 zones (r171-a) (#589). Explain fresh checks and incomplete records in an offline paper guide (r171-c) (#590). Restore 50 Account chart and daily summary tests to package CI (r172-b) (#592). Catch syntax errors in CI browser entry points during static checks (r172-a) (#593). Add a local bookmark finder for the paper dashboard (r172-c) (#594). Retry signed-out readiness reads across reloads (r173-a) (#595). Check dashboard IDs and references during UI preflight (r173-b) (#596). Explain why Curve can show +€110 and +€10 for the same desk (r173-c) (#597). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[15], {
    version: '261230084158.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-30',
    title: "Release 97 · #576, #580, #581, #582, #583, #584, #585, #586",
    changes: ["Release 97: Offer the primary HTTPS board first on the privacy card (r168-c) (#576). Restore 34 paper Desk regressions to package CI (r169-b) (#580). Reject inherited filters and deferred budgets before the browser lock (r169-a) (#581). Add offline Vienna date shortcuts for paper Results (r169-c) (#582). Restore 51 paper Results → Curve regressions to package CI (r170-b) (#583). Reject incomplete signed-out subsets before browser workers start (r170-a) (#584). Explain Vienna and New York reporting dates with an offline clock comparison (r170-c) (#585). Publish verified JoeDesk release images to GHCR (#586). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[16], {
    version: '261229204934.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-29',
    title: "Release 96 · #560, #561, #556, #559, #565, #563, #564, #568, #571, #567, #569, #573, #572, #577, #575",
    changes: ["Release 96: Resume every request paused by the P3 slow History check (r164-b) (#560). Skip the duplicate paint wait in frozen CI previews (r164-a) (#561). Reject stored Account starts that lose a cent on read (r163-c) (#556). Reject duplicate fields in stored History continuity (r164-c) (#559). Clarify paper Account start review errors on phone and desktop (r165-c) (#565). P5 reports stalled layout frames at its two-second deadline (r165-a) (#563). Catch hidden and unstyled fleet controls in P5 Settings and System (r165-b) (#564). Reject mismatched synthetic preview evidence (r166-b) (#568). Run 46 paper Results regressions in package CI (r167-b) (#571). Speed up strict History continuity timestamp validation (r166-a) (#567). Reject duplicate JSON members in saved paper Results (r166-c) (#569). Reuse known schema paths in the Results anonymizer (r167-a) (#573). Align public History health with the Settings receipt clock check (r167-c) (#572). Reuse the viewport for visible P5 desktop System screenshots (r168-a) (#577). Run 13 capture and cleanup regressions in package CI (r168-b) (#575). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[17], {
    version: '261229100556.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-29',
    title: "Release 95 · #546, #547, #548, #550, #551, #552, #554, #555",
    changes: ["Release 95: Enforce the two-second browser quiet-wait lock deadline (r161-b) (#546). Speed up Vienna day keys in the shared Results contract (r161-a) (#547). Withhold History points beyond the receipt clock tolerance (r161-c) (#548). Repair Phase B and run 56 browser harness tests in package CI (r162-b) (#550). Reuse short Account row sizes on the first append after open (r162-a) (#551). Refresh Account start in other visible paper board windows (r162-c) (#552). Balance full P4 Results across three browsers (r163-a) (#554). Catch lost or duplicated P3 Board widths in full and PR sweeps (r163-b) (#555). The contract set hash changed at revision 12. Producer payloads are unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[18], {
    version: '261229022543.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-29',
    title: "Release 94 · #503, #506, #505, #510, #512, #511, #515, #514, #516, #518, #519, #520, #523, #527, #528, #522, #524, #526, #529, #530, #531, #535, #533, #534, #539, #537, #538, #541, #542, #543",
    changes: ["Release 94: Keep Vienna labels visible when panning five-minute Account charts (r150-c) (#503). Reuse repeated basis and equity values in History columns (r151-a) (#506). Disclose incomplete paper Results in Settings (r151-c) (#505). Show Board and Results timings and applied limits in CI attempt logs (r152-b) (#510). Speed up the Desk M5 status width test (r152-a) (#512). Distinguish Vienna’s repeated hour in full paper dashboard timestamps (r152-c) (#511). Fail P3 when fitting PAPER hides a required header control (r153-b) (#515). Keep Curve coverage on failed History re-serves without a worker (r153-c) (#514). Reduce repeated Vienna date formatting in dense Desk histories (r153-a) (#516). Reuse validated Account rows across P3 Board widths (r154-a) (#518). P3 checks every Desk Account date window, including both 1M visits (r154-b) (#519). Keep bookmarked System and Settings headings visible during loading (r154-c) (#520). Check each Desk session bar against its recorded amount in P3 (r155-b) (#523). Verify each desk’s visible zero start on Results → Curve in P3 (r156-b) (#527). Speed up full-store offline History backfill (r156-a) (#528). Speed up exact Account worker keys and skip redundant encoding (r155-a) (#522). Keep keyboard focus and manual version selection on OS theme changes (r155-c) (#524). Keep stalled Results age visible after a failed refresh (r156-c) (#526). Keep Curve age unknown when the History clock predates the receipt (r157-c) (#529). Reuse the encoded paper History body per server (r157-a) (#530). Verify all nine paper Desk amounts in Phase B (r157-b) (#531). Check collapsed phone warning text and icons in P5 (r158-b) (#535). Keep Desk’s “Since start” undated for future accounting days (r158-c) (#533). Reuse proven Vienna dates in Account compaction (r158-a) (#534). Verify each desk’s compact and expanded Today estimate in P3 (r159-b) (#539). Speed up cold History opens for paper boards (r159-a) (#537). Reject older Board generations on newer state reads (r159-c) (#538). Check paper preview PNG headers and viewport dimensions in CI (r160-b) (#541). Reuse parsed schema references for History and Results (r160-a) (#542). Reject paper Board data more than five seconds ahead of receipt (r160-c) (#543). The contract set hash changed at revision 12. Producer payloads are unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[19], {
    version: '261228085508.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-28',
    title: "Release 93 · #447, #446, #445, #448, #452, #450, #451, #456, #455, #454, #458, #459, #460, #463, #461, #462, #465, #466, #471, #470, #467, #468, #469, #473, #475, #476, #477, #478, #480, #481, #483, #482, #487, #485, #486, #489, #490, #491, #493, #494, #496, #497, #499, #498, #501, #502, #504",
    changes: ["Release 93: Clarify Desk fees and position details on phones and desktop (r136-a) (#447). Results: clarify phone totals after fees and tighten report captions (r136-b) (#446). Clarify Settings and System copy and keep the Events heading stable (r136-c) (#445). Clarify History and Account charts and keep comparisons steady (r136-d) (#448). Center kept holdings and improve Desk phone summaries (r137-a) (#452). Clarify read-only Settings and System copy on phones (r137-c) (#450). Even out History Money spacing and clarify Account notes (r137-d) (#451). Compact Desk positions and improve phone wrapping (r138-a) (#456). Results: fit long tickers and amounts, simplify notes on phones and desktop (r138-b) (#455). Clarify AI capacity and fix Settings spacing and System path wrapping (r138-c) (#454). Harden CDP refresh promises and speed up screenshots (r139-c) (#458). Speed up P3 board visits and harden browser cleanup (r139-a) (#459). Speed up signed-out DOM checks and harden shard cancellation (r139-b) (#460). Batch P4 Results browser reads and clean up fallback scripts (r140-a) (#463). Browse older Desk changes on the paper dashboard (r140-c) (#461). Reuse stable paper Desk position rows on refresh (r140-b) (#462). Restore plain Node Board Settings tests and catch loader drift in package CI (r141-b) (#465). Speed up live DOM queries in the Node signed-out preview matrix (r141-a) (#466). Speed up shared Chrome screen audits in P3, P4 and P5 (r142-a) (#471). Reject missing or duplicate P5 groups and incomplete Settings sweeps (r142-b) (#470). Give the paper Results calendar one Tab stop and arrow navigation (r141-c) (#467). Filter long System change logs by send outcome (r142-d) (#468). Show Vienna years in multi-year Account chart readings (r142-c) (#469). Explain why each paper Curve value is estimated (r143-c) (#473). Catch missed Board privacy and read-only checks in P3 (r143-b) (#475). Reduce attribute work in signed-out Chrome captures (r143-a) (#476). Reject incomplete, misassigned and unexpected P6 browser evidence (r144-b) (#477). Keep open paper dashboard explanations visible on resize (r144-c) (#478). Overlap strict Chrome worker setup and diagnose CDP timeouts (r144-a) (#480). Check each Results budget click against its render reason (r145-b) (#481). Reuse civil date ordinals in the independent Results reference (r145-a) (#483). Keep grouped closes inside the Results summary chart (r145-c) (#482). Catch invalid P3 Board worker durations and setup fallbacks (r146-b) (#487). Reuse exact wall-clock conversions in paper Desk rendering (r146-a) (#485). Show the Vienna data date and distinguish the repeated hour on sign-out (r146-c) (#486). Reject empty and double-counted browser groups in P3–P5 (r147-b) (#489). Show both ages when Board numbers stop changing (r147-c) (#490). Speed up seeded Results layout comparisons (r147-a) (#491). Require a busy final host sample for Board and Results CI exceptions (r148-b) (#493). Keep paper Appearance aligned with the current tab’s theme (r148-c) (#494). Speed up Open matrix fixture setup and exact HTML lookups (r148-a) (#496). Keep invalid probe clocks from scaling Board and Results CI limits (r149-b) (#497). Speed up shared Results calendar date reads (r149-a) (#499). Explain why paper Results uses different trade counts (r149-c) (#498). Reject incomplete P3 Board long-task evidence (r150-b) (#501). Speed up the Today matrix without skipping renders (r150-a) (#502). Catch invisible tooltips and headings in P3 keyboard help (r151-b) (#504). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[20], {
    version: '261226111241.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-26',
    title: "Release 92 · #340, #341, #342, #442",
    changes: ["Release 92: Desk tab: less small print and clearer Today card (Tick F2/F5 follow-ups) (r104-a) (#340). Charts: one short interaction hint instead of gesture small print (Tick F2) (r104-c) (#341). Results tab: less small print, no duplicated hero figure (Tick F2 + #232 L1) (r104-b) (#342). Clarify Settings and System status rows and Events filters (r135-d) (#442). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[21], {
    version: '261225091454.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-25',
    title: "Release 91 · #437, #438, #439",
    changes: ["Release 91: Speed up board fixtures and UI checks and harden browser cleanup and offline writes (#437). Speed up History and Header-Nav CI checks and harden browser cleanup (#438). Speed up signed-out CI and cancel sibling shards on invalid reports (#439). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[22], {
    version: '261225074838.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-25',
    title: "Release 90 · #434, #435, #436",
    changes: ["Release 90: Speed up P3, P5 and Results browser checks and harden failure cleanup (#434). Speed up Desk sessions and Settings tests and harden browser cleanup (#435). Speed up Results and Desk tests and harden browser cleanup (#436). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[23], {
    version: '261225052729.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-25',
    title: "Release 89 · #425, #426, #427, #424, #431, #432",
    changes: ["Release 89: Speed up browser budget attribution and harden CI probe and quiet-host checks (#425). Speed up Results and static CI tests and harden offline input handling (#426). Speed up P4 and P6 browser checks and harden signed-out runners (#427). Harden release evidence and browser checks, speed up verification tests (#424). Speed up release and workflow checks and harden CI evidence handling (#431). Speed up account and History tests and harden browser cleanup (r132-b) (#432). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[24], {
    version: '261225011941.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-25',
    title: "Release 88 · #396, #400, #401, #402, #403, #404, #405, #406, #407, #410, #409, #411, #408, #412, #414, #415, #416, #417, #413, #419, #418, #422, #423, #420, #428, #429",
    changes: ["Release 88: Batch History and Phase B browser checks and harden Desk audits (#396). Speed up History and Settings suites and harden fleet and position checks (#400). Fix P3’s one-second fixture flake and batch Desk browser checks (#401). Speed up P5, History and Settings browser checks and harden teardown (#402). Recover collected CDP promises and harden browser CI (#403). Speed up board and account tests and harden UI and feed edge cases (#404). Speed up server contract and Open result tests and fix stale fixture sockets (#405). Speed up account history tests and harden retention, continuity and endpoint contracts (#406). Speed up board settings and feed tests and harden position claims and v1 validation (#407). Speed up history backfill and static checks and harden offline inputs (#410). Speed up browser budget tests and harden probe validation and quiet waits (#409). Speed up account and signed-out tests and cover retention and layout boundaries (#411). Speed up signed-out CI tests and harden browser sharding, scans and cleanup (#408). Speed up CI fixtures and harden release, preview and browser lock checks (#412). Speed up JoeDesk model and history tests and harden boundary cases (#414). Speed up Desk feed tests and harden board sweep, P6, and browser cleanup (#415). Speed up History and Settings browser checks and harden preview capture (#416). Speed up Results tests and harden fixture and gate validation (#417). Speed up P3/P5 browser fixtures and harden navigation, viewport checks, and cleanup (#413). Harden server history recovery and cut contract test runtime (#419). Harden board settings, fleet validation and gateway health while speeding up CI tests (#418). Speed up browser runner checks and harden CDP, worker reports and cleanup (#422). Speed up Desk and account tests and harden browser checks (r129-b) (#423). Harden JoeDesk contract validation and client feed recovery (#420). Fix shared tooltip teardown in CI and speed up feed and navigation checks (#428). Speed up board sweeps and harden browser preview capture (#429). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[25], {
    version: '261224111726.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-24',
    title: "Release 87 · #390, #391, #392, #393, #395",
    changes: ["Release 87: Protect retained history, harden offline writes and batch static checks (#390). Reduce browser CI round trips and harden CDP sessions and worker reports (#391). Overlap long UI and history checks and harden test teardown (#392). Speed up release-set verification and harden smoke checks, browser locks and board sweeps (#393). Speed up Settings, P6, header navigation and term-focus browser checks (r121-a) (#395). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[26], {
    version: '261224070413.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-24',
    title: "Release 86 · #387, #388",
    changes: ["Release 86: Speed up P3/P5 browser checks and harden board cleanup (#387). Speed up JoeDesk browser checks and harden reloads, fixtures and focus assertions (#388). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[27], {
    version: '261224002700.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-24',
    title: "Release 85 · #381, #382, #383, #385",
    changes: ["Release 85: Batch Chrome screen audits and harden browser CI helpers (#381). Speed up verification and smoke checks, stop cancelled browser lock waiters (#382). Speed up Results, History and P6 CI and tighten browser gate validation (#383). Speed up preview file checks and harden offline adoption and migration (#385). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[28], {
    version: '261223205457.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-23',
    title: "Release 84 · #364, #367, #365, #370, #371, #372, #376, #379, #378, #369, #368, #373, #374, #375, #377",
    changes: ["Release 84: Harden client routing, theme persistence, CalVer display, and sign-out handling (#364). Trim redundant frame waits in P4 and interactive browser checks (#367). Harden dashboard workers and keep gaps accurate across long histories (#365). Speed up P3 layout checks and stabilize browser orchestration (#370). Harden long-history recording, recovery and server read consistency (#371). Stabilize Board History timings and speed up P5 and P6 browser checks (#372). Trim redundant browser waits and navigations in Results, Settings and Desk (#376). Speed up Board fixtures, Phase B browser checks and PNG capture (#379). Speed up signed-out browser reloads, P3 navigation and preview CI (#378). Harden Desk and chart rendering for sparse histories and fast filter changes (#369). Preserve retained History through backup and harden release and Results tools (#368). Harden Results for long histories and Settings for concurrent saves (#373). Retain decision history and harden client navigation and fleet writes (#374). Harden fleet audits, atomic storage and replayable history backfills (#375). Harden offline data preparation and speed up release-set verification (#377). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[29], {
    version: '261223102446.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-23',
    title: "Release 83 · #350, #351, #349, #352, #353, #354, #355, #357, #356, #359, #358, #360, #362, #363, #361",
    changes: ["Release 83: Events: filter the decision timeline by desk and kind and count matching moments (#350). Speed up signed-out browser snapshots and recovery checks (#351). Stabilize history controls across state polls and delayed renders (#349). Preserve outage edges and desk provenance across history compaction (#352). Summarize pending settings changes and pinpoint validation errors (#353). Speed up browser width sweeps and rebalance P3 pull request workers (#354). Harden Account and History analytics across sparse and long windows (#355). Speed up the P5 Settings width sweep by overlapping resize frames and pointer checks (#357). Preserve backfill gap evidence and harden history storage and diagnostics (#356). Overlap CI preview negatives with the full browser captures (#359). Harden fleet normalization, audit diagnostics and board settings validation (#358). Harden Results, performance and formatting for long, sparse histories (#360). Protect account history during recovery and harden server request handling (#362). Speed up P6 phone checks and Results zone subsets (#363). Harden client polling, worker recovery and sparse board state (#361). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[30], {
    version: '261222092530.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-22',
    title: "Release 82 · #346, #347",
    changes: ["Release 82: CI speed: faster ci.yml (r105-a) (#346). Decision timeline in events view (r105-c) (#347). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[31], {
    version: '261221211913.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-21',
    title: "Fix r78 review findings: USD average size, Results coverage window, and History streak",
    changes: ["Release 81: Fix r78 review findings: USD average size, Results coverage window, and History streak (#343). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[32], {
    version: '261221022505.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-21',
    title: "Release 80 · #336, #337, #338",
    changes: ["Release 80: Results: best and worst trade (r101-a) (#336). Desk: open positions count per desk (r101-b) (#337). Fix JOED-173 fix3 snapshot timeout under release local checks (r103-a) (#338). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[33], {
    version: '261220144810.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-20',
    title: "Release 79 · #333, #334",
    changes: ["Release 79: Desk: per-desk time since last trade (r99-a) (#333). Account: max drawdown over selected range (r99-b) (#334). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[34], {
    version: '261220084908.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-20',
    title: "Release 78 · #316, #317, #318, #322, #312, #315, #319, #320, #324, #326, #327, #328, #329, #330, #331, #321",
    changes: ["Release 78: Speed up board fixtures and Account hero browser checks (r91-b) (#316). Speed up the P5 gate browser checks by 24% locally (r92-b) (#317). Speed up phase-b browser checks by reusing settled Desk views (r92-a) (#318). r94-b · Speed up P3 Desk browser sessions (#322). Show average up and down days in the visible Account window (#312). Show open paper positions ahead, behind and average size by desk (r91-a) (#315). Show average win, average loss and current streak in Results (r93-a) (#319). r93-b · Show up and down days and the current streak in History (#320). r95-a · Speed up P3 header navigation browser checks (#324). r95-b: Speed up Board and Results browser budget checks (#326). r96-a: Speed up Chrome startup, CDP commands and page setup (#327). r96-b: Speed up browser contract smoke and Results gate orchestration (#328). r97-b · Speed up P5 Settings browser checks (#329). r97-a · Speed up P6 viewport and signed-out browser checks (#330). CI: run release-set and docker on hosted Ubuntu (agm2 runner starvation) (#331). Settings: show closed paper trade coverage (r94-a) (#321). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[35], {
    version: '261219152704.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-19',
    title: "Release 77 · #305, #308, #313, #307, #310, #311",
    changes: ["Release 77: Speed up P3 History and Desk browser checks (#305). Speed up static board UI checks by removing redundant scans and copies (#308). r90-b · Speed up P4 Results browser checks (#313). Results: show closed paper trades by desk in Trade profile (r88-a) (#307). History: show the best and worst days without reporting gaps (r89-a) (#310). r89-b — Show paper history coverage in Settings (#311). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[36], {
    version: '261219092917.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-19',
    title: "Release 76 · #295, #296, #299, #292, #293, #297, #304, #303, #300, #301",
    changes: ["Release 76: Speed up P6 browser checks and preserve all 18 screenshots (r82-a) (#295). r80-a: Reduce repeated work in the signed-out browser gate (#296). r83-a: Speed up synthetic preview capture in CI (#299). Rank desks by euro change in the visible History window (r81-b) (#292). r83-b · Summarize feed and broker readiness in Settings (#293). Results: show Long vs Short in Trade profile (r84-a) (#297). r87-a · Speed up the P5 Settings browser gate (#304). r86 · Retain paper history without age pruning, isolate desk faults and import historical observations (#303). Account · Show distance from the visible window high (r85-a) (#300). Desk: Show the largest symbol’s share and oldest open position (r84-b) (#301). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[37], {
    version: '261219032050.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-19',
    title: "Release 75 · #285, #286, #287, #288, #290, #291",
    changes: ["Release 75: r78-a · Speed up the P4 Results browser gate (#285). r79-b: Speed up the package CI test suites (#286). Speed up P3 browser checks by balancing groups and reusing sweep settings (#287). Results: show top winning and losing symbols (r80-b) (#288). Show Long, Short and net exposure in Desk open positions (r81-a) (#290). r82-b · Show up days and the current streak in the Account window (#291). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[38], {
    version: '261218211634.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-18',
    title: "Release 74 · #275, #276, #284, #277, #278, #279, #280, #281",
    changes: ["Release 74: Cut CI preview time by 39.5% locally with parallel proxy and actor captures (#275). Run signed-in P6 desktop and phone checks in parallel on 4+ CPUs (#276). r78-b · Speed up the P5 Settings browser gate (#284). Show best and worst days in the visible Account window (#277). History: summarize daily moves in the visible window (#278). Results: summarize active trading days in Trade profile (r76-b) (#279). r77-b · Show paper desk check-ins and runtime status in Settings (#280). Desk: Show unrealized P&L movers for open paper positions (#281). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[39], {
    version: '261218154345.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-18',
    title: "Release 73 · #273, #265, #268, #270, #271",
    changes: ["Release 73: Cut signed-out PR browser time by 16.5% with a third browser slot (#273). Show maximum drawdown and recovery for the visible History window (#265). Show a Trade profile for the selected Results period and desks (#268). Show open paper exposure and concentration in Desk positions (#270). Show feed and broker freshness in Settings (#271). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[40], {
    version: '261218113405.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-18',
    title: "Release 72 · #266, #269",
    changes: ["Release 72: Stabilize the History pinch check and speed up functional PNG captures (#266). Show highs, lows and the biggest drop in the visible Account window (#269). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[41], {
    version: '261218074104.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-18',
    title: "Release 71 · #262, #264",
    changes: ["Release 71: Speed up browser CI with parallel signed-out widths under one lock (#262). Show gross, fees and net by symbol in paper Results (#264). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[42], {
    version: '261218031828.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-18',
    title: "Compare today’s closed paper trades with the week on each desk",
    changes: ["Release 70: Compare today’s closed paper trades with the week on each desk (#261). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[43], {
    version: '261217222823.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-17',
    title: "Show elapsed time and gaps in Desk sparklines",
    changes: ["Release 69: Show elapsed time and gaps in Desk sparklines (#259). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[44], {
    version: '261217172825.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-17',
    title: "Show what happened and what to check next on each paper desk",
    changes: ["Release 68: Show what happened and what to check next on each paper desk (#257). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[45], {
    version: '261217135658.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-17',
    title: "Show each desk’s latest paper trades and after-fee outcomes",
    changes: ["Release 67: Show each desk’s latest paper trades and after-fee outcomes (#254). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[46], {
    version: '261217102040.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-17',
    title: "Release 66 · #251, #253, #252",
    changes: ["Release 66: Explain incomplete desk totals and surface rollback and Account History failures (#251). Speed up browser CI with CPU-limited parallel groups and exact DOM reuse (#253). Speed up package tests, OCI builds and release-set verification (#252). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[47], {
    version: '261217032824.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-17',
    title: "Withhold incomplete desk totals and correct feed ages and Account History headers",
    changes: ["Release 65: Withhold incomplete desk totals and correct feed ages and Account History headers (#249). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[48], {
    version: '261216172247.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-16',
    title: "r64: UX polish (Tick r63 L1 + remaining P-items)",
    changes: ["Release 64: r64: UX polish (Tick r63 L1 + remaining P-items) (#247). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[49], {
    version: '261216102805.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-16',
    title: "Release 63 · #242, #244",
    changes: ["Release 63: JoeDesk UX r63-a: Results absorbs History (Curve), Desk · Results nav (#242). JoeDesk UX r63-b: Desk home order and scope lines (#244). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[50], {
    version: '261216032215.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-16',
    title: "Release 62 · #238, #239, #240",
    changes: ["Release 62: JoeDesk UX r62-b: Results: Trades tile instead of repeated Result (#238). JoeDesk UX r62-a: Desk polish: info popover, tap targets, empty space (#239). JoeDesk UX r62-c: Settings: section list follows scroll (#240). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[51], {
    version: '261215163345.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-15',
    title: "Release 61 · #234, #233, #232, #231",
    changes: ["Release 61: JoeDesk UX a: header freshness pill and Desk caveats (#234). JoeDesk UX b: Settings and System split (#233). JoeDesk UX c: Results tiles and phone collapsed cards (#232). JoeDesk UX d: phone first screen: Today and desks first (#231). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[52], {
    version: '261215112047.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-15',
    title: "Release 60 · #221, #224, #225, #222, #223, #226, #227, #228, #229",
    changes: ["Release 60: Keep Results feed health intact on exact retries after Vienna midnight (#221). CI: shard browser tests and skip them for server-only changes (#224). CI: revert browser sharding, keep server-only skip (#225). Results: end the Day chart at the finished day’s exact close (#222). Settings: keep keyboard focus visible in long change reviews (#223). Account: keep the range change and chart on the headline snapshot (#226). Keep History tooltips and crosshairs inside the visible window (#227). Desk and Settings: stop showing board receipt ages as broker checks (#228). Withhold account balances observed after snapshot generation (#229). The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[53], {
    version: '261214071025.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-14',
    title: "Focused Settings sections, early upload rejection, accurate History dates",
    changes: ["Release 59: Settings (#216) moves keyboard focus to the destination heading when a section link or Desk's \"set in Settings\" link opens a section, so the next Tab continues there. Inbox writes (#217) reject an over-limit declared Content-Length with 413 before waiting for the body, while chunked writes remain bounded as bytes arrive. History (#218) dates snapped observed values at their observation instant so the tooltip timestamp, crosshair and values agree; all-estimated gaps keep their interpolated pointer time. The contract set is unchanged."],
  });
  assert.deepEqual(ui.VERSION_HISTORY[54], {
    version: '261213220421.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-13',
    title: 'Clear fallback times, protected Fleet evidence, visible saved drafts',
    changes: ['Release 58: Account and History (#211) label repeated Vienna fallback-hour timestamps with CEST or CET across tooltips, axes, accessibility, comparisons and event text, while fallback-day axis labels stay clear. Fleet audit (#212) rejects an invalid complete stored action log before serving or bounded-ring truncation, so propagation cannot silently erase its evidence. Settings (#213) says whether the current draft is saved in this browser and asks before a reload, close or navigation loses changes that are neither saved nor sent. The contract set is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[55], {
    version: '261213152118.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-13',
    title: 'Durable drafts, distinct fallback times, resilient Fleet recovery',
    changes: ['Release 57: Settings (#206) keeps a fleet-settings draft when a newer version is saved, names that version, marks same-setting conflicts and requires review again; saved release-56 drafts are migrated when possible or retained with an explanation. Results (#207) labels repeated Vienna fallback-hour times with CEST or CET so the two real instants stay distinct. Fleet Config (#208) keeps an already-committed normalized config available and enforced while a stranded audit write remains pending for retry and can later finalize. The contract set is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[56], {
    version: '261213080134.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-13',
    title: 'Honest trailing gaps, current config, named settings',
    changes: ['Release 56: Account (#201) tooltips no longer show the last recorded euro value inside a visible trailing no-data interval after recording stops; Fleet Config (#202) reports a valid unrejected static revision as current with its real age instead of calling it fresh; Settings (#203) uses the page\'s setting names in the change log and send messages. The contract set changes to revision 12: Fleet Config healthz adds the state current, and external smoke checks must accept current.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[57], {
    version: '261212190328.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-12',
    title: 'Actionable Settings, honest gaps, executor closes',
    changes: ['Release 55: Settings (#196) keeps reasons for refused fleet-setting changes at their fields until fixed; Account (#197) tooltips no longer borrow a recorded close from inside a visible history gap; Results (#198) keeps the executor\'s own daily close for every finished day and uses the board\'s last exact observation only where none was supplied. This corrects release 54\'s note: release 54 (#192) also replaced supplied producer daily closes that differed from the board\'s last exact observation although its note mentioned only omitted ones. The contract set is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[58], {
    version: '261212040337.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-12',
    title: 'Scannable releases, proven Today bases, exact closes',
    changes: ['Release 54: Settings keeps the six newest About releases visible and puts older history in a collapsible disclosure; Today percentage now requires a valid shared receipt instant for its starting cells; an exact per-desk close ledger lets Results use observed daily closes when producer summaries omit them without carrying money across unobserved days. Follow-up #194 removes closed older-release rows from layout and makes manual refresh wait for its pending render, preserving the Settings-overlap and period-hint browser gates. The contract set is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[59], {
    version: '261211103635.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-11',
    title: 'Stronger Settings tests, correct bases and strict inbox bytes',
    changes: ['Release 53: the real board Settings modules now run under plain Node in the test suite (test-only; board behavior is unchanged); History treats a row whose only number is Open result as the start of its bookkeeping basis, so Results cuts at the actual boundary; malformed UTF-8 bytes on the data and Results inboxes are durably rejected without replacing the exact last-good snapshots. The contract set is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[60], {
    version: '261210192410.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-10',
    title: 'Named phone results, exact starts, resilient feeds',
    changes: ['Release 52: phone position rows name their Open result figure; Settings account starts keep every safely representable cent exact in the Since start comparison and basis; aborted authenticated inbox uploads leave last-good feed health and rejection storage unchanged, while complete invalid payloads remain durable rejections. The contract set is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[61], {
    version: '261209215452.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-09',
    title: 'Aligned signed-out grids and clearer holdings',
    changes: ['Release 51: signed-out section labels no longer shift board grids; Positions and Kept holdings separate shared price health from row-level Today\'s-result precision, keep healthy closed summaries quiet, and show short quantities without a duplicate minus; Desk changes omit producer valuation sentences and render v2 reason codes in the board\'s words; the whole-account base-currency chip keeps its spaces. The contract set is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[62], {
    version: '261209142652.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-09',
    title: 'Clearer phone market, stricter Results and inbox',
    changes: ['Release 50: on phones the collapsed New York market state gets its own quiet line; Results rejects duplicate daily summaries for the same date and keeps the last good payload through restart; inbox posting fails closed when its token secret cannot be read. Contract revision 11 only rejects more, so its contract-set digest changes to 43bb2a6290c57382ad7c73f45325e2e85b87474da0258947e01b8ca227b32f2f; JOED-149 participants re-vendoring revision 11 target that digest.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[63], {
    version: '261209003050.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-09',
    title: 'Safer History, exact large values, clearer dates',
    changes: ['Release 49: History rejects a persisted envelope when its generatedAt and receivedAt receipt clocks disagree; exact account values beyond signed 64-bit are preserved; on tablet and phone, a position update from another day names that day in the holding line.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[64], {
    version: '261208140953.0.0', versionScheme: 'inspr-calver-3', date: '2026-12-08',
    title: 'Positions updates name their day',
    changes: ['Release 48: the Positions Updated column names its day when an update is not from today, and Fleet audit keys stay unique as invariant hardening.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[65], {
    version: '261119221928.0.0', versionScheme: 'inspr-calver-3', date: '2026-11-19',
    title: 'Inconclusive CI speed checks on an overloaded machine',
    changes: ['Release 47 changes only a CI check: a speed check measured while the build machine is still overloaded is reported as inconclusive instead of failing; board behaviour is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[66], {
    version: '261111154448.0.0', versionScheme: 'inspr-calver-3', date: '2026-11-11',
    title: 'Faster signed-out CI checks and nightly Results coverage',
    changes: ['Release 46 changes only CI checks: faster signed-out checks and Results coverage split into a nightly run; board behaviour is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[67], {
    version: '261109023132.0.0', versionScheme: 'inspr-calver-3', date: '2026-11-09',
    title: 'Steadier CI timing checks',
    changes: ['Release 45 changes only CI checks; board behaviour is unchanged.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[68], {
    version: '261104111323.0.0', versionScheme: 'inspr-calver-3', date: '2026-11-04',
    title: 'Honest account chart gaps',
    changes: [
      'History thinned to save space now stays connected; only real outages and unavailable values show as gaps.',
      'History thinned before this release keeps its old gaps until it ages out within 14 days.',
    ],
  });
  assert.deepEqual(ui.VERSION_HISTORY[69], {
    version: '261101023838.0.0', versionScheme: 'inspr-calver-3', date: '2026-11-01',
    title: 'Clear signed-out figures after returning',
    changes: ['When your sign-in expires, keep clearly frozen figures, including after returning with Back or Forward, and reload to sign in again.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[70], {
    version: '261031052151.0.0', versionScheme: 'inspr-calver-3', date: '2026-10-31',
    title: 'Clear signed-out notice',
    changes: ['When your sign-in expires, keep clearly frozen figures and reload to sign in again.'],
  });
  assert.equal(ui.VERSION_HISTORY[1].version, lastDeployed.version);
  assert.deepEqual(ui.VERSION_HISTORY[71], {
    version: '261030154842.0.0', versionScheme: 'inspr-calver-3', date: '2026-10-30',
    title: 'Faster Results switching',
    changes: ['Switch Results views faster while keeping rows readable.'],
  });
  assert.deepEqual(ui.VERSION_HISTORY[72], {
    version: '261030085000.0.0', versionScheme: 'inspr-calver-3', date: '2026-10-30',
    title: 'Exact Results dates and clearer missing values',
    changes: [
      'Keep Results dates and trade ordering correct, even for records from very distant years.',
      'Read one clear reason for missing Cash and honest wording for missing desk values.',
      'Get steadier release speed checks by running browser checks one job at a time and recording machine load.',
    ],
  });
  assert.equal(ui.VERSION_HISTORY[73].version, '261029192345.0.0');
  assert.equal(ui.VERSION_HISTORY[74].version, '261029075623.0.0');
  assert.equal(ui.VERSION_HISTORY[75].version, '261028202622.0.0');
  assert.equal(ui.VERSION_HISTORY[76].version, '261028081016.0.0');
  assert.equal(ui.VERSION_HISTORY[77].version, '261027124551.0.0');
  assert.equal(ui.VERSION_HISTORY[78].version, '261026232616.0.0');
  assert.equal(ui.VERSION_HISTORY[79].version, '261026070713.0.0');
  assert.equal(ui.VERSION_HISTORY[80].version, '261025221940.0.0');
  assert.equal(ui.VERSION_HISTORY[81].version, '261025144826.0.0');
  assert.equal(ui.VERSION_HISTORY[82].version, '261023155418.0.0');
  assert.equal(ui.VERSION_HISTORY[83].version, '261023100632.0.0');
  assert.equal(ui.VERSION_HISTORY[84].version, '261021113113.0.0');
  assert.equal(ui.VERSION_HISTORY[85].version, '261021083537.0.0');
  assert.equal(ui.VERSION_HISTORY[86].version, '261021015923.0.0');
  assert.equal(ui.VERSION_HISTORY[87].version, prep.anchor.last_legacy_version);
  for (const version of ['261019102825.0.0', prep.anchor.first_calendar_version]) {
    assert.equal(ui.VERSION_HISTORY.some(r => r.version === version), false,
      'About must not imply either superseded candidate was deployed');
  }
});
test('release 112 check-release: accepts the reservation and rejects equal or earlier reservations after integrity verification', t => {
  const root = temporary(t), closure = read('release/closure.json');
  for (const name of [...closure.files.map(f => f.path), 'release/closure.json', 'scripts/check-release.mjs']) {
    const target = join(root, name); fs.mkdirSync(join(target, '..'), { recursive: true });
    fs.copyFileSync(new URL('../' + name, import.meta.url), target);
  }
  const run = () => spawnSync(process.execPath, [join(root, 'scripts/check-release.mjs')], { encoding: 'utf8' });
  const accepted = run();
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(JSON.parse(accepted.stdout).candidate, next.version);
  for (const [version, reserved_at] of [['270102122417.0.0', '2027-01-02T12:24:17Z'], ['270102122416.0.0', '2027-01-02T12:24:16Z']]) {
    const invalid = structuredClone(prep);
    Object.assign(invalid.reservation, { version, reserved_at });
    fs.writeFileSync(join(root, 'release/preparation.json'), JSON.stringify(invalid, null, 2) + '\n');
    // Reseal only this isolated fixture so the CLI reaches reservation validation.
    const sha = bytes => createHash('sha256').update(bytes).digest('hex');
    const sealed = { ...closure, files: closure.files.map(f => {
      const bytes = fs.readFileSync(join(root, f.path));
      return { path: f.path, size: bytes.length, sha256: sha(bytes) };
    }) };
    const bytes = JSON.stringify(sealed, null, 2) + '\n';
    fs.writeFileSync(join(root, 'release/closure.json'), bytes);
    const checker = fs.readFileSync(new URL('../scripts/check-release.mjs', import.meta.url), 'utf8');
    fs.writeFileSync(join(root, 'scripts/check-release.mjs'), checker.replace(/export const CLOSURE_SHA256 = '[a-f0-9]{64}';/, `export const CLOSURE_SHA256 = '${sha(bytes)}';`));
    const rejected = run();
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /release-check: reservation_not_later/);
  }
});
test('P6 backup and v2 staging: exact legacy bytes restored; new producer receipt, no fabricated legacy history', t => {
  const root = temporary(t), source = join(root, 'legacy'), backup = join(root, 'backup'), restored = join(root, 'restore'), stage = join(root, 'v2');
  fs.mkdirSync(source);
  const bytes = Buffer.from('{"schema":"inspr.joe.household.v1", "sentinel":"legacy bytes"}\n');
  fs.writeFileSync(join(source, 'data.json'), bytes);
  fs.writeFileSync(join(source, 'history.json'), '{"schema":"inspr.joe.household.history.v1","points":[{"old":true}]}\n');
  fs.writeFileSync(join(source, 'fleet-config.json'), JSON.stringify(samples['fleet-config']));
  const auditBytes = Buffer.from(JSON.stringify(audit, null, 2) + '\n\n');
  fs.writeFileSync(join(source, 'fleet-config-actions.json'), auditBytes);
  const before = fs.readdirSync(source).map(name => [name, fs.readFileSync(join(source, name)).toString('hex')]);
  const manifest = backupStore({ source, destination: backup, boardSchema: 'v1' });
  assert.throws(() => backupStore({ source, destination: join(source, 'nested'), boardSchema: 'v1' }), /overlaps/);
  assert.throws(() => restoreStore({ backup, destination: join(backup, 'nested'), boardSchema: 'v1' }), /overlaps/);
  assert.throws(() => migrateToV2({ backup, destination: join(backup, 'nested'), snapshot: ingress(), receivedAt: NOW }), /overlaps/);
  assert.equal(manifest.files.length, 4); assert.equal(fs.statSync(backup).mode & 0o777, 0o700);
  for (const f of manifest.files) assert.equal(fs.statSync(join(backup, f.name)).mode & 0o777, 0o600);
  assert.equal(verifyBackup(backup).boardSchema, 'v1');
  restoreStore({ backup, destination: restored, boardSchema: 'v1' });
  for (const [name, hex] of before) assert.equal(fs.readFileSync(join(restored, name)).toString('hex'), hex);
  assert.throws(() => restoreStore({ backup, destination: restored, boardSchema: 'v1' }), /EEXIST/);
  assert.throws(() => restoreStore({ backup, destination: join(root, 'wrong'), boardSchema: 'v2' }), /incompatible/);
  assert.throws(() => createReadModel({ dataDir: source }), /data_migration_required/);
  assert.throws(() => migrateToV2({ backup, destination: stage, snapshot: { schema: 'inspr.joe.household.v1' }, receivedAt: NOW }), /valid_v2/);
  const result = migrateToV2({ backup, destination: stage, snapshot: ingress(), receivedAt: NOW });
  assert.deepEqual(fs.readFileSync(join(stage, 'fleet-config-actions.json')), auditBytes);
  assert.equal(fs.statSync(join(stage, 'fleet-config-actions.json')).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(restored).sort(), before.map(([name]) => name).sort());
  assert.equal(result.legacyHistory, 'preserved-in-v1-backup-only');
  const model = createReadModel({ dataDir: stage, clock: () => NOW });
  assert.equal(model.feeds().data.value.receivedAt, NOW); assert.equal(model.feeds().history.value.points.length, 1);
  assert.equal(model.accept(ingress()).reason, 'sequence_replayed');
  assert.equal(fs.existsSync(join(stage, 'data.json')), false);
  assert.deepEqual(before, fs.readdirSync(source).map(name => [name, fs.readFileSync(join(source, name)).toString('hex')]));
  const v2Backup = join(root, 'backup-v2');
  const results = structuredClone(samples.results); delete results.receivedAt;
  assert.equal(model.acceptResults(results).ok, true);
  const resultsBytes = fs.readFileSync(join(stage, 'results-state.json'));
  backupStore({ source: stage, destination: v2Backup, boardSchema: 'v2' });
  assert.throws(() => restoreStore({ backup: v2Backup, destination: join(root, 'never-v1'), boardSchema: 'v1' }), /incompatible/);
  restoreStore({ backup: v2Backup, destination: join(root, 'v2-restore'), boardSchema: 'v2' });
  assert.deepEqual(fs.readFileSync(join(root, 'v2-restore', 'fleet-config-actions.json')), auditBytes);
  assert.deepEqual(fs.readFileSync(join(root, 'v2-restore', 'results-state.json')), resultsBytes);
  assert.equal(createReadModel({ dataDir: join(root, 'v2-restore'), clock: () => NOW }).feeds().results.value.seq, results.seq);
  assert.equal(createReadModel({ dataDir: join(root, 'v2-restore'), clock: () => NOW }).feeds().data.value.seq, samples.data.seq);
});
function release39Store(root, { damaged = false } = {}) {
  const source = join(root, 'source'); fs.mkdirSync(source);
  if (damaged) {
    for (const name of ['account-history-state.json', 'account-closes-state.json', 'history-continuity.json']) {
      fs.writeFileSync(join(source, name), Buffer.from([0, 255, 123]));
    }
    // A prior preservation at the same instant exercises the account suffix.
    fs.writeFileSync(join(source, `account-history-state.json.damaged-${NOW}`), 'earlier damaged evidence\n');
  }
  const model = createReadModel({ dataDir: source, clock: () => NOW });
  const snapshot = ingress(); snapshot.brokerAccount.observedAt = NOW;
  snapshot.brokerAccount.cash = { amount: '100.00000001', currency: 'EUR' };
  assert.equal(model.accept(snapshot).ok, true);
  assert.equal(model.feeds().history.reason, null);
  const results = structuredClone(samples.results); delete results.receivedAt;
  assert.equal(model.acceptResults(results).ok, true);
  atomicWrite(join(source, 'fleet-config.json'), samples['fleet-config'], 65536);
  atomicWrite(join(source, 'fleet-config-actions.json'), audit, 65536);
  assert.equal(model.observeFleet(samples['fleet-config']).ok, true);
  assert.equal(model.reject('contract_invalid').ok, false);
  const settings = createBoardSettingsStore({ dataDir: source });
  settings.save({ accountStart: { amountEur: 10000.01, date: '2026-10-01' } });
  return { source, model, settings };
}
test('JOED-165 v2 backup covers every release-39 writer and restores damaged evidence, journals, account history and settings byte-exact', t => {
  const root = temporary(t), { source, model, settings } = release39Store(root, { damaged: true });
  const expected = [
    'data-state.json', 'history-state.json', 'results-state.json', 'feed-rejections.json',
    'fleet-receipt.json', 'fleet-config.json', 'fleet-config-actions.json', 'board-settings.json',
    'history-continuity.json', 'account-history-state.json', 'account-closes-state.json',
    'account-history-state.json.discontinuity.json', 'account-closes-state.json.discontinuity.json',
    `account-history-state.json.damaged-${NOW}`, `account-history-state.json.damaged-${NOW}-1`,
    `account-closes-state.json.damaged-${NOW}`,
  ];
  const names = fs.readdirSync(source).sort();
  const continuityCopy = names.find(n => n.startsWith('history-continuity.json.damaged-'));
  assert.match(continuityCopy, /\.damaged-[0-9a-f-]{36}$/);
  assert.deepEqual(names, [...expected, continuityCopy].sort());
  assert.equal(model.accountHistory().points.length, 1);
  assert.equal(model.accountHistory().dailyCloses.days.length, 1);
  const before = names.map(name => [name, fs.readFileSync(join(source, name))]);
  const backup = join(root, 'backup'), restored = join(root, 'restored');
  const manifest = backupStore({ source, destination: backup, boardSchema: 'v2' });
  assert.deepEqual(verifyBackup(backup), manifest);
  restoreStore({ backup, destination: restored, boardSchema: 'v2' });
  assert.deepEqual(fs.readdirSync(restored).sort(), names);
  for (const [name, bytes] of before) {
    assert.deepEqual(fs.readFileSync(join(source, name)), bytes, `source unchanged: ${name}`);
    assert.deepEqual(fs.readFileSync(join(backup, name)), bytes, `backup: ${name}`);
    assert.deepEqual(fs.readFileSync(join(restored, name)), bytes, `restore: ${name}`);
  }
  const reopened = createReadModel({ dataDir: restored, clock: () => NOW });
  assert.deepEqual(reopened.accountHistory(), model.accountHistory());
  assert.deepEqual(reopened.historyContinuity(), model.historyContinuity());
  assert.deepEqual(createBoardSettingsStore({ dataDir: restored }).read(), settings.read());
  assert.equal(reopened.feeds().data.value.seq, model.feeds().data.value.seq);
  assert.equal(reopened.feeds().results.value.seq, model.feeds().results.value.seq);
});
test('JOED-158 v2 retry files remain verbatim bounded evidence through backup, verify and restore', t => {
  const root = temporary(t), { source } = release39Store(root, { damaged: true });
  const stores = fs.readdirSync(source).filter(name => !name.includes('.damaged-'));
  const bytes = Buffer.from([0, 255, 123]); // A partial write need not be JSON.
  for (const store of stores) fs.writeFileSync(join(source, `${store}.next`), bytes);
  const backup = join(root, 'retry-backup'), restored = join(root, 'retry-restored');
  backupStore({ source, destination: backup, boardSchema: 'v2' });
  verifyBackup(backup);
  restoreStore({ backup, destination: restored, boardSchema: 'v2' });
  for (const store of stores) for (const dir of [source, backup, restored]) {
    assert.deepEqual(fs.readFileSync(join(dir, `${store}.next`)), bytes, store);
  }
  // Retry and damaged files share the same 64-file allowance.
  const evidence = fs.readdirSync(source).filter(name => name.endsWith('.next') || name.includes('.damaged-')).length;
  for (let i = evidence; i < 64; i++) fs.writeFileSync(join(source, `account-history-state.json.damaged-${NOW}-${i + 100}`), bytes);
  backupStore({ source, destination: join(root, 'sixty-four'), boardSchema: 'v2' });
  fs.writeFileSync(join(source, `account-history-state.json.damaged-${NOW}-1000`), bytes);
  assert.throws(() => backupStore({ source, destination: join(root, 'sixty-five'), boardSchema: 'v2' }), { message: 'backup_unexpected_file' });
  // V1 does not admit v2 retry evidence.
  const v1 = join(root, 'v1'); fs.mkdirSync(v1);
  fs.writeFileSync(join(v1, 'data.json'), JSON.stringify({ schema: 'inspr.joe.household.v1' }));
  fs.writeFileSync(join(v1, 'fleet-config.json.next'), bytes);
  assert.throws(() => backupStore({ source: v1, destination: join(root, 'v1-backup'), boardSchema: 'v1' }), { message: 'backup_unexpected_file' });
});
test('JOED-165 refuses invalid new stores, envelopes, embedded markers and journals on backup and verification', t => {
  const root = temporary(t), { source } = release39Store(root, { damaged: true });
  const invalid = [
    ['board-settings.json', { accountStart: { amountEur: -1, date: '2026-10-01' } }],
    ['board-settings.json', ' '.repeat(4096) + '{"accountStart":null}'],
    ['history-continuity.json', { schema: 'joedesk.history-continuity.v1', historySeq: 1, intervals: [['bad', 'bad']] }],
    ['history-continuity.json', ' '.repeat(1024 * 1024) + '{}'],
  ];
  for (const name of ['account-history-state.json', 'account-closes-state.json']) {
    const stored = JSON.parse(fs.readFileSync(join(source, name)));
    invalid.push([name, { ...stored, format: 'unknown' }], [name, { ...stored, value: {} }],
      [name, { ...stored, discontinuity: { ...stored.discontinuity, at: 'invalid' } }],
      [name, ' '.repeat(name === 'account-history-state.json' ? ACCOUNT_HISTORY_CAP : ACCOUNT_CLOSES_CAP) + JSON.stringify(stored)]);
    const journal = `${name}.discontinuity.json`, marker = stored.discontinuity;
    for (const value of [null, {}, { ...marker, at: '2026-02-30T00:00:00.000Z' },
      { ...marker, reason: 'unknown' }, { ...marker, extra: true },
      { ...marker, preservedAs: '../escape' }, { ...marker, preservedAs: 'other.json.damaged-id' },
      ' '.repeat(4096) + JSON.stringify(marker)]) invalid.push([journal, value]);
  }
  // Each negative case changes one payload and its manifest entry. Restore
  // both from the same pristine backup before applying the next mutation.
  const backup = join(root, 'verify'), manifestFile = join(backup, 'backup-manifest.json');
  backupStore({ source, destination: backup, boardSchema: 'v2' });
  const pristine = fs.readFileSync(manifestFile);
  for (const [i, [name, value]] of invalid.entries()) {
    const original = fs.readFileSync(join(source, name)), bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    fs.writeFileSync(join(source, name), bytes);
    const destination = join(root, `refused-${i}`);
    const error = { message: name.startsWith('account-') && value?.value && Object.keys(value.value).length === 0 ? 'contract_invalid' : 'backup_schema_mismatch' };
    assert.throws(() => backupStore({ source, destination, boardSchema: 'v2' }), error, name);
    assert.equal(fs.existsSync(destination), false);
    // Reseal this isolated backup so schema checks, not hashes, reject it.
    fs.writeFileSync(join(backup, name), bytes);
    const manifest = JSON.parse(pristine);
    Object.assign(manifest.files.find(f => f.name === name), { size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') });
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    assert.throws(() => verifyBackup(backup), error, name);
    assert.throws(() => restoreStore({ backup, destination, boardSchema: 'v2' }), error, name);
    assert.equal(fs.existsSync(destination), false);
    fs.writeFileSync(join(source, name), original);
    fs.writeFileSync(join(backup, name), original);
    fs.writeFileSync(manifestFile, pristine);
  }
  verifyBackup(backup);
});
test('JOED-165 damaged-copy allowlist is exact and bounded; backup closure, digests and total size stay enforced', t => {
  const root = temporary(t), { source } = release39Store(root);
  for (const [i, name] of ['unknown.json', 'data-state.json.damaged-2026-10-01T00:00:00.000Z',
    'account-history-state.json.damaged-bad', `account-history-state.json.damaged-${NOW}-0`,
    `account-history-state.json.damaged-${NOW}\n`, 'account-closes-state.json.damaged-2026-02-30T00:00:00.000Z',
    'history-continuity.json.damaged-not-a-uuid', 'unknown.json.next', 'data.json.next',
    'account-history-state.json.next.extra', 'account-history-state.json.next.next', 'account-history-state.json.next\n'].entries()) {
    fs.writeFileSync(join(source, name), '{}');
    assert.throws(() => backupStore({ source, destination: join(root, `unknown-${i}`), boardSchema: 'v2' }), /unexpected/);
    fs.renameSync(join(source, name), join(root, `rejected-file-${i}`));
  }
  for (let i = 1; i <= 64; i++) fs.writeFileSync(join(source, `account-history-state.json.damaged-${NOW}-${i}`), 'damaged');
  const backup = join(root, 'bounded');
  const manifest = backupStore({ source, destination: backup, boardSchema: 'v2' });
  assert.equal(verifyBackup(backup).files.length, manifest.files.length);
  fs.writeFileSync(join(source, `account-history-state.json.damaged-${NOW}-65`), 'damaged');
  assert.throws(() => backupStore({ source, destination: join(root, 'too-many'), boardSchema: 'v2' }), /unexpected/);
  const manifestFile = join(backup, 'backup-manifest.json');
  const saveManifest = value => fs.writeFileSync(manifestFile, JSON.stringify(value));
  const extra = { name: `account-history-state.json.damaged-${NOW}-65`, size: 7,
    sha256: createHash('sha256').update('damaged').digest('hex') };
  saveManifest({ ...manifest, files: [...manifest.files, extra] });
  assert.throws(() => verifyBackup(backup), /manifest_invalid/);
  saveManifest({ ...manifest, files: [...manifest.files, manifest.files[0]] });
  assert.throws(() => verifyBackup(backup), /manifest_invalid/);
  saveManifest({ ...manifest, files: [...manifest.files.slice(1), { ...manifest.files[0], name: '../escape' }] });
  assert.throws(() => verifyBackup(backup), /manifest_invalid/);
  saveManifest(manifest);
  fs.writeFileSync(join(backup, 'unknown.json'), '{}');
  assert.throws(() => verifyBackup(backup), /closure_mismatch/);
  fs.renameSync(join(backup, 'unknown.json'), join(root, 'extra-backup-file'));
  const damagedName = extra.name.replace('-65', '-64');
  fs.appendFileSync(join(backup, damagedName), 'altered');
  assert.throws(() => verifyBackup(backup), /digest_mismatch/);
  // Individually bounded evidence still cannot exceed the aggregate cap,
  // including in a manifest whose hashes have been recomputed.
  const oversized = structuredClone(manifest);
  const bytes = Buffer.alloc(12 * 1024 * 1024), sha256 = createHash('sha256').update(bytes).digest('hex');
  for (let i = 1; i <= 3; i++) {
    const name = `account-history-state.json.damaged-${NOW}-${i}`;
    fs.writeFileSync(join(source, name), bytes);
    fs.writeFileSync(join(backup, name), bytes);
    Object.assign(oversized.files.find(f => f.name === name), { size: bytes.length, sha256 });
  }
  fs.renameSync(join(source, extra.name), join(root, 'sixty-fifth'));
  assert.throws(() => backupStore({ source, destination: join(root, 'too-large'), boardSchema: 'v2' }), /size_limit/);
  saveManifest(oversized);
  assert.throws(() => verifyBackup(backup), /size_limit/);
});
test('P6 migration refuses malformed audit history before creating a destination; absent log stays absent', t => {
  const root = temporary(t), source = join(root, 'source'); fs.mkdirSync(source);
  fs.writeFileSync(join(source, 'data.json'), '{"schema":"inspr.joe.household.v1"}');
  const invalid = [
    '{', { ...audit, schema: 'unknown' }, { ...audit, entries: {} },
    { ...audit, entries: [{ ...audit.entries[0], actor: 'invalid actor!' }] },
    { ...audit, entries: [{ ...audit.entries[0], revAfter: 'not-a-revision' }] },
    { ...audit, entries: [{ ...audit.entries[0], changedKeys: ['unknown'] }] },
    { ...audit, entries: [{ ...audit.entries[0], at: '2026-02-30T00:00:00.000Z' }] },
    { ...audit, entries: Array.from({ length: 201 }, () => audit.entries[0]) },
  ];
  for (const [i, value] of invalid.entries()) {
    fs.writeFileSync(join(source, 'fleet-config-actions.json'), typeof value === 'string' ? value : JSON.stringify(value));
    const backup = join(root, `backup-${i}`), destination = join(root, `v2-${i}`);
    backupStore({ source, destination: backup, boardSchema: 'v1' });
    assert.throws(() => migrateToV2({ backup, destination, snapshot: ingress(), receivedAt: NOW }));
    assert.equal(fs.existsSync(destination), false);
  }
  const emptySource = join(root, 'no-audit'); fs.mkdirSync(emptySource);
  fs.copyFileSync(join(source, 'data.json'), join(emptySource, 'data.json'));
  const backup = join(root, 'no-audit-backup'), destination = join(root, 'no-audit-v2');
  backupStore({ source: emptySource, destination: backup, boardSchema: 'v1' });
  migrateToV2({ backup, destination, snapshot: ingress(), receivedAt: NOW });
  assert.equal(fs.existsSync(join(destination, 'fleet-config-actions.json')), false);
});
test('P6 backup refuses tampering, extra files, symlinks, oversized input and false schema', t => {
  const root = temporary(t), source = join(root, 'source'); fs.mkdirSync(source);
  const file = join(source, 'data.json'); fs.writeFileSync(file, '{"schema":"inspr.joe.household.v1"}');
  for (const name of ['damaged', 'extra', 'missing']) {
    const backup = join(root, name); backupStore({ source, destination: backup, boardSchema: 'v1' });
    if (name === 'damaged') fs.appendFileSync(join(backup, 'data.json'), ' ');
    if (name === 'extra') fs.writeFileSync(join(backup, 'extra.json'), '{}');
    if (name === 'missing') fs.renameSync(join(backup, 'data.json'), join(backup, 'missing.json'));
    assert.throws(() => verifyBackup(backup));
  }
  assert.throws(() => backupStore({ source, destination: join(root, 'false-schema'), boardSchema: 'v2' }));
  fs.writeFileSync(join(source, 'history.json'), '{"schema":"inspr.joe.household.history.v2"}');
  assert.throws(() => backupStore({ source, destination: join(root, 'no-mixed-history'), boardSchema: 'v1' }), /schema_mismatch/);
  fs.renameSync(join(source, 'history.json'), join(root, 'history.json'));
  fs.writeFileSync(join(source, 'unexpected.json'), '{}');
  assert.throws(() => backupStore({ source, destination: join(root, 'no-extra'), boardSchema: 'v1' }), /unexpected/);
  fs.renameSync(join(source, 'unexpected.json'), join(root, 'unexpected.json'));
  fs.renameSync(file, join(root, 'original.json')); fs.symlinkSync(join(root, 'original.json'), file);
  assert.throws(() => backupStore({ source, destination: join(root, 'no-link'), boardSchema: 'v1' }));
  fs.renameSync(file, join(root, 'link')); fs.writeFileSync(file, ' '.repeat(16 * 1024 * 1024 + 1));
  assert.throws(() => backupStore({ source, destination: join(root, 'no-oversize'), boardSchema: 'v1' }));
});
test('P6 app stamps health, UI, assets, redirects and errors for every response method', async t => {
  let failClock = false;
  const server = createJoeServer({ dataDir: temporary(t), clock: () => { if (failClock) throw new Error('synthetic clock failure'); return NOW; }, inboxToken: 'p6-synthetic-fixture' });
  const base = await listen(t, server);
  for (const [route, method, status, headers = {}, body] of [
    ['healthz', 'GET', 200], ['healthz', 'HEAD', 200], ['healthz', 'POST', 405],
    ['', 'GET', 200], ['', 'HEAD', 200], [`app.js?v=${active.version}`, 'GET', 200],
    ['app.js?v=wrong', 'GET', 404], ['healthz/', 'GET', 404], ['healthz-extra', 'GET', 404],
    ['../joe', 'GET', 308], ['../healthz', 'GET', 200], ['../readyz', 'GET', 200],
    ['inbox', 'POST', 401], ['inbox', 'POST', 422, { authorization: 'Bearer p6-synthetic-fixture' }, '{}'],
    ...PROTECTED_READS.flatMap(route => [[route, 'GET', 401], [route, 'HEAD', 401], [route, 'GET', ['data.json', 'history.json', 'results.json'].includes(route) ? 503 : 200, { 'x-auth-request-user': 'fixture' }]]),
  ]) {
    const response = await fetch(new URL(route, base), { method, redirect: 'manual', headers: { [APP_ORIGIN_HEADER]: 'client-spoof', ...headers }, body });
    assert.equal(response.status, status, `${method} ${route}`);
    assert.equal(response.headers.get(APP_ORIGIN_HEADER), 'app', `${method} ${route}`);
    await response.body?.cancel();
  }
  failClock = true;
  const failed = await fetch(base + 'healthz');
  assert.equal(failed.status, 500); assert.equal(failed.headers.get(APP_ORIGIN_HEADER), 'app');
  await failed.body?.cancel();
});
test('P6 staged ingress: v1 and incompatible producer IDs rejected; v2 restart continuity and anonymous smoke', async t => {
  const root = temporary(t);
  const server = createJoeServer({ dataDir: root, clock: () => NOW, inboxToken: 'p6-synthetic-fixture' });
  const base = await listen(t, server);
  const push = payload => fetch(base + 'inbox', { method: 'POST', headers: { authorization: 'Bearer p6-synthetic-fixture' }, body: JSON.stringify(payload) });
  for (const schema of ['inspr.joe.household.v1', 'inspr.joe.household.v3', 'unknown']) assert.equal((await push({ ...ingress(), schema })).status, 422);
  assert.equal((await push(ingress())).status, 200);
  assert.equal((await push(ingress())).status, 422);
  assert.equal(createReadModel({ dataDir: root, clock: () => NOW }).feeds().data.value.seq, samples.data.seq);
  for (const route of PROTECTED_READS) for (const headers of [{}, { 'x-auth-request-user': 'malformed actor!' }]) assert.equal((await fetch(base + route, { headers })).status, 401, route);
  // The trusted proxy identity is exercised only in this isolated test; OPS
  // must strip any client-supplied identity headers at the real edge.
  assert.equal((await fetch(base + 'fleet-config.json', { headers: { 'x-auth-request-user': 'fixture' } })).status, 200);
  await assert.rejects(smokeRelease(base, active), /sso_not_proven/, 'a bare app must fail even though it returns anonymous 401');
  const forwarded = [], denied = [];
  const proxy = createServer(async (req, res) => {
    // Isolated contract fixture, not production SSO: only exact health GET/HEAD
    // is public, and no client identity is ever forwarded to the app.
    if (req.url === '/joe/healthz' && ['GET', 'HEAD'].includes(req.method)) {
      const headers = { accept: 'application/json' };
      forwarded.push({ path: req.url, headers });
      const upstream = await fetch(new URL('healthz', base), { method: req.method, headers });
      res.writeHead(upstream.status, Object.fromEntries(upstream.headers));
      res.end(Buffer.from(await upstream.arrayBuffer()));
    } else {
      // oauth2-proxy returns a bare 401 {} for JSON requests and redirects
      // browser navigation. Neither rejection originates from the app.
      const json = req.headers.accept?.includes('application/json');
      denied.push({ path: req.url, spoof: req.headers['x-auth-request-user'], status: json ? 401 : 302 });
      res.writeHead(json ? 401 : 302, json ? { 'content-type': 'application/json' } : { location: '/oauth2/start' });
      res.end(json ? '{}' : '');
    }
  });
  const publicBase = await listen(t, proxy);
  const result = await smokeRelease(publicBase, active);
  assert.equal(result.protectedReads, 'sso-rejected');
  assert.equal(result.protectedUI, 'sso-rejected');
  assert.equal(result.spoofedIdentity, 'sso-rejected');
  assert.equal(result.results, 'not reported');
  for (const method of ['GET', 'HEAD']) {
    const health = await fetch(publicBase + 'healthz', { method });
    assert.equal(health.status, 200); assert.equal(health.headers.get(APP_ORIGIN_HEADER), 'app');
    await health.body?.cancel();
  }
  const jsonDenied = await fetch(publicBase + 'data.json', { headers: { accept: 'application/json' } });
  assert.equal(jsonDenied.status, 401); assert.equal(await jsonDenied.text(), '{}');
  assert.equal(jsonDenied.headers.has(APP_ORIGIN_HEADER), false);
  const redirected = await smokeRelease(publicBase, active, { fetcher: (url, init) => fetch(url, { ...init, headers: { ...init.headers, accept: 'text/html' } }) });
  assert.equal(redirected.ok, true, 'the redirect path also passes without an SSO marker');
  const cli = await promisify(execFile)(process.execPath, ['scripts/smoke-release.mjs', publicBase, active.version_scheme, active.version], { timeout: 30000 });
  assert.equal(JSON.parse(cli.stdout).ok, true, 'the deploy CLI passes only through the proxy');
  await assert.rejects(promisify(execFile)(process.execPath, ['scripts/smoke-release.mjs', base, active.version_scheme, active.version], { timeout: 30000 }), e => e.code === 1 && e.stderr.trim() === 'sso_not_proven');
  assert.ok(forwarded.every(r => r.path === '/joe/healthz' && !r.headers['x-auth-request-user'] && !r.headers['x-forwarded-user']));
  for (const route of [...PROTECTED_READS, '', `app.js?v=${active.version}`, 'healthz/', 'healthz-extra']) {
    for (const status of [401, 302]) {
      assert.ok(denied.some(r => r.path === '/joe/' + route && !r.spoof && r.status === status), `anonymous ${route} denied by proxy (${status})`);
      assert.ok(denied.some(r => r.path === '/joe/' + route && r.spoof === 'joedesk-smoke-spoof' && r.status === status), `spoofed ${route} denied before app (${status})`);
    }
  }
  for (const scheme of ['inspr-calendar-v2', 'inspr-calver-3']) {
    const h = await (await fetch(base + 'healthz')).json();
    assert.equal(validateContract('healthz', { ...h, versionScheme: scheme, version: next.version }).ok, true);
  }
  assert.equal((await fetch(base + 'app.js?v=wrong')).status, 404);
  assert.equal((await fetch(base + `app.js?v=${active.version}&v=${active.version}`)).status, 404);
  assert.equal((await fetch(base + `app.js?v=${active.version}`)).status, 200);
});
test('P6 SSO smoke rejects missing edge proof, leaked UI/assets, broad health exemption and spoofed identity bypass', async () => {
  const health = { ...samples.healthz, version: active.version, versionScheme: active.version_scheme };
  const base = 'https://board.example.invalid/joe/';
  const app = value => Response.json(value, { headers: { [APP_ORIGIN_HEADER]: 'app' } });
  const deny = (status = 302) => new Response(status === 401 ? '{}' : '', { status, headers: status < 400 ? { location: '/oauth2/start' } : {} });
  for (const status of [302, 401, 403]) {
    const result = await smokeRelease(base, active, { allowUnreported: true, fetcher: async url => url.pathname === '/joe/healthz' ? app(health) : deny(status) });
    assert.equal(result.ok, true);
  }
  const cases = [
    ...['app', '', 'other'].map(stamp => ({ match: () => true, answer: () => new Response('{}', { status: 401, headers: { [APP_ORIGIN_HEADER]: stamp } }), error: /sso_not_proven/ })),
    { match: u => u.pathname === '/joe/', answer: () => new Response('UI'), error: /protected_ui_exposed/ },
    { match: u => u.pathname === '/joe/app.js', answer: () => new Response('app bytes'), error: /protected_ui_exposed/ },
    { match: u => u.pathname === '/joe/healthz/', answer: () => new Response('wrong router', { status: 404 }), error: /protected_ui_exposed/ },
    { match: u => u.pathname === '/joe/healthz-extra', answer: () => Response.json(health), error: /protected_ui_exposed/ },
    { match: (_u, init) => !!init.headers['x-auth-request-user'], answer: () => Response.json({ private: 'synthetic' }), error: /spoofed_identity_exposed/ },
    { match: () => true, answer: () => new Response('', { status: 302 }), error: /sso_not_proven/ },
    ...['#login', '/joe/data.json', 'https://[', 'data:,login', 'https://user:pass@login.example.invalid/'].map(location => ({
      match: () => true, answer: () => new Response('', { status: 302, headers: { location } }), error: /sso_not_proven/,
    })),
  ];
  for (const c of cases) await assert.rejects(smokeRelease(base, active, { allowUnreported: true, fetcher: async (url, init) => {
    assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'manual');
    if (url.pathname === '/joe/healthz') return app(health);
    return c.match(url, init) ? c.answer() : deny();
  } }), c.error);
  for (const route of PROTECTED_READS) await assert.rejects(smokeRelease(base, active, { allowUnreported: true, fetcher: async (url, init) => {
    if (url.pathname === '/joe/healthz') return app(health);
    return url.pathname === '/joe/' + route && init.headers['x-auth-request-user'] ? Response.json({ fixture: true }) : deny();
  } }), /spoofed_identity_exposed/, route);
  for (const stamp of [null, '', 'other']) await assert.rejects(smokeRelease(base, active, { fetcher: async () => Response.json(health, { headers: stamp === null ? {} : { [APP_ORIGIN_HEADER]: stamp } }) }), /app_origin_not_proven/);
  // Any protected route's app stamp, including only on spoofed requests,
  // invalidates SSO proof even when its status otherwise resembles an edge denial.
  for (const route of [...PROTECTED_READS, '', `app.js?v=${active.version}`, 'healthz/', 'healthz-extra']) for (const spoof of [false, true]) {
    await assert.rejects(smokeRelease(base, active, { allowUnreported: true, fetcher: async (url, init) => {
      if (url.pathname === '/joe/healthz') return app(health);
      return url.href === base + route && !!init.headers['x-auth-request-user'] === spoof ? new Response('{}', { status: 403, headers: { [APP_ORIGIN_HEADER]: 'app' } }) : deny();
    } }), /sso_not_proven/, `${route} (${spoof ? 'spoofed' : 'anonymous'})`);
  }
});
test('P6 smoke: SSO redirects are auth_required; wrong release, stale feeds, exposed reads and oversized health fail', async t => {
  const alias = join(temporary(t), 'smoke.mjs');
  fs.symlinkSync(fs.realpathSync(new URL('../scripts/smoke-release.mjs', import.meta.url)), alias);
  const cli = spawnSync(process.execPath, [alias, 'not-a-url', active.version_scheme, active.version], { encoding: 'utf8' });
  assert.equal(cli.status, 1, 'a symlinked CLI must run and fail closed, not silently skip its entry point');
  assert.match(cli.stderr, /release_smoke_failed/);
  const health = structuredClone(samples.healthz);
  assert.ok(health, 'health fixture');
  Object.assign(health, { version: active.version, versionScheme: active.version_scheme });
  const app = value => Response.json(value, { headers: { [APP_ORIGIN_HEADER]: 'app' } });
  const url = 'https://board.example.invalid/joe/';
  for (const status of [302, 401, 403]) await assert.rejects(smokeRelease(url, active, { fetcher: async (_url, init) => {
    assert.equal(init.redirect, 'manual'); assert.equal(init.credentials, 'omit'); assert.deepEqual(init.headers, { accept: 'application/json' });
    return new Response('', { status });
  } }), /auth_required/);
  await assert.rejects(smokeRelease(url, oldRelease, { allowUnreported: true, fetcher: async () => app(health) }), /release_mismatch/);
  await assert.rejects(smokeRelease(url, active, { maxWaitSeconds: 0, fetcher: async () => app({ ...health, snapshotAgeSeconds: 61 }) }), /feeds_not_ready/);
  await assert.rejects(smokeRelease(url, active, { allowUnreported: true, fetcher: async () => app(health) }), /protected_read_exposed/);
  await assert.rejects(smokeRelease(url, active, { fetcher: async () => new Response(' '.repeat(16385), { headers: { [APP_ORIGIN_HEADER]: 'app' } }) }), /health_size_limit/);
  for (const base of ['https://board.example.invalid/', 'https://user:pass@board.example.invalid/joe/', 'https://board.example.invalid/joe/?token=redacted']) await assert.rejects(smokeRelease(base, active), /base_invalid/);
});
test('smoke cancels oversized health before reading and still bounds decoded or underreported bytes', async () => {
  const size = CONTRACTS.limits.healthz;
  for (const [headers, expectedReads] of [
    [{ 'content-length': String(size + 1) }, 0],
    [{ 'content-length': '1' }, 1],
    [{ 'content-length': String(size + 1), 'content-encoding': 'gzip' }, 1],
  ]) {
    let reads = 0, cancelled = false;
    const body = new ReadableStream({
      pull(controller) { reads++; controller.enqueue(new Uint8Array(size + 1)); },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    const fetcher = () => new Response(body, { headers: { [APP_ORIGIN_HEADER]: 'app', ...headers } });
    await assert.rejects(smokeRelease('https://board.example.invalid/joe/', active, { fetcher }), { message: 'health_size_limit' });
    assert.equal(reads, expectedReads);
    assert.equal(cancelled, true);
  }
});
test('JOED-59 health: unchanged valid Fleet Config stays current with its original age across restart', t => {
  const root = temporary(t), model = createReadModel({ dataDir: root, clock: () => NOW });
  assert.equal(model.observeFleet(samples['fleet-config']).ok, true);
  const ageSeconds = OLD_FLEET_AGE_SECONDS;
  const later = new Date(Date.parse(NOW) + ageSeconds * 1000).toISOString();
  const restarted = createReadModel({ dataDir: root, clock: () => later });
  assert.equal(restarted.observeFleet(samples['fleet-config']).ok, true);
  const health = healthProjection(restarted, active, later);
  assert.deepEqual(health.feeds['fleet-config'], { state: 'current', ageSeconds, reason: null });
  assert.equal(validateContract('healthz', health).ok, true);
});
test('JOED-59 health: absent, rejected, failed-refresh and clock-regressed Fleet Config keep their reasons', t => {
  const model = createReadModel({ dataDir: temporary(t), clock: () => NOW });
  const fleet = (m = model, now = NOW) => healthProjection(m, active, now).feeds['fleet-config'];
  assert.deepEqual(fleet(), { state: 'not reported', ageSeconds: null, reason: 'feed_not_received' });
  model.observeFleet(samples['fleet-config']);
  model.observeFleet({ ...samples['fleet-config'], mode: 'live' });
  assert.deepEqual(fleet(), { state: 'broken', ageSeconds: 0, reason: 'contract_invalid' });
  model.observeFleet(samples['fleet-config']);
  assert.deepEqual(fleet(model, new Date(Date.parse(NOW) - 1000).toISOString()), { state: 'broken', ageSeconds: null, reason: 'clock_regressed' });
  let fail = false;
  const failed = createReadModel({ dataDir: temporary(t), clock: () => NOW, write: (...args) => {
    if (fail) throw new Error('synthetic write failure');
    // Observe once with the normal storage implementation before failing writes.
    atomicWrite(...args);
  } });
  failed.observeFleet(samples['fleet-config']); fail = true;
  failed.observeFleet({ ...samples['fleet-config'], rev: 'fc-000002' });
  assert.deepEqual(fleet(failed), { state: 'broken', ageSeconds: 0, reason: 'refresh_failed' });
});

function smokeFixture(transform = () => {}) {
  const health = structuredClone(samples.healthz);
  Object.assign(health, { version: active.version, versionScheme: active.version_scheme, snapshotAgeSeconds: 1,
    gateway: { confirmed: false, checkAgeSeconds: 70, reason: 'gateway_unconfirmed' } });
  for (const name of ['data', 'history', 'fleet-config']) health.feeds[name] = {
    state: name === 'fleet-config' ? 'current' : 'fresh',
    ageSeconds: name === 'fleet-config' ? OLD_FLEET_AGE_SECONDS : 1,
    reason: null,
  };
  let elapsed = 0, polls = 0, probes = 0;
  const waits = [];
  return { waits, polls: () => polls, probes: () => probes,
    options: { clock: () => elapsed, wait: async ms => { waits.push(ms); elapsed += ms; }, fetcher: async (url, init) => {
      if (url.pathname === '/joe/healthz') {
        assert.deepEqual(init.headers, { accept: 'application/json' });
        const next = structuredClone(health); transform(next, ++polls);
        assert.equal(validateContract('healthz', next).ok, true);
        return Response.json(next, { headers: { [APP_ORIGIN_HEADER]: 'app' } });
      }
      probes++;
      return new Response('{}', { status: 401 });
    } },
  };
}
test('JOED-59 smoke: settled config and a gateway confirmed on only the third poll pass; access probes run once', async () => {
  const fixture = smokeFixture((health, poll) => {
    if (poll === 3) health.gateway = { confirmed: true, checkAgeSeconds: 0, reason: null };
  });
  const result = await smokeRelease('https://board.example.invalid/joe/', active, fixture.options);
  assert.equal(result.ok, true); assert.equal(result.feeds['fleet-config'].ageSeconds, OLD_FLEET_AGE_SECONDS);
  assert.equal(fixture.polls(), 3); assert.deepEqual(fixture.waits, [10000, 10000]);
  assert.equal(fixture.probes(), 2 * (PROTECTED_READS.length + 4));
});
test('JOED-59 smoke: gateway confirmation is retained while waiting for fresh feeds', async () => {
  const fixture = smokeFixture((health, poll) => {
    if (poll === 1) {
      health.gateway = { confirmed: true, checkAgeSeconds: 0, reason: null };
      health.feeds.history = { state: 'stale', ageSeconds: 60, reason: 'snapshot_stale' };
    }
  });
  assert.equal((await smokeRelease('https://board.example.invalid/joe/', active, fixture.options)).ok, true);
  assert.equal(fixture.polls(), 2);
});
for (const fault of ['gateway never confirmed', 'fleet fresh label', 'fleet contract_invalid', 'fleet absent', 'data stale', 'history stale', 'snapshot stale']) {
  test(`JOED-59 smoke: ${fault} times out as feeds_not_ready without access probes`, async () => {
    const fixture = smokeFixture(health => {
      if (fault !== 'gateway never confirmed') health.gateway = { confirmed: true, checkAgeSeconds: 0, reason: null };
      if (fault === 'fleet fresh label') health.feeds['fleet-config'].state = 'fresh';
      if (fault === 'fleet contract_invalid') health.feeds['fleet-config'] = { state: 'broken', ageSeconds: OLD_FLEET_AGE_SECONDS, reason: 'contract_invalid' };
      if (fault === 'fleet absent') health.feeds['fleet-config'] = { state: 'not reported', ageSeconds: null, reason: 'feed_not_received' };
      for (const name of ['data', 'history']) if (fault === `${name} stale`) health.feeds[name] = { state: 'stale', ageSeconds: 60, reason: 'snapshot_stale' };
      if (fault === 'snapshot stale') health.snapshotAgeSeconds = 60;
    });
    await assert.rejects(smokeRelease('https://board.example.invalid/joe/', active, fixture.options), /^Error: feeds_not_ready$/);
    assert.equal(fixture.polls(), 16); assert.deepEqual(fixture.waits, Array(15).fill(10000));
    assert.equal(fixture.probes(), 0);
  });
}
test('JOED-59 smoke: zero wait checks once; custom wait ends at its bound; allowUnreported still skips readiness', async () => {
  for (const [maxWaitSeconds, polls, waits] of [[0, 1, []], [15, 3, [10000, 5000]]]) {
    const fixture = smokeFixture();
    await assert.rejects(smokeRelease('https://board.example.invalid/joe/', active, { ...fixture.options, maxWaitSeconds }), /feeds_not_ready/);
    assert.equal(fixture.polls(), polls); assert.deepEqual(fixture.waits, waits);
  }
  const fixture = smokeFixture();
  assert.equal((await smokeRelease('https://board.example.invalid/joe/', active, { ...fixture.options, allowUnreported: true })).ok, true);
  assert.equal(fixture.polls(), 1); assert.deepEqual(fixture.waits, []);
  for (const maxWaitSeconds of [-1, 601, 1.5, NaN, '150']) await assert.rejects(smokeRelease('https://board.example.invalid/joe/', active, { maxWaitSeconds }), /smoke_wait_invalid/);
});
test('JOED-59 smoke: later polls still enforce release, schema, origin and authentication checks', async () => {
  for (const [failure, reason] of [['release', 'release_mismatch'], ['schema', 'health_contract_invalid'], ['origin', 'app_origin_not_proven'], ['auth', 'auth_required']]) {
    const fixture = smokeFixture();
    let polls = 0;
    const fetcher = async (url, init) => {
      if (++polls === 1) return fixture.options.fetcher(url, init);
      if (failure === 'auth') return new Response('', { status: 302 });
      const response = await fixture.options.fetcher(url, init), health = await response.json();
      if (failure === 'release') health.version = oldRelease.version;
      if (failure === 'schema') health.schema = 'unknown';
      return Response.json(health, { headers: failure === 'origin' ? {} : { [APP_ORIGIN_HEADER]: 'app' } });
    };
    await assert.rejects(smokeRelease('https://board.example.invalid/joe/', active, { ...fixture.options, fetcher }), new RegExp(`^Error: ${reason}$`));
    assert.equal(polls, 2); assert.equal(fixture.probes(), 0);
  }
});
test('JOED-59 smoke CLI: positional invocation defaults to 150 seconds; wait flag is bounded and fail-closed', async t => {
  const preload = join(temporary(t), 'smoke-clock.mjs');
  const fixture = structuredClone(samples.healthz);
  Object.assign(fixture, { version: active.version, versionScheme: active.version_scheme, snapshotAgeSeconds: 1 });
  for (const name of ['data', 'history', 'fleet-config']) fixture.feeds[name] = {
    state: name === 'fleet-config' ? 'current' : 'fresh',
    ageSeconds: name === 'fleet-config' ? OLD_FLEET_AGE_SECONDS : 1,
    reason: null,
  };
  fs.writeFileSync(preload, `import timers from 'node:timers/promises';
import { syncBuiltinESMExports } from 'node:module';
let elapsed = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => elapsed } });
timers.setTimeout = async ms => { elapsed += ms; };
syncBuiltinESMExports();
globalThis.fetch = async url => {
  if (url.pathname !== '/joe/healthz') return new Response('{}', { status: 401 });
  const health = ${JSON.stringify(fixture)};
  health.gateway = elapsed === 150000 ? { confirmed: true, checkAgeSeconds: 0, reason: null }
    : { confirmed: false, checkAgeSeconds: 70, reason: 'gateway_unconfirmed' };
  return Response.json(health, { headers: { 'x-joedesk-origin': 'app' } });
};\n`);
  const execute = promisify(execFile);
  const run = flags => execute(process.execPath, ['--import', preload, 'scripts/smoke-release.mjs',
    'https://board.example.invalid/joe/', active.version_scheme, active.version, ...flags], { encoding: 'utf8', timeout: 10000 });
  const [defaultCLI, ...short] = await Promise.allSettled([run([]), run(['--max-wait-seconds', '0']), run(['--max-wait-seconds', '20'])]);
  assert.equal(defaultCLI.status, 'fulfilled', defaultCLI.reason?.stderr);
  assert.equal(JSON.parse(defaultCLI.value.stdout).ok, true);
  for (const { reason } of short) {
    assert.equal(reason?.code, 1); assert.equal(reason.stderr.trim(), 'feeds_not_ready');
  }
  const invalid = [['--max-wait-seconds', '-1'], ['--max-wait-seconds', '601'], ['--max-wait-seconds', '1.5'],
    ['--max-wait-seconds'], ['--unexpected', '0'], ['extra']];
  for (let i = 0; i < invalid.length; i += 3) {
    for (const { reason } of await Promise.allSettled(invalid.slice(i, i + 3).map(run))) {
      assert.equal(reason?.code, 1); assert.equal(reason.stderr.trim(), 'release_smoke_failed');
      assert.equal(reason.stdout, '');
    }
  }
});
test('P6 normal build verifies pinned offline bundle/closure; corruption, extra, missing and untracked fail', t => {
  execFileSync(process.execPath, ['scripts/check-release.mjs'], { stdio: 'pipe' });
  const root = temporary(t);
  const files = read('release/closure.json').files;
  for (const name of [...files.map(f => f.path), 'release/closure.json', 'scripts/check-release.mjs']) {
    const target = join(root, name); fs.mkdirSync(join(target, '..'), { recursive: true });
    fs.copyFileSync(new URL('../' + name, import.meta.url), target);
  }
  const run = () => spawnSync(process.execPath, [join(root, 'scripts/check-release.mjs')], { encoding: 'utf8' });
  assert.equal(run().status, 0);
  const missingFlag = spawnSync(process.execPath, [join(root, 'scripts/check-release.mjs'), '--release-set', 'record.json'], { encoding: 'utf8' });
  assert.equal(missingFlag.status, 1);
  assert.equal(missingFlag.stderr, 'release-check: adoption_usage\n');
  const closurePath = join(root, 'release/closure.json'), closureBytes = fs.readFileSync(closurePath);
  const checkerPath = join(root, 'scripts/check-release.mjs'), checkerSource = fs.readFileSync(checkerPath, 'utf8');
  for (const candidate_version of [oldRelease.version, undefined]) {
    const closure = { ...JSON.parse(closureBytes), candidate_version };
    const bytes = JSON.stringify(closure, null, 2) + '\n';
    fs.writeFileSync(closurePath, bytes);
    // Reseal only this fixture so the checker reaches candidate validation.
    const pin = createHash('sha256').update(bytes).digest('hex');
    fs.writeFileSync(checkerPath, checkerSource.replace(/export const CLOSURE_SHA256 = '[a-f0-9]{64}';/, `export const CLOSURE_SHA256 = '${pin}';`));
    const rejected = run();
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /release-check: closure_candidate_mismatch/);
  }
  fs.writeFileSync(closurePath, closureBytes);
  fs.writeFileSync(checkerPath, checkerSource);
  // The remaining cases keep the same checker pin. Exercise its public
  // API on each mutation without starting another Node process per file.
  const check = () => checkRelease({ root });
  assert.equal(check().ok, true);
  for (const name of ['public/joe/app.js', 'public/joe/vendor/calver/version.js', 'public/joe/vendor/calver/manifest.json']) {
    const file = join(root, name), original = fs.readFileSync(file);
    const changed = Buffer.from(original);
    changed[0] ^= 1;
    fs.writeFileSync(file, changed);
    assert.throws(check, { message: 'closure_payload_mismatch' }, name);
    fs.writeFileSync(file, original);
  }
  for (const name of ['public/joe/extra.js', 'public/joe/vendor/calver/extra.js']) {
    const file = join(root, name);
    fs.writeFileSync(file, '');
    assert.throws(check, { message: 'closure_extra_or_missing' });
    fs.unlinkSync(file);
  }
  const target = join(root, 'public/joe/app.js');
  fs.renameSync(target, join(root, 'app.js'));
  assert.throws(check, { message: 'closure_extra_or_missing' });
  fs.renameSync(join(root, 'app.js'), target);
  for (const name of ['public', 'public/joe', 'contracts', 'release', 'server', 'release/closure.json']) {
    const path = join(root, name), saved = join(root, 'original');
    fs.renameSync(path, saved);
    fs.symlinkSync(saved, path);
    assert.throws(check, /closure_(?:real_directory|regular_files)_required/, name);
    fs.unlinkSync(path);
    fs.renameSync(saved, path);
  }
  fs.symlinkSync('missing', join(root, '.git'));
  assert.throws(check, { message: 'closure_git_marker_invalid' });
  fs.unlinkSync(join(root, '.git'));
  assert.equal(check().ok, true);
  execFileSync('git', ['init', '-q', root], { stdio: 'pipe' });
  assert.throws(check, { message: 'closure_tracking_check_failed' });
  fs.appendFileSync(closurePath, '\n');
  assert.throws(check, { message: 'closure_manifest_pin_mismatch' });
});

test('release reservations stop before unsafe sequences and enforce exact UTC and channel strings', () => {
  const prior = { ...next, version: '991231235958.0.0', release_sequence: Number.MAX_SAFE_INTEGER - 1 };
  const last = reserveVersion(prior, '2099-12-31T23:59:59Z');
  assert.equal(last.release_sequence, Number.MAX_SAFE_INTEGER);
  assert.equal(last.version, '991231235959.0.0');
  assert.throws(() => reserveVersion({ ...prior, release_sequence: last.release_sequence }, '2099-12-31T23:59:59Z'), /sequence_required/);
  for (const utc of [['2099-12-31T23:59:59Z'], '2099-12-31T23:59:59.000Z', '2100-01-01T00:00:00Z'])
    assert.throws(() => reserveVersion(prior, utc), /reservation_utc_second/);
  for (const channel of [true, {}, ' ', 'stable\n', 'stable beta']) {
    const bad = { ...prior, release_channel: channel };
    assert.throws(() => reserveVersion(bad, '2099-12-31T23:59:59Z'), /sequence_required/);
    assert.throws(() => compareReleases(bad, bad), /channel_mismatch/);
  }
  for (const value of [null, undefined, {}, { version: 123 }]) assert.throws(() => parseVersion(value), /version_required/);
});

test('release anchor orders exactly one legacy era and forbids reusing either boundary at another sequence', () => {
  const anchor = prep.anchor, legacy = legacyDeployed;
  const first = { ...next, version: anchor.first_calendar_version, release_sequence: anchor.first_calendar_sequence };
  const before = { ...legacy, release_sequence: legacy.release_sequence - 1, version: '26.09.14.17.40' };
  const after = { ...first, release_sequence: first.release_sequence + 1, version: '261016151219.0.0' };
  for (const [a, b] of [[legacy, first], [before, after], [before, first]]) {
    assert.equal(compareReleases(a, b, anchor), -1);
    assert.equal(compareReleases(b, a, anchor), 1);
  }
  for (const [a, b] of [[{ ...before, version: legacy.version }, first], [{ ...before, version: '26.10.01' }, first],
    [legacy, { ...after, version: first.version }], [legacy, { ...first, version: after.version }]]) {
    assert.throws(() => compareReleases(a, b, anchor), /anchor_mismatch/);
    assert.throws(() => compareReleases(b, a, anchor), /anchor_mismatch/);
  }
  const old = { ...before, version_scheme: 'legacy', version: '9007199254740993.2.0' };
  assert.throws(() => compareReleases(legacy, old, anchor), /migration_anchor_required/);
  assert.throws(() => compareReleases(old, legacy, anchor), /migration_anchor_required/);
  const oldAnchor = { ...anchor, legacy_scheme: 'legacy', last_legacy_version: '9007199254740993.10.0' };
  assert.equal(compareReleases(old, after, oldAnchor), -1);
  assert.throws(() => compareReleases({ ...old, version: '9007199254740994.0.0' }, after, oldAnchor), /anchor_mismatch/);
});

test('migration preflights the exact clock skew and leaves failed stages retryable without changing existing stores', t => {
  const root = temporary(t), source = join(root, 'v1'), backup = join(root, 'backup'), destination = join(root, 'stage');
  fs.mkdirSync(source);
  fs.writeFileSync(join(source, 'data.json'), '{"schema":"inspr.joe.household.v1"}');
  const manifest = backupStore({ source, destination: backup, boardSchema: 'v1' });
  const migrate = receivedAt => migrateToV2({ backup, destination, snapshot: ingress(), receivedAt });
  const earlier = ms => new Date(Date.parse(NOW) - ms).toISOString();
  for (const invalid of [null, [NOW], '2026-02-29T00:00:00.000Z', '2026-10-14T17:42:22Z'])
    assert.throws(() => migrate(invalid), /migration_receipt_required/);
  assert.throws(() => migrate(earlier(5001)), /migration_requires_valid_v2_producer/);
  assert.equal(fs.existsSync(destination), false);
  const open = fs.openSync;
  // Account stores absorb their own errors. A data-only restart would pass.
  for (const name of ['account-history-state.json', 'account-closes-state.json', 'history-state.json']) {
    const fault = t.mock.method(fs, 'openSync', function(file, ...args) {
      if (file === join(destination, name + '.next')) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
      return open.call(this, file, ...args);
    });
    assert.throws(() => migrate(NOW), /migration_acceptance_failed/, name);
    fault.mock.restore();
    assert.equal(fs.existsSync(destination), false);
    assert.deepEqual(verifyBackup(backup), manifest);
  }
  assert.equal(migrate(earlier(5000)).seq, ingress().seq);
  const staged = fs.readFileSync(join(destination, 'data-state.json'));
  assert.equal(JSON.parse(staged).feed.value.receivedAt, earlier(5000));
  assert.throws(() => migrate(NOW), /EEXIST/);
  assert.deepEqual(fs.readFileSync(join(destination, 'data-state.json')), staged);
});

test('verification rejects ambiguous schema names and restore consumes verified bytes once', t => {
  const root = temporary(t), source = join(root, 'v1'), backup = join(root, 'backup'), destination = join(root, 'restore');
  fs.mkdirSync(source);
  const body = '{"schema":"inspr.joe.household.v1"}';
  fs.writeFileSync(join(source, 'data.json'), body);
  for (const boardSchema of [['v1'], 'constructor', '__proto__', null])
    assert.throws(() => backupStore({ source, destination: backup, boardSchema }), /backup_schema_required/);
  fs.symlinkSync(source, join(root, 'alias'));
  assert.throws(() => backupStore({ source, destination: join(root, 'alias', 'child'), boardSchema: 'v1' }), /overlaps/);
  fs.mkdirSync(join(source, 'subdir'));
  fs.symlinkSync(join(source, 'subdir'), join(root, 'nested'));
  assert.throws(() => backupStore({ source, destination: root + '/nested/../child', boardSchema: 'v1' }), /overlaps/);
  fs.rmdirSync(join(source, 'subdir'));
  const manifest = backupStore({ source, destination: backup, boardSchema: 'v1' });
  const file = join(backup, 'backup-manifest.json');
  for (const invalid of [null, { ...manifest, boardSchema: ['v1'] }, { ...manifest, boardSchema: '__proto__' }]) {
    fs.writeFileSync(file, JSON.stringify(invalid));
    assert.throws(() => verifyBackup(backup), /backup_manifest_invalid/);
  }
  fs.writeFileSync(file, JSON.stringify(manifest));
  const mkdir = fs.mkdirSync;
  t.mock.method(fs, 'mkdirSync', function(dir, ...args) {
    if (dir === destination) fs.writeFileSync(join(backup, 'data.json'), 'changed after verification');
    return mkdir.call(this, dir, ...args);
  });
  restoreStore({ backup, destination, boardSchema: 'v1' });
  assert.equal(fs.readFileSync(join(destination, 'data.json'), 'utf8'), body);
  assert.throws(() => verifyBackup(backup), /backup_digest_mismatch/);
});

test('v2 backup and restore preserve full v3 history beyond one page and the old 16 MiB file limit', t => {
  const root = temporary(t), { source } = release39Store(root), backup = join(root, 'backup'), destination = join(root, 'restore');
  const at = i => new Date(Date.parse(NOW) - (10000 - i) * 1200000).toISOString();
  const desk = { money: { equity: { amount: '1.00000001', currency: 'EUR' } },
    accounting: { periodStart: at(0), method: 'execution-fifo-net-current-fx', detail: '界'.repeat(240) } };
  const points = Array.from({ length: 10001 }, (_, i) => ({ t: at(i), desks: { j: desk, joe: desk }, totals: {} }));
  const history = { schema: samples.history.schema, seq: 5, generatedAt: NOW, receivedAt: NOW, points };
  // Every row has the same encoded width. Locate the actual byte boundary
  // and change just one fixed-width timestamp in the serialized fixture.
  measureHistory(history);
  const file = join(source, 'history-state.json'), bytes = Buffer.from(JSON.stringify(historyEnvelope(history)));
  const rowBytes = Buffer.byteLength(JSON.stringify(points[0])) + 1;
  const split = Math.floor((CONTRACTS.limits.history - measureHistory({ ...history, points: [] })) / rowBytes);
  assert.ok(measureHistory({ ...history, points: points.slice(0, split) }) <= CONTRACTS.limits.history);
  assert.ok(measureHistory({ ...history, points: points.slice(0, split + 1) }) > CONTRACTS.limits.history);
  const offset = bytes.indexOf(at(split));
  assert.ok(offset > 0);
  bytes.write(at(split - 1), offset);
  fs.writeFileSync(file, bytes);
  assert.throws(() => backupStore({ source, destination: backup, boardSchema: 'v2' }), /backup_schema_mismatch/);
  bytes.write(at(split), offset);
  fs.writeFileSync(file, bytes);
  assert.ok(history.sizeBytes > 16 * 1024 * 1024);
  const manifest = backupStore({ source, destination: backup, boardSchema: 'v2' });
  assert.equal(manifest.files.find(f => f.name === 'history-state.json').size, history.sizeBytes);
  restoreStore({ backup, destination, boardSchema: 'v2' });
  assert.deepEqual(fs.readFileSync(join(destination, 'history-state.json')), fs.readFileSync(join(source, 'history-state.json')));
  const reopened = createReadModel({ dataDir: destination, clock: () => NOW }).feeds().history;
  assert.equal(reopened.reason, null);
  assert.equal(reopened.value.points[0].t, at(0));
  assert.equal(reopened.value.points.at(-1).t, NOW);
  fs.truncateSync(join(source, 'history-state.json'), 32 * 1024 * 1024 + 1);
  assert.throws(() => backupStore({ source, destination: join(root, 'oversized'), boardSchema: 'v2' }), /backup_file_invalid/);
});

function closeLedger() {
  const close = { equityClose: { amount: '0.00000001', currency: 'EUR' },
    observedAt: '2026-10-24T22:00:00.000Z', basis: '[null,"period","method"]' };
  return { format: 'joedesk.desk-closes-store.v1', value: { schema: 'inspr.joe.desk-closes.v1',
    timeZone: 'Europe/Vienna', days: [{ date: '2026-10-25', desks: { joe: close } }] } };
}

test('backfilled account and sparse desk closes retain journals, retry files and damaged evidence byte for byte', t => {
  const root = temporary(t), { source } = release39Store(root), backup = join(root, 'backup'), destination = join(root, 'restore');
  fs.renameSync(join(source, 'account-history-state.json'), join(source, 'account-history.json'));
  for (const name of ['account-history.json', 'desk-closes-state.json']) {
    const store = name === 'account-history.json' ? JSON.parse(fs.readFileSync(join(source, name))) : closeLedger();
    const marker = { at: NOW, reason: 'contract_invalid', preservedAs: name + '.damaged-' + NOW + '-2' };
    fs.writeFileSync(join(source, name), JSON.stringify({ ...store, discontinuity: marker }));
    fs.writeFileSync(join(source, name + '.discontinuity.json'), JSON.stringify(marker));
    for (const evidence of [marker.preservedAs, name + '.next', name + '.discontinuity.json.next'])
      fs.writeFileSync(join(source, evidence), Buffer.from([255, 0, 123]));
  }
  const manifest = backupStore({ source, destination: backup, boardSchema: 'v2' });
  assert.deepEqual(verifyBackup(backup), manifest);
  restoreStore({ backup, destination, boardSchema: 'v2' });
  for (const name of fs.readdirSync(source))
    assert.deepEqual(fs.readFileSync(join(destination, name)), fs.readFileSync(join(source, name)));
  const account = createReadModel({ dataDir: destination }).accountHistory();
  assert.equal(account.points.length, 1);
  assert.equal(account.discontinuity.preservedAs, 'account-history.json.damaged-' + NOW + '-2');
  fs.copyFileSync(join(source, 'account-history.json'), join(source, 'account-history-state.json'));
  assert.throws(() => backupStore({ source, destination: join(root, 'ambiguous'), boardSchema: 'v2' }), /backup_schema_mismatch/);
});

test('desk close validation rejects invalid dates, basis, money, metadata and conflicting loss markers', t => {
  const root = temporary(t), { source } = release39Store(root), name = 'desk-closes-state.json';
  const marker = { at: NOW, reason: 'contract_invalid', preservedAs: name + '.damaged-' + NOW };
  fs.writeFileSync(join(source, name + '.discontinuity.json'), JSON.stringify(marker));
  for (const change of [
    (s, day, close) => { close.observedAt = '2026-10-24T21:59:59.999Z'; },
    (s, day, close) => { close.basis = '[]'; },
    (s, day, close) => { close.basis = '{'; },
    (s, day, close) => { close.equityClose.amount = '0.000000001'; },
    (s, day) => { day.desks = {}; },
    (s, day) => { s.value.days.push(day); },
    s => { s.extra = true; },
    s => { s.discontinuity = { ...marker, preservedAs: marker.preservedAs + '-1' }; },
    s => { s.discontinuity = { ...marker, at: '2026-10-14T17:42:22.001Z' }; },
  ]) {
    const stored = closeLedger(), day = stored.value.days[0];
    change(stored, day, day.desks.joe);
    fs.writeFileSync(join(source, name), JSON.stringify(stored));
    assert.throws(() => backupStore({ source, destination: join(root, 'bad'), boardSchema: 'v2' }), /contract_invalid|backup_schema_mismatch/);
  }
  assert.equal(fs.existsSync(join(root, 'bad')), false);
});

test('backup rejects invalid primary store metadata and invalid UTF-8 before creating any files', t => {
  const root = temporary(t), { source } = release39Store(root), destination = join(root, 'invalid');
  for (const [file, change] of [
    ['data-state.json', s => { delete s.cells; }],
    ['data-state.json', s => { s.gatewayProgress.initialAgeMs = -1; }],
    ['data-state.json', s => { s.feed.generatedAdvancedAt = '2026-10-14T17:42:22.001Z'; }],
    ['history-state.json', s => { s.value.sizeBytes++; }],
    ['results-state.json', s => { delete s.feed.generatedAdvancedAt; }],
    ['fleet-receipt.json', s => { s.receivedAt = 'bad'; }],
    ['feed-rejections.json', s => { s.data = 'unknown'; }],
    ['history-continuity.json', s => { s.historySeq = null; s.intervals = [[NOW, '2026-10-15T00:00:00.000Z']]; }],
  ]) {
    const path = join(source, file), before = fs.readFileSync(path), stored = JSON.parse(before);
    change(stored);
    fs.writeFileSync(path, JSON.stringify(stored));
    assert.throws(() => backupStore({ source, destination, boardSchema: 'v2' }), /backup_schema_mismatch/, file);
    fs.writeFileSync(path, before);
  }
  const file = join(source, 'data-state.json'), bytes = fs.readFileSync(file);
  const offset = bytes.indexOf('"label":"');
  assert.ok(offset > 0);
  bytes[offset + 9] = 255;
  fs.writeFileSync(file, bytes);
  assert.throws(() => backupStore({ source, destination, boardSchema: 'v2' }), /invalid_utf8/);
  assert.equal(fs.existsSync(destination), false);
});
