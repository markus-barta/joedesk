// Desk changes recorded by this browser while JoeDesk is open (today's rules:
// state, action, learning and issues, compared between later snapshots).
import { CELL_REASON, capital } from './health.js';
import { validInstant } from './contracts/schema-validator.mjs';

export const OBSERVED_EVENTS_KEY = 'joe-board-observed-events-v1';
export const MAX_OBSERVED_EVENTS = 200;
export const SHOWN_EVENTS = 20;
const STATE_WORD = { working: 'Working', 'sit-out': 'Sitting out', stuck: 'Stuck' };
const NO_LEARNING = 'Learning update not supplied';
// The paper pusher's own valuation sentences say nothing about what a desk is
// doing (JOED-148): a card shows no activity for them, and they are never a
// desk change. The v2 feed sends one of them as every desk's action, by how
// many of the desk's money figures it withholds.
export const PUSHER_STATUS = new Set(['Paper desk values are available.', 'Some paper desk values are unavailable.',
  'Valuation is not exact yet.', 'Valuation unavailable pending exact source validation.']);
// What a desk does, in its own sentence; nothing for a valuation sentence.
const activity = action => (PUSHER_STATUS.has(action) ? '' : action);
// A v2 issue is a closed reason code and reads as the board words that reason
// everywhere else; an older feed's own sentence stays as sent.
const issueWords = issues => capital(issues.map(issue => (Object.hasOwn(CELL_REASON, issue) ? CELL_REASON[issue] : issue)).join(' · '));

const fields = desk => ({
  state: desk.state, action: activity(desk.action),
  learning: desk.learning ? [desk.learning.status, desk.learning.headline, desk.learning.detail, desk.learning.iteration].join('|') : '',
  issues: Array.isArray(desk.issues) ? desk.issues.join('|') : '',
});

export function learningLine(learning) {
  if (!learning) return null;
  const parts = [learning.headline];
  if (learning.detail && learning.detail !== learning.headline) parts.push(learning.detail);
  parts.push(`round ${learning.iteration}`);
  return parts.join(' · ');
}

export function diffDesk(previous, desk, at, source) {
  if (!previous) return [];
  const next = fields(desk), events = [];
  const base = { deskId: desk.id, snapshotAt: at, sourceLabel: source };
  if (previous.state !== next.state) events.push({ ...base, kind: 'state', summary: `Now ${STATE_WORD[desk.state].toLowerCase()}${next.action ? `: ${next.action}` : ''}` });
  else if (previous.action !== next.action && next.action) events.push({ ...base, kind: 'action', summary: next.action });
  if (previous.learning !== next.learning) events.push({ ...base, kind: 'learning', summary: learningLine(desk.learning) ?? NO_LEARNING });
  if (previous.issues !== next.issues && next.issues) events.push({ ...base, kind: 'issues', summary: issueWords(desk.issues) });
  return events;
}

// Releases up to 49 recorded the pusher's valuation sentences as desk changes.
// A stored list is read without them: such an activity entry is dropped, and
// a state change keeps its state without the sentence.
export function withoutPusherStatus(events) {
  return events.flatMap(event => {
    if (typeof event?.summary !== 'string') return [event];
    if (event.kind === 'action' && PUSHER_STATUS.has(event.summary)) return [];
    const sentence = event.kind === 'state' ? [...PUSHER_STATUS].find(status => event.summary.endsWith(`: ${status}`)) : null;
    return [sentence ? { ...event, summary: event.summary.slice(0, -sentence.length - 2) } : event];
  });
}

// A trade report lives in the desk's own words (action, or the suffix of a
// state change). Keep its explanation intact. Other changes in that snapshot
// give context, but neither a learning update nor an issue proves causation.
function decisionRows(group) {
  const decisions = group.filter(e => e.kind === 'state' || e.kind === 'action');
  // A replayed instant in browser storage can have more than one candidate.
  // Leave ambiguous entries and standalone diagnostics in their original form.
  if (decisions.length !== 1 || new Set(group.map(e => e.kind)).size !== group.length) return group;
  const [event] = decisions;
  const context = group.filter(e => e !== event);
  // A diagnostic echoed as the activity isn't a separate desk decision.
  if (event.kind === 'action' && context.some(e => e.summary === event.summary ||
      (e.kind === 'learning' && e.summary.replace(/ · round \d+$/, '') === event.summary))) return group;
  const lines = [event.summary];
  for (const e of context) {
    if (e.kind === 'issues') lines.push(`Issue · ${e.summary}`);
    else lines.push(e.summary === NO_LEARNING ? NO_LEARNING : `Learning · ${e.summary}`);
  }
  return [{ ...event, decision: true, summary: lines.join('\n') }];
}

// Project the existing log only at read time. Group before limiting so the
// oldest visible decision still has its context. ISO instants sort in UTC,
// including across Vienna's repeated hour. Keep newest insertion first on ties.
function decisionTimeline(events) {
  const groups = new Map();
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!validInstant(e?.snapshotAt) || !['j', 'joe', 'joel'].includes(e.deskId) ||
        !['state', 'action', 'issues', 'learning'].includes(e.kind) ||
        typeof e.summary !== 'string' || typeof e.sourceLabel !== 'string') continue;
    const key = `${e.snapshotAt}|${e.deskId}|${e.sourceLabel}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  return [...groups.values()].sort((a, b) => b[0].snapshotAt.localeCompare(a[0].snapshotAt)).flatMap(decisionRows);
}

// History owns the escaped list markup. Preserve the context line breaks
// there and keep the original heading for an empty or diagnostic-only list.
function timelineView(list) {
  if (!list) return;
  list.style.whiteSpace = 'pre-line';
  list.style.overflowWrap = 'anywhere';
  const heading = list.parentElement?.querySelector('.sec-h h2');
  const subtitle = list.parentElement?.querySelector('.sec-h .sub');
  const title = heading?.textContent, note = subtitle?.textContent;
  let showingDecisions = false;
  return rows => {
    const decisions = rows.some(row => row.decision);
    if (decisions === showingDecisions) return;
    showingDecisions = decisions;
    if (heading) heading.textContent = decisions ? 'Decision timeline' : title;
    if (subtitle) subtitle.textContent = decisions ? 'Seen in this browser · Vienna time, newest first' : note;
  };
}

export function createObservedEvents(storage = (() => { try { return globalThis.localStorage; } catch { return null; } })(),
  list = globalThis.document?.getElementById?.('events')) {
  const updateView = timelineView(list);
  let memory = null, last = null, timeline = null;
  function load() {
    if (memory) return memory;
    try {
      const parsed = JSON.parse(storage?.getItem(OBSERVED_EVENTS_KEY) ?? 'null');
      if (parsed?.schema === 'inspr.joe.observed-events.v1' && Array.isArray(parsed.events)) return (memory = { ...parsed, events: withoutPusherStatus(parsed.events) });
    } catch { /* storage unavailable or unreadable: keep this session in memory */ }
    return (memory = { schema: 'inspr.joe.observed-events.v1', events: [] });
  }
  function save() { try { storage?.setItem(OBSERVED_EVENTS_KEY, JSON.stringify(memory)); } catch { /* memory only */ } }
  return {
    observe(data) {
      const at = Date.parse(data?.generatedAt ?? '');
      if (!Number.isFinite(at)) return;
      if (!last) { last = { at, desks: Object.fromEntries(data.desks.map(d => [d.id, fields(d)])) }; return; }
      if (at <= last.at) return;
      const store = load();
      for (const desk of data.desks) {
        store.events.push(...diffDesk(last.desks[desk.id], desk, data.generatedAt, data.source?.label ?? 'snapshot'));
        last.desks[desk.id] = fields(desk);
      }
      last.at = at;
      if (store.events.length > MAX_OBSERVED_EVENTS) store.events = store.events.slice(-MAX_OBSERVED_EVENTS);
      timeline = null;
      save();
    },
    baseline: () => Boolean(last),
    recent(limit = SHOWN_EVENTS) {
      if (!timeline) {
        timeline = decisionTimeline(load().events);
        updateView?.(timeline.slice(0, SHOWN_EVENTS));
      }
      return timeline.slice(0, limit);
    },
  };
}
