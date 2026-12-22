// Desk changes recorded by this browser while JoeDesk is open (today's rules:
// state, action, learning and issues, compared between later snapshots).
import { CELL_REASON, capital } from './health.js';
import { validInstant } from './contracts/schema-validator.mjs';
import { dayDDM, esc, NB, viennaTimeHM } from './format.js';
import { icon, patch } from './ui.js';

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
  return [{ ...event, decision: true, contextKinds: context.map(e => e.kind), summary: lines.join('\n') }];
}

const momentKey = e => `${e.snapshotAt}|${e.deskId}|${e.sourceLabel}`;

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
    const key = momentKey(e);
    if (!groups.has(key)) groups.set(key, []);
    // Classification belongs to this projection, never to restored metadata.
    const { deskId, snapshotAt, sourceLabel, kind, summary } = e;
    groups.get(key).push({ deskId, snapshotAt, sourceLabel, kind, summary });
  }
  return [...groups.values()].sort((a, b) => b[0].snapshotAt.localeCompare(a[0].snapshotAt)).flatMap(decisionRows);
}

// Match the whole decision, including diagnostics folded into its explanation.
// Only unambiguous decisions qualify, even if a raw action has the same words.
function hasKind(row, kind) {
  if (kind === 'decisions') return row.decision === true;
  return row.kind === kind || row.contextKinds?.includes(kind);
}

export function filterTimeline(rows, { deskId = 'all', kind = 'all' } = {}) {
  return rows.filter(row => (deskId === 'all' || row.deskId === deskId) && (kind === 'all' || hasKind(row, kind)));
}

export function timelineCounts(rows) {
  // Echoes and ambiguous replays can occupy several rows at a single moment.
  return {
    moments: new Set(rows.map(momentKey)).size,
    decisions: rows.filter(row => hasKind(row, 'decisions')).length,
    issues: rows.filter(row => hasKind(row, 'issues')).length,
    learning: rows.filter(row => hasKind(row, 'learning')).length,
  };
}

function summaryText(rows) {
  const { moments, decisions, issues, learning } = timelineCounts(rows);
  const count = (n, word) => `${n}${NB}${word}${n === 1 ? '' : 's'}`;
  const parts = [count(moments, 'moment'), count(decisions, 'decision'), count(issues, 'issue'), count(learning, `learning${NB}item`)];
  if (rows.length > SHOWN_EVENTS) parts.push(`Newest ${SHOWN_EVENTS} entries shown`);
  return (rows.length ? '' : 'No changes match these filters.\n') + parts.join(' · ');
}

// A filter change happens between History renders. Patch the same escaped
// markup immediately so the next History tick leaves the list in place.
function filteredRowsHtml(rows) {
  const icons = { state: 'work', action: 'work', learning: 'learning', issues: 'warn' };
  const words = { state: 'state', action: 'what it does', learning: 'learning', issues: 'problem' };
  return rows.map(e => {
    const when = `${dayDDM(e.snapshotAt)}, ${viennaTimeHM(e.snapshotAt)}`;
    const meta = `${when} · ${capital(e.deskId)} · ${words[e.kind]} · ${esc(e.sourceLabel)}`;
    return `<li><span class="ev">${icon(icons[e.kind])}</span><div><div>${esc(e.summary)}</div><div class="m">${meta}</div></div></li>`;
  }).join('');
}

function timelineView(list, select) {
  const panel = list?.parentElement;
  if (!panel) return;
  list.style.whiteSpace = 'pre-line';
  list.style.overflowWrap = 'anywhere';
  const heading = panel.querySelector('.sec-h h2');
  const subtitle = panel.querySelector('.sec-h .sub');
  const title = heading?.textContent, note = subtitle?.textContent;
  panel.insertAdjacentHTML('afterbegin', `<div hidden>
    <select class="btn" aria-label="Filter events by desk" aria-controls="events">
      <option value="all">All desks</option><option value="j">J</option><option value="joe">Joe</option><option value="joel">Joel</option>
    </select>
    <select class="btn" aria-label="Filter events by kind" aria-controls="events">
      <option value="all">All kinds</option><option value="decisions">Decisions</option><option value="issues">Issues</option><option value="learning">Learning</option>
    </select>
    <p class="sub" role="status" aria-atomic="true"></p>
  </div>`);
  const controls = panel.firstElementChild;
  panel.insertBefore(controls, list);
  const [desk, kind] = controls.querySelectorAll('select');
  const status = controls.querySelector('[role="status"]');
  kind.style.marginInlineStart = '4px';
  status.style.margin = '8px 0';
  status.style.whiteSpace = 'pre-line';
  controls.onchange = () => {
    const rows = select({ deskId: desk.value, kind: kind.value });
    patch(list, filteredRowsHtml(rows));
  };
  let showingDecisions = false, previousSummary = '';
  return rows => {
    // Keep the original Desk changes view until the log has a decision,
    // even one outside the visible 20. Once shown, filters stay available
    // through diagnostic-only results and empty selections.
    if (controls.hidden && !rows.some(row => row.decision)) return;
    controls.hidden = false;
    list.hidden = !rows.length;
    const text = summaryText(rows);
    if (previousSummary !== text) {
      status.textContent = text;
      previousSummary = text;
    }
    const decisions = rows.slice(0, SHOWN_EVENTS).some(row => row.decision);
    if (decisions === showingDecisions) return;
    showingDecisions = decisions;
    if (heading) heading.textContent = decisions ? 'Decision timeline' : title;
    if (subtitle) subtitle.textContent = decisions ? 'Seen in this browser · Vienna time, newest first' : note;
  };
}

export function createObservedEvents(storage = (() => { try { return globalThis.localStorage; } catch { return null; } })(),
  list = globalThis.document?.getElementById?.('events')) {
  let memory = null, last = null, timeline = null, matches = null, filters = {};
  const updateView = timelineView(list, next => {
    filters = next;
    matches = null;
    return recent();
  });
  function load() {
    if (memory) return memory;
    try {
      const parsed = JSON.parse(storage?.getItem(OBSERVED_EVENTS_KEY) ?? 'null');
      if (parsed?.schema === 'inspr.joe.observed-events.v1' && Array.isArray(parsed.events)) return (memory = { ...parsed, events: withoutPusherStatus(parsed.events) });
    } catch { /* storage unavailable or unreadable: keep this session in memory */ }
    return (memory = { schema: 'inspr.joe.observed-events.v1', events: [] });
  }
  function save() { try { storage?.setItem(OBSERVED_EVENTS_KEY, JSON.stringify(memory)); } catch { /* memory only */ } }
  function recent(limit = SHOWN_EVENTS) {
    if (!timeline) timeline = decisionTimeline(load().events);
    if (!matches) {
      matches = filterTimeline(timeline, filters);
      updateView?.(matches);
    }
    return matches.slice(0, limit);
  }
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
      timeline = matches = null;
      save();
    },
    baseline: () => Boolean(last),
    recent,
  };
}
