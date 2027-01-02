// Board display policy layered over the unchanged producer contract selector.
import { panelStates, panelState, MONEY_FIELDS, PANELS } from './contracts/panel-state.mjs';
import { dayDM, isDecimal, viennaTimeHM } from './format.js';
import { brokerOffPeriod, nyDay } from './time.mjs';
import { validInstant } from './contracts/schema-validator.mjs';

export const RETENTION_SECONDS = 60 * 60;
// DATA-feed stalls follow the outage policy without changing selector health
// or the existing stale captions. Replays keep their existing advisory policy.
export const stoppedData = cell => ['snapshot_stale', 'producer_frozen'].includes(cell?.reason);
export const outageValue = cell => Boolean(cell?.retained || stoppedData(cell));
export const NOT_EXACT_REASONS = new Set(['not_exact_yet', 'sod_missing', 'ledger_unreconciled', 'position_stale', 'baseline_pending', 'day_pnl_unavailable']);
// JOED-157 fix2 decision: the producer uses open_pnl_unavailable for its normal
// price wait. Only Open gets this explicit exception; every other reason
// outside NOT_EXACT_REASONS remains a fault, and Today's rule stays unchanged.
const OPEN_WAITING_REASONS = new Set(['open_pnl_unavailable']);
// Display the explicit Open wait without relabelling a retained observation.
export const waitingOnPrices = cell => OPEN_WAITING_REASONS.has(cell?.reason) && !outageValue(cell);
const notExactReason = (reason, field) => NOT_EXACT_REASONS.has(reason) || (field === 'openPnl' && OPEN_WAITING_REASONS.has(reason));
// A dash the feed explains as not exact (never a fault, never a last value).
export const notExactDash = cell => cell?.value == null && NOT_EXACT_REASONS.has(cell?.reason);
// The board's one test for a value it may treat as current and true: shown,
// fresh, with no reason at all (no fault and not "not exact"), not an outage's
// last good value, and not from a source that calls itself unavailable.
export const trustedCurrent = cell => cell?.value != null && cell.value !== '' &&
  (typeof cell.value !== 'number' || Number.isFinite(cell.value)) && cell.state === 'fresh' && !cell.reason && !outageValue(cell) &&
  (cell.valueSource == null || cell.valueSource.status === 'available');
const DESKS = ['j', 'joe', 'joel'];
export const boardDesks = data => Array.isArray(data?.desks) ? data.desks : [];
const deskFor = (data, id) => boardDesks(data).find(desk => desk?.id === id);

// An unconfirmed check is expected only on a fresh paper snapshot during
// the scheduled break. Never infer a break from missing numbers alone.
export function scheduledBrokerOff(states, feeds, now) {
  const data = feeds.data?.value, safety = data?.safety;
  if (states.gateway?.reason !== 'gateway_unconfirmed' || data?.mode !== 'PAPER' ||
      feeds.data.reason || !validInstant(now) || !validInstant(data.generatedAt) ||
      !validInstant(data.receivedAt) || data.receivedAt > now ||
      safety?.halt !== false || states.halt?.value !== false || safety.executor?.halt ||
      safety.executor?.reason === 'ledger_size_limit' ||
      (safety.gateway?.reason && safety.gateway.reason !== 'gateway_unconfirmed') ||
      safety.gateway?.checkedAt > data.generatedAt ||
      panelState(feeds.data, data, null, now).state !== 'fresh') return null;
  return brokerOffPeriod(now);
}

export const asOf = instant => `as of ${dayDM(instant)} ${viennaTimeHM(instant)}`;

// Every channel a P&L figure has on the wire besides the board's own cell:
// its money reason and its source's status and reason. A desk
// without its own source uses the snapshot's, as the selector does.
export function pnlChannels(data, scope, field) {
  const desk = scope === 'today' ? null : deskFor(data, scope);
  const bag = scope === 'today' ? data?.totals : desk?.money;
  const period = field === 'dayPnl' ? 'day' : 'open';
  return { moneyReason: bag?.reasons?.[field] ?? null, source: (desk?.pnlSources?.[period] ?? data?.pnlSources?.[period]) ?? null };
}
export const dayChannels = (data, scope) => pnlChannels(data, scope, 'dayPnl');
// The one classifier for a Today or Open figure, over every channel: the board's cell
// (value, state, freshness, retention and the reason the selector or the
// board chose), the money reason and the source's status and reason.
// - 'fault' wins: any fault reason on any channel, a missing cell, a last good
//   value or stopped data, or anything that is neither of the two below.
// - 'notExact': every reason is a not-exact one or an explicit Open price
//   wait; only that price wait may keep its base retained observation.
// - 'exact': a trustworthy current value (trustedCurrent) from an available
//   source, with no reason on any channel; `estimated` marks a session-open estimate.
export function classifyCell(cell, { moneyReason = null, source = null } = {}, field = 'dayPnl') {
  const reasons = [cell?.reason, moneyReason, source?.reason].filter(Boolean);
  const fault = reasons.find(reason => !notExactReason(reason, field));
  if (fault) return { kind: 'fault', reason: fault };
  const notExact = reasons.find(reason => notExactReason(reason, field));
  // Pending Open prices may retain their previous observation, as at base.
  // That producer wait is still a wait; any actual fault above wins first.
  if (cell && field === 'openPnl' && reasons.some(reason => OPEN_WAITING_REASONS.has(reason))) return { kind: 'notExact', reason: notExact };
  if (!cell || outageValue(cell)) return { kind: 'fault', reason: null };
  if (notExact) return { kind: 'notExact', reason: notExact };
  if (trustedCurrent(cell) && (source == null || source.status === 'available')) {
    return { kind: 'exact', reason: null, estimated: source?.method === 'session-open-estimate' };
  }
  return { kind: 'fault', reason: null };
}
export const classifyDay = (cell, channels) => classifyCell(cell, channels);
// The household and every desk, classified the same way for either P&L field.
export const classifyCells = (states, data, field) => Object.fromEntries(['today', ...DESKS].map(scope =>
  [scope, classifyCell(states[scope === 'today' ? `today.${field}` : `desks.${scope}.${field}`], pnlChannels(data, scope, field), field)]));
export const classifyDays = (states, data) => classifyCells(states, data, 'dayPnl');
// Before a snapshot, or while amounts are simply absent, missing cells are
// not evidence of a broker fault. Explicit reasons, unavailable sources and
// retained observations still take the normal fault path (JOED-157 fix3).
export function absentPnl(states, data, field) {
  if (!data) return true;
  const plainMissing = scope => {
    const cell = states[scope === 'today' ? `today.${field}` : `desks.${scope}.${field}`];
    const { moneyReason, source } = pnlChannels(data, scope, field);
    return cell?.state === 'not reported' && cell.value == null && !outageValue(cell)
      && !cell.reason && !moneyReason && !source?.reason && source?.status !== 'unavailable';
  };
  const results = classifyCells(states, data, field);
  return plainMissing('today') && DESKS.filter(id => results[id].kind === 'fault').every(plainMissing);
}
const positionKey = row => JSON.stringify([row.scope, row.desk, row.symbol]);
const positionRows = rows => Array.isArray(rows) && !rows.includes(undefined) &&
  rows.every(row => typeof row?.symbol === 'string' && row.symbol.length) ? rows : null;
const unavailable = (cell, reason = cell.reason) => ({ ...cell, state: cell.state === 'fresh' ? 'broken' : cell.state, value: null, retained: false, reason });
// Hiding a derived amount does not erase the observation's health/grace.
// Keep only value-free evidence; calculations and rendering still see null.
const withheld = (cell, reason = cell.reason) => ({ ...unavailable(cell, reason),
  health: cell.health ?? { available: cell.value != null, retained: cell.retained, ageSeconds: cell.ageSeconds } });

export function withGenerationAge(cell, feed, now) {
  // The shared selector floors negative ages at zero. A receipt ahead of
  // the server clock cannot establish recency or start a retention window.
  if (cell.valueReceivedAt > now) return { ...cell, ageSeconds: null };
  const generationAge = validInstant(feed?.generatedAdvancedAt)
    ? Math.max(0, (Date.parse(now) - Date.parse(feed.generatedAdvancedAt)) / 1000) : null;
  // Rejection takes precedence over producer_frozen in the selector. It
  // must not reset a retained observation to the most recent re-send's age.
  // Keep the selector's health/grace separate from the display clock.
  return cell.retained && cell.ageSeconds != null && generationAge >= 60 && generationAge > cell.ageSeconds
    ? { ...cell, ageSeconds: generationAge,
      health: cell.health ?? { available: cell.value != null, retained: cell.retained, ageSeconds: cell.ageSeconds } }
    : cell;
}

// The selector expects complete containers. Preserve usable siblings on a
// partial board, and distinguish absent positions from a reported empty list.
function selectorInputs(feeds, rows) {
  const data = feeds.data?.value;
  if (data == null) return feeds;
  const desks = boardDesks(data).filter(Boolean).map(desk => desk.money ? desk : { ...desk, money: {} });
  const value = { ...data, totals: data.totals ?? {}, safety: data.safety ?? {},
    desks, positions: rows ? data.positions : null };
  return { ...feeds, data: { ...feeds.data, value } };
}

// Server panels travel outside the validated document. The shared selector
// parses retained receipts, so discard malformed anchors before selection.
function priorPanels(previous) {
  const panels = {};
  for (const name of PANELS) {
    const cell = previous?.[name];
    if (cell) panels[name] = cell.valueReceivedAt != null && !validInstant(cell.valueReceivedAt)
      ? { ...cell, valueReceivedAt: null } : cell;
  }
  return panels;
}

export function boardStates(feeds, now, previous = {}, readAt = {}) {
  feeds ??= {};
  previous = priorPanels(previous);
  const data = feeds.data?.value;
  const reportedRows = positionRows(data?.positions?.rows);
  const rows = reportedRows ?? [];
  const symbols = feeds['fleet-config']?.value?.desks?.keep;
  const keepSymbols = Array.isArray(symbols) ? symbols : [];
  const states = panelStates(selectorInputs(feeds, reportedRows), now, previous, keepSymbols);
  const off = scheduledBrokerOff(states, feeds, now);
  if (off) {
    // A quantity-only snapshot can mask retained marks in the selector.
    // Reuse the dated list as a whole, before KEEP and field checks below.
    for (const name of ['positions', 'kept']) {
      const prior = previous[name];
      if (prior?.value || !states[name].value?.length)
        states[name] = panelState(feeds.data, null, 'gateway_unconfirmed', now, prior?.value, prior?.valueReceivedAt);
    }
  }
  for (const name of ['gateway', 'halt', 'executor', 'history', 'results', 'fleet-config']) {
    const cell = states[name];
    if ((typeof cell.value === 'number' && !Number.isFinite(cell.value)) ||
        (cell.state === 'fresh' && !validInstant(cell.valueReceivedAt))) {
      states[name] = unavailable(cell, 'contract_invalid');
      continue;
    }
    // A producer rejection can also say clock_regressed. Keep the known
    // age of an older receipt unless the read itself predates it.
    if (cell.valueReceivedAt > now || (cell.reason === 'clock_regressed' && cell.valueReceivedAt > readAt[name]))
      cell.ageSeconds = null;
    else if (name === 'results') states[name] = withGenerationAge(cell, feeds.results, now);
  }
  const fieldReason = (name, field) => {
    const household = name.startsWith('today.');
    const desk = household ? null : deskFor(data, name.split('.')[1]);
    const bag = household ? data?.totals : desk?.money;
    const period = field === 'dayPnl' ? 'day' : field === 'openPnl' ? 'open' : null;
    return [bag?.reasons?.[field], period ? (desk?.pnlSources?.[period] ?? data?.pnlSources?.[period])?.reason : null];
  };
  const numeric = ['paperAccount', 'paperCash', 'positions', 'kept',
    ...MONEY_FIELDS.flatMap(field => [`today.${field}`, ...DESKS.map(id => `desks.${id}.${field}`)])];
  const localDays = new Map();
  function sessionDay(instant) {
    if (!localDays.has(instant)) localDays.set(instant, nyDay(instant));
    return localDays.get(instant);
  }
  for (const name of numeric) {
    const field = name.split('.').at(-1);
    const sourceReasons = name === 'paperAccount' ? [data?.brokerAccount?.reason]
      : name === 'paperCash' ? [data?.brokerAccount?.reasons?.cash]
        : ['positions', 'kept'].includes(name) ? [data?.positions?.reason] : fieldReason(name, field);
    // The sealed selector accepts legacy non-null retained_values. Discard
    // that candidate amount and select only the trusted prior observation.
    if (sourceReasons.includes('retained_values')) {
      const prior = previous[name];
      states[name] = panelState(feeds.data, null, states[name].reason ?? 'retained_values', now,
        prior?.value, prior?.valueReceivedAt);
    }
    states[name] = withGenerationAge(states[name], feeds.data, now);
    let cell = states[name];
    // A prior server panel is outside the snapshot's schema. Never let a
    // malformed retained value turn into a number or an empty list.
    if (cell.value != null && (name === 'positions' || name === 'kept'
      ? !positionRows(cell.value) : cell.value.currency !== 'EUR' || !isDecimal(cell.value.amount))) {
      states[name] = cell = unavailable(cell, 'contract_invalid');
    }
    // Scoped exactness failures still apply when a feed/gateway failure masks
    // their reason in the shared selector. An outage cannot restore an amount.
    const inexact = [cell.reason, ...sourceReasons]
      .find(reason => NOT_EXACT_REASONS.has(reason));
    // Beside a not-exact channel, a fault on another of the figure's own
    // channels (money or source) is the cell's reason: it never hides behind
    // "not exact". A feed or gateway failure still does not replace the scoped
    // not-exact reason (it stays on the header path, JOED-98).
    const scopedFault = sourceReasons.find(reason => reason && !notExactReason(reason, field));
    const datedBreak = off && cell.reason === 'gateway_unconfirmed' && field !== 'dayPnl';
    const expired = outageValue(cell) && (cell.ageSeconds == null || (!datedBreak && cell.ageSeconds >= RETENTION_SECONDS));
    // Today belongs to the observation's NY date, even if a real outage or
    // stopped feed spans midnight. Receipt time cannot freshen old evidence.
    let differentDay = false;
    if (field === 'dayPnl' && cell.value != null) {
      const desk = name.startsWith('desks.') ? deskFor(data, name.split('.')[1]) : null;
      cell.valueSource = cell.retained ? previous[name]?.valueSource ?? null
        : (desk?.pnlSources?.day ?? data?.pnlSources?.day) ?? null;
      const observedAt = cell.retained ? previous[name]?.valueObservedAt ?? cell.valueReceivedAt
        : (desk?.pnlSources?.day ?? data?.pnlSources?.day)?.observedAt ?? data?.generatedAt ?? cell.valueReceivedAt;
      cell.valueObservedAt = observedAt;
      differentDay = !validInstant(observedAt) || sessionDay(observedAt) !== sessionDay(now);
    }
    if (inexact || expired || differentDay) states[name] = {
      // Preserve scoped exactness for every existing cell/health consumer.
      // Feed rejection and transport evidence stays on the feed/header path.
      ...unavailable(cell, inexact ? scopedFault ?? inexact : cell.reason ?? (differentDay ? 'baseline_pending' : null)),
      // Value-free evidence for Results after unavailable() clears retained.
      ...(expired ? { outageExpired: true } : {}),
    };
    // An unavailable Open source without a reason cannot leave a fresh-looking
    // amount on the cards. Keep its observation, but expose the classifier's fault.
    if (field === 'openPnl') {
      const scope = name.startsWith('desks.') ? name.split('.')[1] : 'today';
      const result = classifyCell(states[name], pnlChannels(data, scope, field), field);
      if (result.kind === 'fault' && (states[name].state === 'fresh' || OPEN_WAITING_REASONS.has(states[name].reason))) states[name] = {
        ...states[name], state: 'broken', reason: result.reason ?? 'source_unavailable',
      };
    }
  }
  // Recheck policy after every prior-array fallback, including retained_values.
  // Withhold moved rows rather than inventing new scope/desk evidence or age.
  const keep = new Set(['SXR8', 'TSLA', ...keepSymbols]);
  const affectedDesks = new Set();
  for (const row of [...rows, ...(states.positions.value ?? []), ...(states.kept.value ?? [])]) {
    if (keep.has(row.symbol) !== (row.scope === 'keep') || (keep.has(row.symbol) && row.desk !== null))
      for (const id of row.desk ? [row.desk] : DESKS) affectedDesks.add(id);
  }
  for (const name of ['positions', 'kept']) {
    const cell = states[name];
    if (cell.value) states[name] = { ...cell, value: cell.value.filter(row => keep.has(row.symbol) === (name === 'kept')) };
  }
  // A changed partition invalidates affected prior desk amounts too.
  for (const id of affectedDesks) for (const field of MONEY_FIELDS) {
    const name = `desks.${id}.${field}`;
    states[name] = withheld(states[name], states[name].reason ?? 'source_not_authoritative');
  }
  // An outage can retain an older position list, but current per-field
  // exactness failures still invalidate those same older fields.
  const currentRows = new Map(rows.map(row => [positionKey(row), row]));
  for (const name of ['positions', 'kept']) {
    const cell = states[name];
    if (!cell.value) continue;
    states[name] = { ...cell, value: cell.value.map(row => {
      const current = currentRows.get(positionKey(row));
      const blocked = Object.entries({ ...row.reasons, ...current?.reasons }).filter(([field, reason]) =>
        ['quantity', 'mark', 'marketValue', 'dayPnl', 'openPnl'].includes(field) && NOT_EXACT_REASONS.has(reason));
      return blocked.length ? { ...row, ...Object.fromEntries(blocked.map(([field]) => [field, null])),
        reasons: { ...row.reasons, ...Object.fromEntries(blocked) } } : row;
    }) };
  }
  // Totals and since-start are derived figures. Never display a carried
  // result or combine exact siblings with an outage/missing input. A desk
  // Today or Open the classifier calls a fault (even beside a value)
  // is no input for the household total either (JOED-148, JOED-157).
  for (const field of MONEY_FIELDS) {
    const name = `today.${field}`, cell = states[name];
    // A previously reported total is a single dated observation. It is
    // never reconstructed by adding retained cells with different ages.
    if (off && field !== 'dayPnl' && cell.retained && cell.reason === 'gateway_unconfirmed' && !affectedDesks.size &&
        DESKS.every(id => states[`desks.${id}.${field}`].reason === 'gateway_unconfirmed')) continue;
    const inputs = DESKS.map(id => ({ id, cell: states[`desks.${id}.${field}`],
      result: ['dayPnl', 'openPnl'].includes(field) ? classifyCell(states[`desks.${id}.${field}`], pnlChannels(data, id, field), field) : null }));
    const faulty = ['dayPnl', 'openPnl'].includes(field) && absentPnl(states, data, field)
      ? undefined : inputs.find(input => input.result?.kind === 'fault');
    const blocked = faulty ?? inputs.find(({ cell: c }) => outageValue(c) || c.value == null);
    // state.json keeps the producer's raw sum beside the server's decision
    // to withhold it. The desk can carry a value, but the sum cannot.
    const panel = previous[name];
    if (blocked && !cell.reason && panel?.reason === 'family_projection_unavailable' &&
        panel.valueReceivedAt === cell.valueReceivedAt) {
      states[name] = withheld(cell, panel.reason);
      continue;
    }
    const own = faulty ? classifyCell(cell, pnlChannels(data, 'today', field), field) : null;
    // A stale envelope cannot replace the producer's scoped price-wait copy.
    // Keep that reason only for transport-aged desks whose own sources are
    // available and fault-free; any actual desk/source fault still wins below.
    const waitingThroughOutage = field === 'openPnl' && own?.kind === 'notExact' && OPEN_WAITING_REASONS.has(cell.reason)
      && inputs.filter(input => input.result.kind === 'fault').every(input => {
        const { moneyReason, source } = pnlChannels(data, input.id, field);
        return (input.cell.state === 'stale' || outageValue(input.cell)) && source?.status === 'available'
          && ![moneyReason, source.reason].some(reason => reason && !notExactReason(reason, field));
      });
    // A fault wins the caption even if the household already had a not-exact
    // dash. Desk order cannot turn that fault into a not-exact explanation.
    if (outageValue(cell) || (cell.value != null && blocked) || faulty) states[name] = withheld(
      faulty && cell.state === 'not reported' ? { ...cell, state: 'broken' } : cell,
      faulty && !waitingThroughOutage ? (own.kind === 'fault' ? own.reason : null) ?? faulty.result.reason ?? 'source_unavailable' : cell.reason ?? blocked?.cell.reason);
  }
  for (const id of DESKS) {
    const name = `desks.${id}.totalPnl`;
    if (outageValue(states[name]) && !off) states[name] = withheld(states[name]);
  }
  // Keep the outage flags and reason. Only Desk renders these historical
  // captions. Neither the live chart nor Results can count them as current.
  if (off) for (const name of numeric) {
    const cell = states[name];
    if (cell.reason !== 'gateway_unconfirmed' || name.endsWith('.dayPnl') ||
        (affectedDesks.size && (name.startsWith('today.') || affectedDesks.has(name.split('.')[1])))) continue;
    const at = !cell.retained && Array.isArray(cell.value) ? data.positions.observedAt : cell.valueReceivedAt;
    const dated = cell.value != null && validInstant(at) && at <= now;
    states[name] = { ...cell, state: dated ? 'stale' : 'not reported', retained: dated,
      value: dated ? cell.value : null, recorded: dated ? asOf(at) : 'no record' };
  }
  return states;
}
