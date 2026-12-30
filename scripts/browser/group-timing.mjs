// Group labels are emitted verbatim in a single Markdown table cell.
export function validGroupName(name) {
  return typeof name === 'string' && name.length > 0 && name === name.trim() && !/[|\r\n]/.test(name);
}

// Read only the append-only gate logs: this also counts checks inside shared
// audits and screenshots captured directly, without wrapping either operation.
export function createGroupTiming({ results, shots, now = () => performance.now() }) {
  const groups = new Map();
  const started = now();
  let active = 'setup', since = started, invalidClock = !Number.isFinite(started);
  let checks = results.length, screenshots = shots.length, shrank = false, report;

  function close(at) {
    // Report this only at finish. Entering cleanup or the worker join
    // must still succeed so every browser gets torn down.
    shrank ||= results.length < checks || shots.length < screenshots;
    invalidClock ||= !Number.isFinite(at) || at < since || !Number.isFinite(at - started);
    const group = groups.get(active) ?? { name: active, ms: 0, checks: 0, screenshots: 0 };
    if (!invalidClock) group.ms += at - since;
    group.checks += results.length - checks;
    group.screenshots += shots.length - screenshots;
    groups.set(active, group);
    since = at;
    checks = results.length;
    screenshots = shots.length;
  }

  return {
    // Call only for a selected block. A later block with the same name adds
    // to its existing row; skipped blocks never open a row or close the last.
    enter(name) {
      if (report) throw new Error('Group timing already finished');
      close(now());
      active = name;
    },
    finish() {
      if (!report) {
        const ended = now();
        close(ended);
        if (shrank) throw new Error('Browser gate logs must be append-only');
        if (invalidClock) throw new Error('Browser group clock must be finite and monotonic');
        for (const name of groups.keys()) if (!validGroupName(name)) throw new Error('Invalid browser group name');
        // Stable sort preserves first entry order for ties, including zero-duration groups.
        report = { totalMs: ended - started, groups: [...groups.values()].sort((a, b) => b.ms - a.ms) };
      }
      return report;
    },
  };
}

function validCheckName(name) {
  return typeof name === 'string' && name.trim() !== '';
}

// Only workers supply names for compact passing AC strings. Failed checks
// stay in the log as records and do not consume a name.
function validateChecks(results, passedNames) {
  if (!Array.isArray(passedNames)) throw new Error('Invalid browser check names');
  let passed = 0;
  for (let i = 0; i < results.length; i++) {
    // The gates' filter(r => !r.ok) skips holes and can see inherited slots.
    const row = Object.hasOwn(results, i) ? results[i] : undefined;
    if (typeof row === 'string') {
      if (!Object.hasOwn(passedNames, passed) || !validCheckName(passedNames[passed])) {
        throw new Error('Invalid browser check names');
      }
      passed++;
    } else if (!row || typeof row !== 'object' || Array.isArray(row) ||
        !Object.hasOwn(row, 'ok') || typeof row.ok !== 'boolean' ||
        !Object.hasOwn(row, 'name') || !validCheckName(row.name)) {
      throw new Error(`Invalid browser check at index ${i}`);
    }
  }
  if (passed !== passedNames.length) throw new Error('Invalid browser check names');
}

// Check local and worker timing rows against the actual logs before accepting
// any evidence. Repeated blocks must already be summed into one row.
export function reportedGroups(report) {
  const { timing, results, shots } = report;
  if (!Array.isArray(timing?.groups) || !Array.isArray(results) || !Array.isArray(shots) ||
      !Number.isFinite(timing.totalMs) || timing.totalMs < 0) throw new Error('Invalid browser worker report');
  const names = new Set();
  let checks = 0, screenshots = 0, elapsed = 0;
  for (const row of timing.groups) {
    if (!validGroupName(row?.name) || names.has(row.name) || !Number.isFinite(row.ms) || row.ms < 0 ||
        !Number.isSafeInteger(row.checks) || row.checks < 0 || !Number.isSafeInteger(row.screenshots) || row.screenshots < 0) {
      throw new Error('Invalid browser group timing');
    }
    names.add(row.name);
    elapsed += row.ms;
    checks += row.checks;
    screenshots += row.screenshots;
  }
  if (checks !== results.length || screenshots !== shots.length) throw new Error('Browser worker counts do not match its logs');
  // Rows partition the same monotonic clock. Allow sub-microsecond
  // floating point differences when repeated blocks are summed and sorted.
  if (Math.abs(elapsed - timing.totalMs) > 0.001) throw new Error('Browser worker times do not match its total');
  validateChecks(results, Object.hasOwn(report, 'passedNames') ? report.passedNames : []);
  return names;
}

// One value-free Markdown table for both stdout and the QA index. Only group
// names, wall time and counts are included; no check details or capture paths.
export function groupTimingTable({ totalMs, groups }) {
  const seconds = ms => (ms / 1000).toFixed(3);
  return `## Time per group

Wall time: ${seconds(totalMs)} s (setup through cleanup). Repeated blocks are summed.

| Group | Seconds | Checks | Screenshots | Share |
| --- | ---: | ---: | ---: | ---: |
${groups.map(g => `| ${g.name} | ${seconds(g.ms)} | ${g.checks} | ${g.screenshots} | ${totalMs ? `${(g.ms / totalMs * 100).toFixed(1)}%` : '—'} |`).join('\n')}
`;
}
