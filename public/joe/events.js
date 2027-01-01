// Desk changes recorded by this browser while JoeDesk is open (today's rules:
// state, action, learning and issues, compared between later snapshots).
import { CELL_REASON, capital } from './health.js';
import { validInstant } from './contracts/schema-validator.mjs';
import { dayDDM, esc, localDay, NB, viennaTimeHM } from './format.js';
import { icon, patch } from './ui.js';

export const OBSERVED_EVENTS_KEY = 'joe-board-observed-events-v1';
export const SHOWN_EVENTS = 20;
const DESKS = ['j', 'joe', 'joel'];
const STATE_WORD = { working: 'Working', 'sit-out': 'Sitting out', stuck: 'Stuck' };
const NO_LEARNING = 'Learning update not supplied';
// The paper pusher's own valuation sentences say nothing about what a desk is
// doing (JOED-148): a card shows no activity for them, and they are never a
// desk change. The v2 feed sends one of them as every desk's action, by how
// many of the desk's money figures it withholds.
export const PUSHER_STATUS = new Set(['Paper desk values are available.', 'Some paper desk values are unavailable.',
  'Valuation is not exact yet.', 'Valuation unavailable pending exact source validation.']);
// What a desk does, in its own sentence; nothing for a valuation sentence.
const activity = action => (typeof action === 'string' && !PUSHER_STATUS.has(action) ? action : '');
// A v2 issue is a closed reason code and reads as the board words that reason
// everywhere else; an older feed's own sentence stays as sent.
const issueWords = issues => capital(issues.map(issue => (Object.hasOwn(CELL_REASON, issue) ? CELL_REASON[issue] : issue)).join(' · '));

const fields = desk => ({
  state: desk.state, action: activity(desk.action),
  learning: desk.learning ? JSON.stringify([desk.learning.status, desk.learning.headline, desk.learning.detail, desk.learning.iteration]) : '',
  issues: Array.isArray(desk.issues) && desk.issues.length ? JSON.stringify(desk.issues) : '',
});

export function learningLine(learning) {
  if (!learning) return null;
  const parts = [learning.headline];
  if (learning.detail && learning.detail !== learning.headline) parts.push(learning.detail);
  parts.push(`round ${learning.iteration}`);
  return parts.join(' · ');
}

export function diffDesk(previous, desk, at, source) {
  if (!previous || !Object.hasOwn(STATE_WORD, desk?.state)) return [];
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

// Group before limiting so the oldest visible decision still has its context.
// ISO instants sort in UTC across Vienna's repeated hour. Keep newest insertion
// first on ties.
function decisionTimeline(events) {
  const groups = new Map();
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!validInstant(e?.snapshotAt) || !DESKS.includes(e.deskId) ||
        !['state', 'action', 'issues', 'learning'].includes(e.kind) ||
        typeof e.summary !== 'string' || typeof e.sourceLabel !== 'string') continue;
    const key = momentKey(e);
    if (!groups.has(key)) groups.set(key, []);
    // Classification belongs to this projection, never to restored metadata.
    const { deskId, snapshotAt, sourceLabel, kind, summary } = e;
    groups.get(key).push({ deskId, snapshotAt, sourceLabel, kind, summary });
  }
  // Keep the newest end appendable. Reverse only the requested slice on read.
  return [...groups.values()].sort((a, b) => b[0].snapshotAt.localeCompare(a[0].snapshotAt)).flatMap(decisionRows).reverse();
}

// Match the whole decision, including diagnostics folded into its explanation.
// Only unambiguous decisions qualify, even if a raw action has the same words.
function hasKind(row, kind) {
  if (kind === 'decisions') return row.decision === true;
  return row.kind === kind || (Array.isArray(row.contextKinds) && row.contextKinds.includes(kind));
}

const searchText = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
function matches(row, { deskId = 'all', kind = 'all', query, day }) {
  return row && (deskId === 'all' || row.deskId === deskId) && (kind === 'all' || hasKind(row, kind)) &&
    (!query || row.summary?.toLowerCase().includes(query)) && (!day || localDay(row.snapshotAt) === day);
}

export function filterTimeline(rows, filters = {}) {
  const selection = { ...filters, query: searchText(filters.query) };
  return rows.filter(row => matches(row, selection));
}

const emptyCounts = () => ({ moments: 0, decisions: 0, issues: 0, learning: 0 });
function countRow(counts, row) {
  if (row.decision === true) counts.decisions++;
  if (hasKind(row, 'issues')) counts.issues++;
  if (hasKind(row, 'learning')) counts.learning++;
}
export function timelineCounts(rows) {
  // Echoes and ambiguous replays can occupy several rows at a single moment.
  const counts = emptyCounts(), moments = new Set();
  for (const row of rows) {
    if (!row) continue;
    moments.add(momentKey(row));
    countRow(counts, row);
  }
  counts.moments = moments.size;
  return counts;
}

function summaryText({ rows, counts: { moments, decisions, issues, learning } }, { deskId: desk, kind, query, day }, newest) {
  if (!rows.length) {
    if (day) return ['No matching changes.', 'Try another Vienna date or choose All dates.'];
    if (query) return ['No matching changes.', 'Try different text or clear the search.'];
    const what = { decisions: 'decisions', issues: 'issues', learning: 'learning updates' }[kind] ?? 'changes';
    const who = desk === 'all' ? '' : ` for ${capital(desk)}`;
    const reset = [desk !== 'all' && 'All desks', kind !== 'all' && 'All events'].filter(Boolean);
    return [`No ${what}${who}.`, reset.length ? `Try ${reset.join(' or ')}.` : 'New changes will appear here.'];
  }
  const count = (n, word) => `${n}${NB}${word}${n === 1 ? '' : 's'}`;
  const limit = newest && rows.length > SHOWN_EVENTS ? ` · Newest ${SHOWN_EVENTS} entries shown` : '';
  return [count(moments, 'desk update') + limit,
    [count(decisions, 'decision'), count(issues, 'issue'), count(learning, `learning${NB}item`)].join(' · ')];
}

// Filter and page changes happen between History renders. Patch the same escaped
// markup immediately so the next History tick leaves the list in place.
function filteredRowsHtml(rows, baseline) {
  if (!rows.length) return `<li class="ev-empty"><span class="ev">${icon('info')}</span><div>${baseline ? 'Baseline recorded. No desk changes yet.' : 'Waiting for the first snapshot.'}</div></li>`;
  const icons = { state: 'work', action: 'work', learning: 'learning', issues: 'warn' };
  const words = { state: 'state', action: 'what it does', learning: 'learning', issues: 'problem' };
  return rows.map(e => {
    const when = `${dayDDM(e.snapshotAt)}, ${viennaTimeHM(e.snapshotAt)}`;
    const meta = `${when} · ${capital(e.deskId)} · ${words[e.kind]} · ${esc(e.sourceLabel)}`;
    return `<li><span class="ev">${icon(icons[e.kind])}</span><div><div>${esc(e.summary)}</div><div class="m">${meta}</div></div></li>`;
  }).join('');
}

const timelineViews = new WeakMap();
function timelineView(list, select, markup) {
  const panel = list?.parentElement;
  if (!panel) return;
  timelineViews.get(list)?.dispose();
  const { whiteSpace, overflowWrap } = list.style, hidden = list.hidden;
  const { minHeight } = panel.style;
  list.style.whiteSpace = 'pre-line';
  list.style.overflowWrap = 'anywhere';
  const subtitle = panel.querySelector('.sec-h .sub');
  const note = subtitle?.textContent;
  panel.insertAdjacentHTML('afterbegin', `<div hidden style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:8px">
    <select class="btn" aria-label="Filter events by desk" aria-controls="events">
      <option value="all">All desks</option><option value="j">J</option><option value="joe">Joe</option><option value="joel">Joel</option>
    </select>
    <select class="btn" aria-label="Filter events by kind" aria-controls="events">
      <option value="all">All events</option><option value="decisions">Decisions</option><option value="issues">Issues</option><option value="learning">Learning</option>
    </select>
    <p class="sub" role="status" aria-atomic="true" style="grid-column:1/-1;min-height:2lh;white-space:pre-line"><strong class="ink2"></strong>\n<span></span></p>
  </div>`);
  const controls = panel.firstElementChild;
  panel.insertBefore(controls, list);
  const [desk, kind] = controls.querySelectorAll('select');
  const status = controls.querySelector('[role="status"]');
  const headline = status.querySelector('strong'), description = status.querySelector('span');
  let search, clear, query = '';
  let dayInput, allDates, day = '';
  const filters = () => ({ deskId: desk.value, kind: kind.value, query, day });
  function show(end) {
    if (controls.closest('[inert]')) return;
    // At the end of the page, an empty result would clamp the scroll
    // position. Keep the visible part of the panel under the filters.
    const box = panel.getBoundingClientRect();
    if (box.height) panel.style.minHeight = `${Math.min(box.height, Math.max(0, innerHeight - box.top))}px`;
    select(filters(), end);
    patch(list, markup());
  }
  // A search field also fires change on blur. Only the selects reset paging here.
  controls.onchange = event => { if (!event || event.target === desk || event.target === kind) show(null); };
  const fieldStyle = 'grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 8px;align-items:center';
  function addSearch() {
    controls.insertAdjacentHTML('afterbegin', `<div style="${fieldStyle}">
      <label class="sub" for="eventsQuery" style="grid-column:1/-1">Search changes recorded in this browser</label>
      <input id="eventsQuery" type="search" class="inp" aria-controls="events" placeholder="Word, phrase or symbol"
        autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" style="min-width:0;scroll-margin-block:100px">
      <button type="button" class="btn" aria-label="Clear search" aria-controls="eventsQuery" disabled>Clear</button>
    </div>`);
    search = controls.querySelector('#eventsQuery');
    clear = search.parentElement.querySelector('button');
    search.oninput = () => {
      if (controls.closest('[inert]')) return;
      clear.disabled = !search.value;
      const next = searchText(search.value);
      if (query === next) return;
      query = next;
      show(null);
    };
    clear.onclick = () => {
      if (controls.closest('[inert]')) return;
      search.value = '';
      search.oninput();
      search.focus({ preventScroll: true });
    };
  }
  function addDay() {
    controls.insertAdjacentHTML('afterbegin', `<div style="${fieldStyle}">
      <label class="sub" for="eventsDay" style="grid-column:1/-1">Vienna date</label>
      <input id="eventsDay" type="date" class="inp" aria-controls="events" autocomplete="off" style="min-width:0;scroll-margin-block:100px">
      <button type="button" class="btn" aria-controls="eventsDay" disabled>All dates</button>
    </div>`);
    controls.insertBefore(controls.firstElementChild, desk);
    dayInput = controls.querySelector('#eventsDay');
    allDates = dayInput.parentElement.querySelector('button');
    dayInput.oninput = dayInput.onchange = () => {
      if (controls.closest('[inert]') || dayInput.value === day) return;
      day = dayInput.value;
      allDates.disabled = !day;
      show(null);
    };
    allDates.onclick = () => {
      if (controls.closest('[inert]')) return;
      dayInput.value = '';
      dayInput.oninput();
      dayInput.focus({ preventScroll: true });
    };
  }

  let pages;
  function removePages() {
    if (!pages) return;
    for (const button of pages.querySelectorAll('button')) button.onclick = null;
    pages.remove();
    pages = null;
  }
  function updatePages(end, total) {
    const active = list.ownerDocument?.activeElement;
    if (total <= SHOWN_EVENTS) {
      if (pages?.contains(active)) kind.focus({ preventScroll: true });
      removePages();
      return;
    }
    if (!pages) {
      controls.insertAdjacentHTML('afterbegin', `<nav aria-label="Desk changes pages" style="grid-column:1/-1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">
        <span class="sub" aria-live="polite" aria-atomic="true" style="grid-column:1/-1"></span>
        <button type="button" class="btn" aria-controls="events">Newest</button>
        <button type="button" class="btn" aria-controls="events">Newer</button>
        <button type="button" class="btn" aria-controls="events">Older</button>
      </nav>`);
      pages = controls.firstElementChild;
      controls.insertBefore(pages, null);
    }
    const range = pages.querySelector('span');
    const first = total - end + 1, last = total - Math.max(0, end - SHOWN_EVENTS);
    const text = first === last ? `Entry ${first} of ${total}` : `Entries ${first}–${last} of ${total}`;
    if (range.textContent !== text) range.textContent = text;
    const [newest, newer, older] = pages.querySelectorAll('button');
    newest.disabled = newer.disabled = end === total;
    older.disabled = end <= SHOWN_EVENTS;
    newest.onclick = () => show(null);
    newer.onclick = () => show(end + SHOWN_EVENTS);
    older.onclick = () => show(end - SHOWN_EVENTS);
    // At either end, keep keyboard focus on a usable paging control.
    if (pages.contains(active) && active.disabled) (older.disabled ? newer : older).focus({ preventScroll: true });
  }
  function update(view, end, timeline) {
    // Short diagnostic-only logs keep the original Desk changes view.
    // Once shown, filters stay available through empty selections.
    if (controls.hidden && !view.counts.decisions && view.rows.length <= SHOWN_EVENTS) return;
    if (controls.hidden) {
      controls.hidden = false;
      if (subtitle) subtitle.textContent = 'This browser · Vienna time · Newest first';
    }
    if (timeline.length > SHOWN_EVENTS) {
      if (!search) addSearch();
      // The unfiltered timeline is ordered, even across a repeated hour.
      if (!dayInput && localDay(timeline[0].snapshotAt) !== localDay(timeline.at(-1).snapshotAt)) addDay();
    }
    list.hidden = !view.rows.length;
    const [summary, detail] = summaryText(view, filters(), end === view.rows.length);
    if (headline.textContent !== summary) headline.textContent = summary;
    if (description.textContent !== detail) description.textContent = detail;
    updatePages(end, view.rows.length);
  }
  function dispose() {
    if (timelineViews.get(list) !== api) return;
    timelineViews.delete(list);
    controls.onchange = null;
    if (dayInput) {
      dayInput.oninput = dayInput.onchange = allDates.onclick = null;
      dayInput.value = day = '';
    }
    if (search) {
      search.oninput = clear.onclick = null;
      search.value = query = '';
      select(filters(), null);
    }
    removePages();
    controls.remove();
    panel.style.minHeight = minHeight;
    list.hidden = hidden;
    Object.assign(list.style, { whiteSpace, overflowWrap });
    if (subtitle) subtitle.textContent = note;
  }
  const api = { update, dispose };
  timelineViews.set(list, api);
  return api;
}

export function createObservedEvents(storage = (() => { try { return globalThis.localStorage; } catch { return null; } })(),
  list = globalThis.document?.getElementById?.('events')) {
  let memory = null, lastAt = null, timeline = null, encoded = null;
  const previous = new Map(), views = new Map();
  let selected = null, filters = { deskId: 'all', kind: 'all', query: '', day: '' };
  // An exclusive end in the oldest-first matches stays put across appends.
  // Only the newest page (null) follows the growing end of the array.
  let pageEnd = null;
  function select(next, end) {
    // Keep one combined text/date selection alongside the bounded desk/kind views.
    if (next.query !== filters.query || next.day !== filters.day ||
        next.deskId !== filters.deskId || next.kind !== filters.kind) views.delete('search');
    filters = next;
    pageEnd = end;
    selected = null;
  }
  const panel = timelineView(list, select, () => filteredRowsHtml(recent(), lastAt !== null));
  function load() {
    if (memory) return memory;
    try {
      const parsed = JSON.parse(storage?.getItem(OBSERVED_EVENTS_KEY) ?? 'null');
      if (parsed?.schema === 'inspr.joe.observed-events.v1' && Array.isArray(parsed.events)) return (memory = withoutPusherStatus(parsed.events));
    } catch { /* storage unavailable or unreadable: keep this session in memory */ }
    return (memory = []);
  }
  function append(batch) {
    const events = load();
    events.push(...batch);
    if (timeline) {
      // A restored log can include a later or replayed moment. Regroup in
      // that case only, so an ambiguous replay never becomes two decisions.
      if (timeline.at(-1)?.snapshotAt >= batch[0].snapshotAt) {
        timeline = null;
        views.clear();
        pageEnd = null; // Regrouping can remove matches or change their order.
      } else timeline.push(...decisionTimeline(batch));
    }
    if (!storage) return;
    try {
      // Keep the existing v1 key and encode only new records after the first
      // save. Storage quota failures leave the complete session log readable.
      encoded = encoded === null ? JSON.stringify(events) : encoded.slice(0, -1) + ',' + JSON.stringify(batch).slice(1);
      storage.setItem(OBSERVED_EVENTS_KEY, `{"schema":"inspr.joe.observed-events.v1","events":${encoded}}`);
    } catch { /* Retry with the accumulated records on the next change. */ }
  }
  function recent(limit) {
    timeline ??= decisionTimeline(load());
    // Each filter scans each projected row once. A moment's rows are
    // contiguous, so counts need no second copy of all moment keys.
    const key = filters.query || filters.day ? 'search' : `${filters.deskId}|${filters.kind}`;
    if (!views.has(key)) views.set(key, { rows: [], counts: emptyCounts(), scanned: 0 });
    const view = views.get(key);
    if (selected !== view || view.scanned < timeline.length) {
      for (; view.scanned < timeline.length; view.scanned++) {
        const row = timeline[view.scanned];
        if (!matches(row, filters)) continue;
        const prior = view.rows.at(-1);
        if (!prior || momentKey(prior) !== momentKey(row)) view.counts.moments++;
        countRow(view.counts, row);
        view.rows.push(row);
      }
      selected = view;
      // The visible controls can predate a replay that shortened the list.
      if (pageEnd !== null && (pageEnd <= 0 || pageEnd >= view.rows.length || view.rows.length <= SHOWN_EVENTS)) pageEnd = null;
      if (panel && timelineViews.get(list) === panel) panel.update(view, pageEnd ?? view.rows.length, timeline);
    }
    // History calls recent() on every tick. Explicit limits always read
    // from the newest match, independently of the visible page.
    if (limit === undefined) {
      const end = pageEnd ?? view.rows.length;
      return view.rows.slice(Math.max(0, end - SHOWN_EVENTS), end).reverse();
    }
    return limit > 0 ? view.rows.slice(Math.max(0, view.rows.length - Math.floor(limit))).reverse() : [];
  }
  return {
    observe(data) {
      if (!validInstant(data?.generatedAt) || !Array.isArray(data.desks) || (lastAt && data.generatedAt <= lastAt)) return;
      const batch = [], seen = new Set();
      const source = typeof data.source?.label === 'string' ? data.source.label : 'snapshot';
      for (const desk of data.desks) {
        if (!DESKS.includes(desk?.id) || seen.has(desk.id) || !Object.hasOwn(STATE_WORD, desk.state)) continue;
        seen.add(desk.id);
        batch.push(...diffDesk(previous.get(desk.id), desk, data.generatedAt, source));
        previous.set(desk.id, fields(desk));
      }
      if (!seen.size) return;
      lastAt = data.generatedAt;
      if (batch.length) append(batch);
    },
    baseline: () => lastAt !== null,
    recent,
    dispose: () => panel?.dispose(),
  };
}
