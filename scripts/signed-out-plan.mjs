// Checkout-only planning: no browser, fixture server or page imports.
// Manual redirects become opaqueredirect in the browser. Keep them in one
// path so the full reason sweeps also reach a non-redirect transport branch.
export const nativeAuthPaths = Object.freeze({
  '302 to SSO': 'redirect', '303 to SSO': 'redirect', opaqueredirect: 'redirect',
  '401': 'status', '403': 'status',
  'HTML content type': 'html-content-type', 'HTML body': 'html-body', 'HTML fragment': 'html-body',
});

const USAGE = 'Signed-out matrix: use --full or --subset, optionally --full --parallel N or --full --shard K/N --report FILE';
const MAX_SHARDS = 16;

// JOED-190: --parallel N runs the full matrix as N shard processes; --shard K/N
// is one such process. The subset stays in one process because its cross-shape
// DOM invariant compares captures across shapes.
export function parseSignedOutOptions(args) {
  const options = { mode: null, parallel: null, shard: null, report: null };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--full' || arg === '--subset') {
      if (options.mode) throw new Error(USAGE);
      options.mode = arg.slice(2);
    } else if (arg === '--parallel' || arg === '--shard' || arg === '--report') {
      const key = arg.slice(2), value = args[++i];
      if (value === undefined || value.startsWith('--') || options[key] !== null) throw new Error(USAGE);
      options[key] = value;
    } else throw new Error(USAGE);
  }
  options.mode ??= 'full';
  if ((options.parallel !== null || options.shard !== null) && options.mode !== 'full') throw new Error(`${USAGE} (shards need the full matrix)`);
  if (options.parallel !== null && options.shard !== null) throw new Error(USAGE);
  if (options.report !== null && options.shard === null) throw new Error(USAGE);
  if (options.parallel !== null) {
    if (!/^[1-9][0-9]?$/.test(options.parallel) || Number(options.parallel) < 2 || Number(options.parallel) > MAX_SHARDS) throw new Error(USAGE);
    options.parallel = Number(options.parallel);
  }
  if (options.shard !== null) {
    const match = /^([1-9][0-9]?)\/([1-9][0-9]?)$/.exec(options.shard);
    if (!match) throw new Error(USAGE);
    const index = Number(match[1]), count = Number(match[2]);
    if (count < 2 || count > MAX_SHARDS || index > count || !options.report) throw new Error(USAGE);
    options.shard = { index, count };
  }
  return options;
}

export function parseSignedOutArgs(args) {
  return parseSignedOutOptions(args).mode;
}

export function planSignedOutMatrix({ mode = 'full', widths, shapes, reasons, screens, endpoints }) {
  if (!['full', 'subset'].includes(mode)) throw new Error(`Unknown signed-out matrix mode: ${mode}`);
  for (const [name, list] of Object.entries({ widths, shapes, reasons, screens, endpoints })) {
    if (!Array.isArray(list) || !list.length) throw new Error(`Signed-out matrix requires nonempty ${name}`);
    const values = new Set(list);
    if (values.size !== list.length || values.has(undefined) || values.has(null)) {
      throw new Error(`Signed-out matrix requires distinct, defined ${name}`);
    }
  }
  const fullShapes = [];
  const sampledReasons = ['refresh_failed', 'feed_not_received'];
  if (mode === 'subset') {
    for (const shape of shapes) {
      if (!Object.hasOwn(nativeAuthPaths, shape)) throw new Error(`Unclassified native auth shape: ${shape}`);
    }
    for (const path of ['redirect', 'status', 'html-content-type', 'html-body']) {
      const shape = shapes.find(shape => nativeAuthPaths[shape] === path);
      if (shape) fullShapes.push(shape);
    }
    for (const reason of sampledReasons) {
      if (!reasons.includes(reason)) throw new Error(`Signed-out subset requires sampled reason: ${reason}`);
    }
  }
  const views = widths.map((width, index) => {
    const fullShape = mode === 'full' ? null : fullShapes[index % fullShapes.length];
    const sampledReason = mode === 'full' ? reasons[index % reasons.length] : sampledReasons[index % sampledReasons.length];
    return { width, fullShape, sampledReason,
      matrix: shapes.map(shape => ({ shape,
        reasons: mode === 'full' || shape === fullShape ? [null, ...reasons] : [null, sampledReason] })),
      opaque: endpoints.flatMap(endpoint => screens.map(screen => ({ endpoint, screen }))),
      // Fresh documents with identical inputs make the cross-shape DOM
      // invariant independent of the preceding matrix's interaction history.
      invariant: mode === 'subset' ? shapes.flatMap(shape => screens.map(screen => ({ shape, screen }))) : [] };
  });
  const matrixCases = views.reduce((n, view) => n + view.matrix.reduce((m, entry) => m + entry.reasons.length * screens.length, 0), 0);
  if (mode === 'subset' && new Set(views.map(view => nativeAuthPaths[view.fullShape])).size < 2) {
    throw new Error('Signed-out subset requires at least two distinct auth paths across widths');
  }
  const opaqueCases = views.reduce((n, view) => n + view.opaque.length, 0);
  const invariantCases = views.reduce((n, view) => n + view.invariant.length, 0);
  return { mode, shapes: [...shapes], screens: [...screens], views, matrixCases, opaqueCases, invariantCases,
    caseCount: matrixCases + opaqueCases + invariantCases };
}

// One check() tag per planned case, in execution order. The browser records
// the tags it actually checked; shard merges compare against this list.
export function signedOutCaseTags(plan) {
  const tags = [];
  for (const { width, matrix, opaque, invariant, sampledReason } of plan.views) {
    for (const { shape, reasons } of matrix) for (const reason of reasons) {
      const prefix = `${width}/${shape}/${reason}/`;
      for (const screen of plan.screens) tags.push(prefix + screen);
    }
    for (const { endpoint, screen } of opaque) tags.push(`${width}/opaque-only/${endpoint}/${screen}`);
    for (const { shape, screen } of invariant) tags.push(`${width}/${shape}/${sampledReason}/${screen}: cross-shape DOM invariant`);
  }
  return tags;
}

// Keep whole widths and the four CI shards' half-width auth blocks when
// the opaque tail is at most half a shape per width. Otherwise even equal
// numbers of shapes can be skewed. Balance complete screen sweeps instead.
export function shardSignedOutPlan(plan, index, count) {
  if (plan.mode !== 'full' || plan.shard) throw new Error('Signed-out shards require the full matrix');
  const blocks = plan.views.reduce((n, view) => n + view.matrix.length, 0);
  const limit = Math.min(MAX_SHARDS, blocks);
  if (!Number.isInteger(count) || count < 2 || count > limit) throw new Error(`Signed-out shard count must be 2..${limit}`);
  if (!Number.isInteger(index) || index < 1 || index > count) throw new Error(`Signed-out shard index must be 1..${count}`);
  const whole = plan.views.length % count === 0 ||
    (count === 4 && plan.views.length === 2 && blocks % count === 0 && plan.opaqueCases <= plan.matrixCases / blocks);
  const units = whole ? blocks : (plan.matrixCases + plan.opaqueCases) / plan.screens.length;
  const lo = Math.floor((index - 1) * units / count), hi = Math.floor(index * units / count);
  let end = 0;
  function take(items, stride = 1) {
    const start = end;
    end += items.length / stride;
    if (end <= lo || start >= hi) return [];
    return items.slice(Math.max(0, lo - start) * stride, (hi - start) * stride);
  }
  const views = plan.views.flatMap(view => {
    const matrix = whole ? take(view.matrix) : view.matrix.flatMap(entry => {
      const reasons = take(entry.reasons);
      return reasons.length ? [{ ...entry, reasons }] : [];
    });
    const opaque = whole ? (matrix.length && end <= hi ? view.opaque : []) : take(view.opaque, plan.screens.length);
    return matrix.length || opaque.length ? [{ ...view, matrix, opaque, invariant: [] }] : [];
  });
  const matrixCases = views.reduce((n, view) => n + view.matrix.reduce((m, entry) => m + entry.reasons.length * plan.screens.length, 0), 0);
  const opaqueCases = views.reduce((n, view) => n + view.opaque.length, 0);
  return { ...plan, shard: { index, count }, views, matrixCases, opaqueCases, invariantCases: 0, caseCount: matrixCases + opaqueCases };
}

export function assertSignedOutTransportCoverage(visited, shapes, endpoints) {
  for (const auth of shapes) for (const endpoint of endpoints) {
    if (!visited.has(`${auth}/${endpoint}`)) throw new Error(`${auth}/${endpoint}: actual auth response exercised`);
  }
}

// Union of shard reports: each shard ran exactly its planned cases in order,
// every case of the full plan ran exactly once, and every native auth shape
// reached every protected transport somewhere.
export function mergeSignedOutShards(plan, reports, { shapes, endpoints }) {
  const expected = signedOutCaseTags(plan);
  if (new Set(expected).size !== expected.length) throw new Error('Signed-out plan tags must be unique');
  // Compare directly against both the local shard and the unsharded order.
  // Avoid serializing two entire tag lists for each shard.
  let position = 0;
  const visited = new Set();
  for (const [i, report] of reports.entries()) {
    const label = `${i + 1}/${reports.length}`;
    if (report?.schema !== 'joedesk.signed-out-shard.v1' || report.shard !== label) throw new Error(`shard ${label}: missing or foreign report`);
    const planned = signedOutCaseTags(shardSignedOutPlan(plan, i + 1, reports.length));
    if (report.caseCount !== planned.length || !Array.isArray(report.tags) || report.tags.length !== planned.length) {
      throw new Error(`shard ${label}: expected ${planned.length} planned cases, received ${Array.isArray(report.tags) ? report.tags.length : 'no'} tags (declared ${report.caseCount})`);
    }
    const mismatch = planned.findIndex((tag, j) => report.tags[j] !== tag || tag !== expected[position + j]);
    if (mismatch !== -1) {
      throw new Error(`shard ${label}: planned cases out of order at #${mismatch + 1}, expected ${planned[mismatch]}`);
    }
    position += planned.length;
    if (!Array.isArray(report.visited)) throw new Error(`shard ${label}: missing transport visits`);
    for (const visit of report.visited) visited.add(visit);
  }
  if (position !== expected.length || position !== plan.caseCount) throw new Error('every planned case must run exactly once across shards');
  assertSignedOutTransportCoverage(visited, shapes, endpoints);
  return expected.length;
}
