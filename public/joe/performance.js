// Desk performance stays in the contract's exact decimal units. The data and
// fleet contracts have no starting-capital field: retain the board's established
// aggregate practice capital, never infer individual bases from current equity.
import { decimalUnits, divRound } from './contracts/decimal.mjs';
import { validInstant } from './contracts/schema-validator.mjs';
import { NOT_EXACT_REASONS, outageValue } from './board-state.js';
import { NY } from './time.mjs';
import { localDay } from './format.js';

export const STARTING_MONEY = decimalUnits('15000');
// Since start counts from the paper desks' verified ledger start, one New York
// trading day for all three desks: the board pusher's PERIOD_START
// 2026-09-10T04:00:00Z (desk-ledger.mjs; J's FIXED_PERIOD_START in
// family-ledger.mjs is the same instant). Amy confirmed it on 2026-10-29 (A4).
export const SINCE_START = '2026-09-10';
const DESK_IDS = ['j', 'joe', 'joel'];

// Each desk's Since start as a New York day. `effective` is the day it counts
// from: its own accounting.periodStart when the feed sends one, else
// SINCE_START. The closed-trade record (Results' trackingStart) is checked
// against those effective days, never against the fallback alone: `differ`
// lists the desks whose day it contradicts. In `days`, withhold an explicit
// day later than the snapshot's New York day, or a fallback day contradicted
// by Results. `common` is the shown day all three share.
export function sinceStarts(feeds) {
  const desks = feeds?.data?.value?.desks ?? [];
  const trackingStart = feeds?.results?.value?.trackingStart ?? null;
  const own = Object.fromEntries(DESK_IDS.map(id => {
    const periodStart = desks.find(desk => desk?.id === id)?.accounting?.periodStart;
    return [id, validInstant(periodStart) ? localDay(periodStart, NY) : null];
  }));
  const effective = Object.fromEntries(DESK_IDS.map(id => [id, own[id] ?? SINCE_START]));
  const differ = trackingStart ? DESK_IDS.filter(id => effective[id] !== trackingStart) : [];
  const generatedAt = feeds?.data?.value?.generatedAt;
  const snapshotDay = validInstant(generatedAt) ? localDay(generatedAt, NY) : null;
  const days = Object.fromEntries(DESK_IDS.map(id => {
    const day = own[id];
    if (day && snapshotDay && day > snapshotDay) return [id, null];
    return [id, day ?? (differ.includes(id) ? null : SINCE_START)];
  }));
  const common = days.j && DESK_IDS.every(id => days[id] === days.j) ? days.j : null;
  return { days, effective, own, common, trackingStart, differ, conflict: differ.length > 0 };
}

export function exactMoney(value) {
  if (value?.currency !== 'EUR') return null;
  try { return decimalUnits(value.amount); } catch { return null; }
}

const unavailable = source => source?.status === 'unavailable' || Boolean(source?.reason);
export function exactCell(cell) {
  if (!cell || outageValue(cell) || !['fresh', 'stale'].includes(cell.state) ||
      NOT_EXACT_REASONS.has(cell.reason) || unavailable(cell.valueSource)) return null;
  return exactMoney(cell.value);
}

// Integer hundredths of one percent, rounded once, half away from zero.
export function percentOf(result, base) {
  return typeof result === 'bigint' && typeof base === 'bigint' && base > 0n
    ? divRound(result * 10000n, base) : null;
}

// The money Today's percentage divides by: the desks' money at the start of
// today, that is their exact money now minus today's exact result, both from
// one snapshot. Null whenever todayPercent has no percentage to show.
export function todayBase(states, source) {
  const day = states?.['today.dayPnl'], equity = states?.['today.equity'];
  if (unavailable(source) || source?.method === 'session-open-estimate' ||
      day?.valueSource?.method === 'session-open-estimate') return null;
  const result = exactCell(day), moneyNow = exactCell(equity);
  // Never combine observations from different snapshots into a new baseline.
  if (result === null || moneyNow === null || !validInstant(day.valueReceivedAt) ||
      day.valueReceivedAt !== equity.valueReceivedAt) return null;
  const base = moneyNow - result;
  return base > 0n ? base : null;
}

export function todayPercent(states, source) {
  const base = todayBase(states, source);
  return base === null ? null : percentOf(exactCell(states['today.dayPnl']), base);
}

export const sincePercent = states => percentOf(exactCell(states?.['today.totalPnl']), STARTING_MONEY);

export function rankDesks(states, order) {
  return order.map((id, index) => ({ id, index, result: exactCell(states?.[`desks.${id}.totalPnl`]) }))
    .sort((a, b) => a.result === b.result ? a.index - b.index
      : a.result === null ? 1 : b.result === null ? -1 : a.result > b.result ? -1 : 1)
    .map(d => d.id);
}
