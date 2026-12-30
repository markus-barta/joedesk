# Joe household data contract

`/joe/` is a read-only projection of the paper-trading book. The rebuilt browser
reads `/joe/state.json` every 15 seconds. The dashboard itself never reads the raw
`book.json`, contacts a broker, or places an order.

The active v2 JSON Schema is served as `/joe/contracts/data.schema.json`.
The legacy v1 schema remains at `/joe/data.schema.json`, with its synthetic,
non-secret example at `docs/examples/joe-data.sample.json`. The example is not
copied into the public package as `data.json`; missing live data shows explicit
unavailable states rather than plausible-looking money.

## Two-rate Today proof (manifest revision 11, JOED-149)

The additive optional `desks[].pnlSources.day.fx` is
`{ start: { source, observedAt }, end: { source, observedAt } }`.
All three objects are closed; the only source enum member is
`ib-account-ExchangeRate`. Each timestamp uses the existing UTC millisecond
instant type. The containing desk source must be available, use
`sod-virtual-equity` and carry `periodStart`; start must be at or before that
boundary and end at or after start. No rate values belong in this field.
Existing `money.fx` is unchanged. Aggregate DAY, OPEN and other contracts
do not acquire this field.

The board accepts revision-10 payloads and revision-11 payloads under the
same `inspr.joe.household.v2` ID. Missing `fx` changes no behaviour; a valid
pair retains existing exactness rules. Details adds one conversion line per
exact desk with the pair, displaying its two observation clocks in Vienna
time and no rate values. Invalid proof fails the shared schema/semantics
validator and uses the existing rejected-update/last-good behaviour.

DEVOPS re-vendors the complete digest-pinned bundle before enabling structured
SOD/current observation emission, following JOED-86/87. Omit the pair without
proof or a foreign leg; keep exactness dependent on real IB evidence, and
keep rate values in the existing computation/provenance path. Board release
and real producer/executor sign-off precede the flip. This change leaves the
existing release coordinate and sealed closure for the coordinator's later release.

## Exact v2 values (manifest revision 10, JOED-85)

The active board consumes `inspr.joe.household.v2` through the self-contained
`contracts/` validator. The v1 material below documents the legacy projection.
Revision 10 accepts every valid revision-9 payload, including Phase A nulls;
non-null money, `money.fx`, and position `updatedAt` already existed in rev 9.
See README “Phase B exact money” for the complete JOED-86 emission table.

Amy's JOED-55 rules (2026-10-25T20:14Z) make quantity, last price, worth and
open result exact only from a fresh IB portfolio callback for that conid.
Preserve its actual `updatedAt` and native money currency. A stale callback
withholds the affected values with per-field `position_stale`; a missing
callback uses `not_exact_yet` or `source_unavailable`. Fresh position coverage,
account summaries or envelope generation cannot renew a conid callback's age.
Position DAY still needs independent proof; otherwise omit it or use a reasoned
null. KEEP SXR8/TSLA always have `scope: "keep"`, `desk: null`, no actions,
and contribute only at account level.

Desk equity, DAY, OPEN and since start come from the current v1 FIFO desk
ledger only while that desk reconciles with broker positions, without any
unclaimed/pre_ledger rows. Otherwise send null and `ledger_unreconciled`.
Any stale input also withholds the affected money. DAY additionally needs a
fixed, once-per-day exact SOD at America/New_York midnight with no missed
snapshot. Missing/reseeded SOD and v1 session-open estimates stay null with
`sod_missing`. A new envelope must never turn retained v1 money into fresh
exact values. J-family conversion requires each converted EUR money's existing
`fx` object: actual base, EUR quote, positive rate used, source and observedAt.
An unknown/stale rate or timestamp keeps that money null.

The v1 seed is **€5,000 per desk**, not €15,000: nixcfg `origin/main`,
`hosts/hsb0/docker/joe-board-pusher/project.mjs:12`, `desk-ledger.mjs:404`,
and `family-ledger.mjs:440` (the `virtualEquity = 5000` default). The parameter
becomes `virtualCapital` at line 456; lines 622–623 compute net PnL and equity
including that capital. Since start is net PnL relative to that capital within
the verified accounting scope. An unknown desk base means null
with `not_exact_yet`; do not infer it. The board's `performance.js:6` retains
the established **€15,000 aggregate** denominator. The contracts have no desk
capital field, so per-desk percentages remain absent.

New optional `desks[].pnlSources.day` and `.open` reuse the top-level source
shape, with `scope: "virtual-desks"` meaning KEEP-excluded desk money.
Each entry applies only to its parent desk and overrides the corresponding
aggregate entry. For a non-null value it needs `status: "available"`,
`observedAt`, and method `sod-virtual-equity` (DAY, with exact `periodStart`)
or `owned-lots-current-mark-fx` (OPEN). For null values use unavailable status,
null method/observedAt and a closed reason, also in `money.reasons[field]`.
Thus one unreconciled desk need not hide a reconciled sibling. Totals remain
null until **every** desk input for that field is exact; never sum a subset.
An unavailable aggregate source cannot mask an available desk source.
Without scoped sources the existing aggregate-evidence rule stays unchanged.
New reasons are append-only, require null values and withhold older retained
calculations; broker-session and KEEP-policy safety remain authoritative.

Cash is solely `brokerAccount.cash`, the raw EUR IB `TotalCashValue`, including
KEEP. Missing, non-EUR or stale cash stays null with its own reason. There is
no per-desk cash property; omit it rather than sending a new `money.cash` key.
No NAV, cash, KEEP worth or missing-field zero enters desk totals.

When `brokerAccount.observedAt` is later than the snapshot's `generatedAt`,
`/joe/data.json` and both `data` and `feeds.data.value` in `/joe/state.json`
withhold the account amounts, as Account History does. Each supplied amount
becomes null with its existing reason or `clock_ahead`. Omitted cash stays
omitted. Account panels can retain an earlier verified value with its original
receipt. Desk observations still advance. The five-second allowance for clock
skew applies only to generation versus server receipt. If the added reasons
would exceed the data byte limit, the read omits the optional null `cash`
field and keeps `reasons.cash`.

The board renders present values and complete Today/Since start percentages
through the exact-decimal path. Position last price, worth and open result,
kept rows and per-currency kept sums stay in exact units until one display
rounding to cents, half away from zero. These money displays bypass Number; kept
sums round only after addition, and a missing summand withholds the total.
New cell copy reads “start-of-day value missing”, “desk ledger not reconciled”,
and “position update is old”.
Repeated reasons still appear once per section, with each null field's full
accessible name. Synthetic exact/mixed snapshots live in `fixtures/phase-b.json`;
unit and P3/P5 scenarios cover validation, display, mixed availability and
recovery. The complete rev-10 contract digest and participant requirements are
in `release/contracts.json`. Producers must re-vendor it before coordinated
activation; fixture compatibility is not Amy's sign-off.

## Legacy v1 projection rules

The producer that can read `~/trading-team/shared/book.json` must emit exactly:

- one snapshot with schema `inspr.joe.household.v1`, `mode: PAPER`, and EUR values;
- exactly three unique desks: `j`, `joe`, and `joel`;
- a plain-language desk state: `working`, `sit-out`, or `stuck`;
- one current-action sentence and one learning/iteration summary per desk;
- paper equity, today's PnL, and since-start PnL per desk and in `totals`;
- the real HALT state, gateway health, and a short staleness threshold.

The existing compact snapshot remains valid. Producers may additionally emit
`money.openPnl`, `tradeCount`, and `heartbeatAt` on each desk, plus optional
position detail. Position rows accept desk, symbol, side, quantity, mark,
market value, day/open PnL, update time, and the frozen optional extensions
`currency` and `accountingScope`.

### Board health

Producers may emit `boardHealth` and `shortReason` together. Older snapshots
without either field remain valid. `boardHealth` is `green`, `yellow`, or
`red`; `shortReason` is one of these stable codes:

- green: `board_ok`;
- yellow: `snapshot_stale`, `retained_values`, `gateway_degraded`, or
  `open_unavailable_rth`, or `day_pending`;
- red: `halt_on`, `gateway_down`, `equity_unavailable`, `producer_stuck`, or
  `day_unavailable_rth`.

The browser treats this pair as advisory. It derives health again from the
current payload and current time, and accepts the producer result only when it
is worse. This prevents an old producer `green` from surviving after source
timestamps cross `safety.staleAfterSeconds`. Weekday New York regular trading
hours are 09:30 inclusive through 16:00 exclusive. Missing DAY or OPEN is
yellow when equity remains usable. The old red `day_unavailable_rth` code
remains accepted for compatibility; current producers use yellow `day_pending`. Outside those hours a known unavailable or not-wired
DAY/OPEN source does not prevent green when the rest of the board is healthy.

The default board banner contains one coloured light, a short label, a colon,
and a plain-language reason. The subtle “read more” control expands the header
in place to show full diagnostics and the Accounting diagnostic link. It stays
closed by default and supports keyboard and touch.

Consumer-only health reasons do not change the producer schema: a late or
absent `safety.gateway.lastSeenAt` makes a reported `ok` Gateway yellow and
unconfirmed; a failed browser fetch is yellow while the last snapshot is
recent; a snapshot older than three freshness thresholds is red as a stopped
board feed. The banner gives the reader a reload or Amy escalation action.
See [Gateway flap recovery](gateway-flap-recovery.md) for the operator checklist.

Healthz applies those time-based freshness words only to observation feeds.
Fleet Config is desired policy and changes on a reviewed revision, not on the
30-second producer cadence. In `inspr.joe.healthz.v2`, contract-set revision 12,
a valid unrejected Fleet Config therefore has state `current`; its `ageSeconds`
is the age of that revision, not evidence that policy is stale. The state remains
`current` until a replacement is accepted or a rejection/clock regression makes
it broken. Existing v2 health documents with Fleet Config state `fresh` remain
accepted during compatibility, but current servers do not emit that label.

For an intermittent incomplete-family snapshot, the browser retains the last
complete desk equity, desk total PnL, and household equity for at most
`safety.staleAfterSeconds` (300 seconds when absent). Retained values carry their
original observation time and make board health yellow; once that grace expires,
missing equity makes the board red. This consumer behavior requires no schema change.

### Proposed harness reliability signals (JOED-18; not implemented)

JoeDesk currently receives no observed status for Joe's `us-a-click` routine
or the paper flatten-arm schedules. Fleet Config declares cadence and routine
names, but those declarations do not prove a wake ran or a cron is armed.
`lastRunAt: null` alone is not a failure: it may be normal before a routine's
first due time. The proposed optional top-level `harnessSignals` array is a
**future contract**, not a field accepted by today's strict schema or shown
by today's UI. Producer and consumer must adopt and test it together.

Each entry would require `kind` (`joe-us-a-click` or `flatten-arm`), stable
`routineId`, `owner` (Joe or the owning paper flatten desk, including J2/J5),
`state` (`ok`, `at-risk`, `broken`, or `unknown`), `reasonCode`, `observedAt`,
`lastRunAt` (ISO time or null), `nextFireAt` (ISO time or null), and a short
`source` identifier. `observedAt` must record a direct harness/scheduler
observation, never the board snapshot generation time. `reasonCode` should be
an enum such as `none`, `paused`, `disabled`, `missed-window`,
`last-run-missing-after-due`, `rearm-failed`, or `source-unavailable`; no
free-form logs, commands, tokens, or account details belong in this field.
Only one current entry per `(kind, routineId, owner)` is allowed.

Illustrative proposed fragment (synthetic, not a current `/joe/data.json`
payload):

```json
{
  "harnessSignals": [
    {
      "kind": "joe-us-a-click",
      "routineId": "us-a-click",
      "owner": "joe",
      "state": "broken",
      "reasonCode": "last-run-missing-after-due",
      "observedAt": "2026-09-21T20:00:00Z",
      "lastRunAt": null,
      "nextFireAt": "2026-09-22T14:20:00Z",
      "source": "example-harness-observer"
    },
    {
      "kind": "flatten-arm",
      "routineId": "j2-1550-flatten",
      "owner": "j2",
      "state": "broken",
      "reasonCode": "rearm-failed",
      "observedAt": "2026-09-21T20:00:00Z",
      "lastRunAt": null,
      "nextFireAt": null,
      "source": "example-harness-observer"
    }
  ]
}
```

The producer must decide `broken` from observed scheduler state and the
routine's actual due window, not from `lastRunAt` alone. `flatten-arm` means
the wake is armed; it does **not** attest that positions were flattened or
that a placeOrder call succeeded. A source older than
`safety.staleAfterSeconds`, a missing observation, or a future timestamp becomes
`unknown` in the consumer and must never show green. If the optional array is
absent, JoeDesk makes no claim about routine health. A fresh explicit
`broken` flatten arm should make board health red; a broken click routine or
fresh `at-risk`/`unknown` signal should make it yellow, while preserving any
higher-priority HALT, Gateway, or accounting alarm. One short reason should
name the affected routine and tell the reader to notify Amy; full evidence
stays behind the existing board-health details.

Place a read-only **Routine health** line beside the Fleet Config Cadence and
Amy routines sections. It should show each observed routine's state and age,
with `Not reported` when no signal is supplied, clearly separate from editable
schedule settings. In plain words: **settings say when a routine should run;
health reports what the scheduler saw**. No pause, re-arm, restart, or flatten
control belongs on that line. Before implementation, agree on the producer owner and observation
frequency, add the optional field to `data.schema.json`, both validators,
synthetic examples and tests, and confirm the producer can supply the exact
status without leaking private harness logs.

Producers may also emit the additive top-level account observation:

```json
{
  "brokerAccount": {
    "equity": 31482.75,
    "currency": "EUR",
    "observedAt": "2026-09-08T06:00:00.000Z",
    "scope": "paper-account-including-keep",
    "status": "available"
  }
}
```

This is the paper broker account's authoritative EUR `NetLiquidation`, not a
sum of virtual desk equities. Its scope includes KEEP. `observedAt` is the
actual completed broker-book observation and must not advance on publisher
heartbeats. `available` requires a finite `NetLiquidation` whose own currency
proves EUR, a live gateway, and a fresh observation. Missing, invalid, or
foreign-currency values publish `equity: null` with `status: unavailable`.
After upstream loss or staleness, a last-good finite value may be retained with
its original `observedAt` and `status: unavailable`.

`totals` remains the sum of the three virtual desk money objects. If any desk,
including J, has incomplete accounting, the affected total fields remain
`null`; neither the broker account value nor a partial desk sum may replace
them. The server deliberately excludes `brokerAccount` from J, Joe, Joel, and
All bots history. Consumers must continue accepting older snapshots where the
additive object is absent. The board leads with virtual desk equity, labels the
configured EUR 15,000 virtual starting capital separately, and presents the IB
paper account NAV only as secondary whole-account detail: including KEEP and
not virtual desk capital.

### DAY and OPEN evidence

Numeric DAY values are displayed only when the snapshot carries matching
`pnlSources.day` evidence. This prevents an older producer's placeholder zero
from looking measured. The supported methods are IB `DailyPnL` or a durable
start-of-day virtual-equity baseline. Both must prove EUR and the
`virtual-desks` scope; a SOD source also names its exact `periodStart`.
Position-level `dayPnl` is likewise accepted and rendered only while that DAY
source is available; an unproved position zero is not a substitute.

OPEN uses IB unrealized P&L attributed to J, Joe, and Joel, or a producer
calculation from fresh complete execution-owned lots, current marks, and
explicit FX using method `owned-lots-current-mark-fx`. The owned-lots method
excludes KEEP holdings and unowned or netted residuals; it must not fill gaps
with estimates. A complete rollup publishes `money.openPnl` for every desk,
`totals.openPnl` as their sum, and an available `pnlSources.open` record with
one of those methods. Joel's grandfathered KEEP holdings remain outside the
virtual Stage-0 desk scope. Position-level `openPnl` follows the same evidence
gate and the same EUR `virtual-desks` scope.

Each source record includes an availability status, method, EUR currency,
scope, observation time, and short detail. When the Gateway is healthy but a
verified source or SOD baseline is still missing, money stays `null`; the board
labels the dash as not wired or baseline-pending instead of presenting an
outage. A down/degraded Gateway gets a distinct unavailable label.

For a DAY source whose `detail` starts with `session_open_proxy`, the board
labels the value `Session estimate` and retains the full producer detail as its
tooltip. The value is an estimate since the ISO timestamp named by the
producer, rather than an exact start-of-day result.

### J backfill summary

The producer may receive an optional `familyHistory` result from the ledger
adapter through `projectBook(book, { familyHistory })`. A valid result adds only
`desks[j].backfill`; older producers and snapshots without it remain valid.
The public summary is deliberately smaller than the private ledger result:

```json
{
  "backfill": {
    "status": "BEST_AVAILABLE",
    "fullTotalAvailable": false,
    "capturedSubtotal": {
      "realizedPnl": -37.125,
      "currency": "USD",
      "method": "captured-fifo-matched-roundtrips",
      "executionCount": 43,
      "commissionCount": 42,
      "fromInclusive": "2026-09-10T08:00:00.000Z",
      "throughInclusive": "2026-09-10T08:05:00.000Z",
      "points": [
        { "at": "2026-09-10T08:00:30.000Z", "realizedPnl": -4.5 },
        { "at": "2026-09-10T08:05:00.000Z", "realizedPnl": -37.125 }
      ],
      "pointsTruncated": false
    },
    "coverage": {
      "target": {
        "fromInclusive": "2026-09-10T08:00:00.000Z",
        "toExclusive": "2026-09-10T08:20:00.000Z"
      },
      "completeIntervalCount": 0,
      "knownIntervalCount": 1,
      "gapCount": 1,
      "firstGap": {
        "fromInclusive": "2026-09-10T08:05:00.000Z",
        "toExclusive": "2026-09-10T08:20:00.000Z"
      }
    },
    "missingOpeningLotCount": 1,
    "orphanCommissionCount": 1
  }
}
```

`BEST_AVAILABLE` means the captured subtotal is useful but partial. It stays in
its evidenced native currency; a USD subtotal is never converted to EUR when
historical FX is absent. `fullTotalAvailable` can be true only for `COMPLETE`
coverage with finite ledger equity, no gaps, no missing opening lots, and no
orphan commissions. Even then, `backfill.capturedSubtotal` remains presentation
metadata and never replaces `desks[j].money`, household `totals`, or history.

`capturedSubtotal.method` is optional for compatibility. The only evidenced
value is `captured-fifo-matched-roundtrips`: J-family FIFO matched round trips,
net of recorded fees and calculated only from family-owned fills. The board
labels that value “J-family FIFO, net of fees.” An absent or `null` method makes
no FIFO claim. Producers map missing, unavailable, and unrelated account-level
methods to `null`, and must emit `null` when the captured subtotal is
unavailable. Broker account realized PnL or average-cost results must not be
substituted because concurrent activity can share a symbol. This method does
not change or populate full J money, virtual desk totals, History, or FX.

`capturedSubtotal.points` and `pointsTruncated` are an optional pair, so older
backfill summaries without a curve remain compatible. When present, the array
contains at most 2048 cumulative native-currency realized-PnL observations.
Every point inherits `capturedSubtotal.currency`; point objects cannot carry a
second currency or any account, receipt, or execution identifier. Timestamps
must be strictly increasing RFC 3339 values inside the inclusive capture
interval, and the last point must match `realizedPnl` within `0.000001`.
Same-time fills therefore arrive already aggregated. The producer and clients
reject malformed curves rather than inventing an opening anchor, a wall-clock
endpoint, or an FX conversion. `pointsTruncated: true` means only the latest
captured points are shown.

The public projection includes only bounded counts and time intervals. It
discards gap reasons, raw account and execution identifiers, receipt objects,
and the contents of missing-lot or orphan-commission arrays. The J card labels
best-available data as “Captured results (partial)”, shows the native-currency
subtotal and fill count, and states that the full J total is unavailable while
coverage gaps remain. A new `familyHistory` result appears on the next ordinary
snapshot push without changing broker observation time or history semantics.
The J card disclosure and the History tile plot only these actual observations.
Inside History the panel is titled “Captured J results · [currency] · partial,”
uses the existing 1D (exact trailing 24 hours), 1W, 1M, and ALL controls, and
keeps its native-currency scale separate from the complete EUR equity chart.
An empty range is shown as empty; no anchor, endpoint, zero, or FX value is
invented. This remains separate from the preserved household History dataset
and never adds a J, Joe, Joel, or All bots history point.

A desk may also carry an `accounting` object beside (not inside) `money` with
all three fields: RFC 3339 `periodStart`, method
`execution-fifo-net-current-fx`, and a 1–240 character printable-English
`detail`. Its presence means that desk's total PnL is scoped to that verified
period and method; absence retains the legacy since-start meaning. For J, the
current producer period begins at `2026-09-10T04:00:00Z` (10 September in New
York), combines J and J2–J5, deducts recorded commissions, and converts using
explicit observed FX. Unverified 2–3 September records are excluded rather
than described as losses or lifetime performance.

A desk may independently carry a `historyBasis` string: a stable, lowercase
calculation-definition identifier (1–96 characters; letters, digits, dots, and
hyphens). It is not a poll, deployment, or snapshot identifier. A producer
must change it only when that desk's money definition becomes incompatible
with its earlier observations. The corrected Joel Stage-0 projection uses
`joel.stage0-keep-excluded.v1`; it excludes the grandfathered KEEP SXR8 and
TSLA×1 positions from Joel money. The tag begins on the first newly published
observation and must never be backdated onto existing history.

`historyBasis` does not replace J's `accounting` object. J continues to use its
verified execution-FIFO period and method metadata, while Joe and Joel remain
independent desk series. An absent `historyBasis` retains legacy/untyped
semantics and must not be guessed from an equity value.

### Position coverage semantics

Position detail is optional at every level. A missing `positions` key means
**unavailable** — the consumer must not treat absence as a known-empty book or
infer EUR, Stage-0, or desk ownership from it.

| Shape | Meaning |
|---|---|
| key absent | unavailable for that scope |
| `[]` | complete known-empty coverage for that scope |
| `[{…}]` | one or more supplied rows for that scope |
| `null`, non-array, or invalid row | invalid snapshot (rejected by server validation) |

Producers should prefer per-desk `desks[].positions` arrays. Each row still
carries an explicit `desk` that must match its parent desk id. A legacy
top-level `positions` array remains accepted when rows name their desk
explicitly; unknown symbols must never default to Joe or any other desk.

Optional row fields keep their own null/absent rules:

- `currency` — when absent, position monetary values are unavailable for
  display (not silently EUR). When present, it is an uppercase three-letter
  ISO 4217 code such as `EUR` or `USD`.
- `accountingScope` — when absent, accounting classification is unavailable
  (not silently Stage-0). When present, it is either `stage0` or `legacy`.

When optional position fields are not present, the board shows an explicit dash
or empty-table message; it never invents a zero position, a currency, an
accounting label, or a healthy heartbeat.

The rebuilt board (JOED-23) reads only the board server: `/joe/state.json`
every 15 s, `/joe/history.json` every 30 s (parsed and validated in a worker)
and `/joe/fleet-config.json`, each through the shared `acceptRead` boundary and
ranked by the shared `panelStates` selector at the server's anchored clock.
There is no browser-side ingest and no `window.JoeBoard` helper surface; the
v1 helpers it exposed do not apply to the v2 contracts.

## Unmapped v2 desk positions (manifest revision 9)

The shared `contracts/` data ID remains `inspr.joe.household.v2`. Revision 9
adds optional pusher-owned `positions.rows[].reasons.desk` to the closed reason
bag and appends `desk_unmapped` to the reason enum: the broker reports this
position, but the dated ownership mapping has no desk for it. Keep that row
as `scope: "stage0"`, `desk: null`, with its own desk reason; never guess a
desk or drop it. A stage0 null desk without `reasons.desk` fails `deskRequired`.
A non-null desk plus a desk reason, or any KEEP row with a desk reason, fails
`contradictoryDesk`. A panel/session reason cannot replace the desk reason.
KEEP still uses `scope: "keep"`, `desk: null`, without a desk reason. Legacy
rows need no new reason. Every valid rev-8 payload stays accepted.

The position's existing visible name line, title and accessible name read
**No desk · not matched to a desk**, via the shared cell-reason copy, with no
desk colour or mark. Unmapped stage0 rows sort after the desk rows and do not
enter desk counts, desk money or Today totals. Other ordering stays unchanged.
On Amy's switch snapshot, values remain null with their own `not_exact_yet`
reasons, showing em dashes and visible explanations; no partial total is
derived. Producers re-vendor the complete `contracts/` directory and the
revision-9 digest in `release/contracts.json` before coordinated activation.

## Results v2 daily closes and missing summaries

Download the raw [Results shortcuts](results-shortcuts.html) HTML file and
open it locally in your browser. Choose a Vienna date and period once, then
open All desks, J, Joe or Joel on your signed-in paper board.

The rebuilt Results feed uses `inspr.joe.household.results.v2` and the shared
`contracts/` package (manifest revision 7). Its producer sends `days[]` and
`trades[]` to `POST /joe/inbox/results`; `receivedAt` and `missingDays` are
server-owned and must be omitted at ingress. See README “Results ingress” for
the complete acceptance and producer-pin contract.

The board independently records the last exact History-equity observation of
each desk on every observed Vienna date. `GET /joe/results.json` clones the
accepted document and projects those values into the existing
`days[].desks[].equityClose` cells where they fill an omitted/null executor
close. It may add an omitted date using trade counts and exact
realised-net/fee sums derived from `trades[]`. From the daily ledger's first
retained observation through the Results generation date, the protected read
contains every Vienna date and all three desk cells. The persisted producer
document is unchanged.

For a finished past Vienna date, a non-null executor close is authoritative.
The board value is an exact point-in-time observation but may precede the
executor's finalized close, so a differing producer value remains unchanged in
the protected read. For the still-open current Vienna date, Results calculations
use current exact, non-retained desk money from the data snapshot; neither the
producer's provisional daily cell nor the recorded fallback stands in for it.
Thus a desk with no producer close can still use the independently observed
fallback, without silently changing a close the producer supplied.

This read projection does not remove `missingDays`: that diagnostic still says
the producer omitted a closed-trade daily summary, even when the server can
derive its trade sums and supply independently observed desk closes.

No observation means no close: the server never copies a prior date, estimates
through a History gap, or treats a zero-trade summary as proof that equity did
not move. A required close with neither reported nor observed exact money stays
unknown. The protected read represents that absence as an explicit null, and
the hero says that no exact desk close was reported or recorded. Current-day
calculations still require current exact desk money rather than either daily
cell. The Results worker reindexes when this independently stored projection
advances, even when the executor sequence and receipt are unchanged. If the
projection would exceed the Results byte budget or otherwise fail the unchanged
v2 contract, the server returns the accepted producer document unchanged.

Each Vienna date may appear only once in `days[]`. A second summary for the
same date is rejected at its `date` field with `uniqueDay`; otherwise two
individually reconciled rows could claim different equity closes and make
period performance depend on their array order.

At each acceptance, `missingDays` lists sorted unique past dates that have
closed trades but no `days[]` entry, using explicit `Europe/Vienna` dates for
both `closedAt` and the server receipt. The accepted Results read includes the
list only when nonempty. A missing daily entry returns 200 and a warning, not
422. The current open Vienna date, future dates and reported partial-coverage
days do not warn as missing. Full-day reconciliation and exact trade arithmetic
still apply independently.

For example, trades closed on 15 October 2026 with only 14 October in `days[]`
produce `missingDays: ["2026-10-15"]` when received on 16 October in Vienna.
Before Vienna midnight closes the 15th, that date does not warn. On 25 October,
both repeated 02:30 hours and the final instant before midnight belong to the
same 25-hour Vienna date, regardless of the server's local time zone.

Diagnostics persist with the accepted record; a later accepted push recomputes
them. The affected calendar day and selected day's summary display the existing
sentence-case **Stale** warning treatment, with a missing-summary explanation
in the accessible label/tooltip. Calendar geometry stays fixed, including on
phones where the icon remains visible. Trade amounts remain visible; a desk
filter with no trades on the affected date does not warn.

For a **closed past Vienna date**, `coverage: "partial"` shows **Partial** in
the calendar's existing warning slot (half-circle SVG).
Desktop cells replace their note with **Partial** in full ink; phone cells show
only the icon. On gain/loss/flat tints the icon inherits the cell's ink; a
neutral no-trade Partial uses the warning token. Both theme token sets keep
icon contrast at least 3:1. The accessible label adds “Partial: this day's
record is incomplete” and the reason. The day panel and phone sheet show
**Partial · N trades · ±€X so far**, with “Part of this day's activity couldn't
be confirmed, so its result may be incomplete.” as the default info-note line.
Exact trade amounts stay visible and remain the source for trade totals.

`{date, desks: {}, coverage: "partial", partialReasons: ["history_gap"]}` is
valid even without any trades. A reasonless partial row is valid for the open
Vienna day when no real cause exists beyond the day still being open.
Unknown partial summary money stays `null`. With no visible trades, the cell
shows a muted **—**, its neutral surface and hairline, plus the warning; the
day summary reads **Partial · record incomplete**, with the same reason.
Neither view claims €0, “no trades” or “sat out”. Coverage applies to the day,
including when a selected desk has no visible trades. **Stale** wins when a
missing-summary diagnostic and partial coverage coincide; each view has one
warning only. From Vienna D+2 onward, a date D still partial instead shows
**Stale** with “Stale: still incomplete;” plus the partial reason in its
accessible label. The partial reason stays on the day-note line. Known amounts
still say “so far”; unknown amounts show **—** without “so far”. When narrow,
the day panel/sheet drops the trade count before the status, amount or “so far”.
Calendar cells never say “so far”. The open Vienna date and future dates have
no marker. Today's known partial amount says **so far**; its reason note appears
only for explicit producer reasons, never the generic default or a lead without
reasons. The shared Vienna helper and date-key arithmetic
cover midnight,
DST changes and month boundaries without measuring elapsed 24-hour intervals.

Coverage and nullable summaries pass through acceptance, persistence, restart
and `/joe/results.json` unchanged. Both client read paths index partial dates
without using summary money for trade P&L; the worker's transfer preserves them.
The schema ID stays v2. The desktop calendar month summary appends
**incl. N partial days** in its own warning segment, counting every closed partial
date, including Stale-escalated dates. Today, future dates and missing-summary
Stale dates without partial coverage are excluded. With no trades and a
counted partial date it reads **No trades recorded this month ◑ incl. 1 partial
day**. One plain breaking space precedes the warning SVG separator; it collapses
at a wrap so the icon starts flush with the sentence's first line. There is no
middle dot; the icon and words stay one nowrap unit, as on the hero sentence.
“Over N trading days” shortens to “in N days” first if necessary. The
summary stays on one line and is hidden on phones. No partial hint appears in
the record-status line, period tiles or week column.

Manifest revision 5 adds optional `days[].partialReasons`: a nonempty, unique
array in this canonical order. It is permitted only with `coverage: "partial"`.
Revision 6 requires at least one reason on every closed partial day: its date
is before the server receipt's Vienna date, computed with the same DST-safe
`viennaDay` helper and receipt used by `missingDays`. The open Vienna day may
omit `partialReasons` unless a real cause exists (e.g. `fx_missing`), in which
case the producer emits at least one. `capture_gap` is reserved for a real
mid-day tracking start, never merely an unfinished day. The enum is unchanged.
`avg_cost_mismatch` is reserved, accepted and rendered but not yet emitted by
producers. The optional
positive integer `unattributedCount` (minimum 1) is present only when known and only with
`unattributed_activity`. Semantics return per-day 422 errors:
`$.days[i].partialReasons` / `partialReasonsRequired` (closed partial day
without reasons), `partialCoverageRequired` or `canonicalOrder`, and
`$.days[i].unattributedCount` / `unattributedReasonRequired`. Empty/duplicate arrays,
unknown codes and invalid counts (including zero) fail schema validation with
422; zero reports `$.days[i].unattributedCount` / `minimum`. When no cause exists,
omit the array; `[]` still fails `minItems`. The server supplies the trusted
receipt to ingress validation through `acceptSnapshot`; producer validation
can pass an expected `receivedAt` option to check this rule locally. Served
validation uses the persisted receipt, preserving an accepted open-day record
after midnight or restart.

An exact retry of the last accepted Results push (same sequence and producer
payload, ignoring object key order) leaves the feed and its original receipt
unchanged. If Vienna midnight has passed, the retry can now return 422 with
`partialReasonsRequired` for the previously open day. It neither consumes the
one-time exemption below nor changes an existing feed error, even after restart
or more than five minutes later.

A midnight-straddle rejection keeps its usual 422 reason and errors but leaves
the feed reason, last accepted snapshot and rejection file unchanged once until
the next accepted Results push. This applies only when every validation error
is `partialReasonsRequired` for the snapshot's generated Vienna day, receipt is
on the next Vienna calendar day, and receipt follows generation by at most five
minutes. The server logs `rollover_resend_pending` with only the two instants and
failing dates. A second qualifying rejection before acceptance is stored
normally. This one-shot flag is in memory; a server restart re-arms it. Without
a resend, normal `snapshot_stale` at 60 seconds exposes the aging snapshot.

| Reason (canonical order) | Cell short label | Exact note sentence |
| --- | --- | --- |
| `capture_gap` | Capture gap | Trade capture had a gap on this day. |
| `history_gap` | History gap | The trade history has a gap that covers this day. |
| `broker_trade_count_mismatch` | Broker trade count mismatch | Our trade count differs from the broker's. |
| `broker_realised_pnl_mismatch` | Broker result mismatch | Our result differs from the broker's by more than €0.01. |
| `unattributed_activity` | Unattributed activity | Some trades couldn't be matched to a desk. |
| `avg_cost_mismatch` | Average-cost mismatch | Our average cost differs from the broker's. |
| `fx_disabled` | FX sampling off | EUR conversion was switched off for this day. |
| `fx_missing` | FX missing | No EUR exchange rate was recorded for this day. |
| `broker_evidence_missing` | Broker evidence missing | The broker hasn't confirmed fees or results for some trades yet. |

The note leads with **Result may be incomplete.**, then one sentence per reason.
With a known positive count, unattributed activity reads **1 trade couldn't be
matched to a desk.** or **N trades couldn't be matched to a desk.**, with U+00A0
between the number and unit. Omit the count when unknown; never send zero.
`fx_disabled` suppresses `fx_missing`. Rendering ignores unknown future codes;
when no known code remains, closed days use the legacy default sentence and today
has no reason note. Today with `fx_missing` shows **No EUR exchange rate was
recorded for this day.** Raw codes never appear.
The cell aria uses only the first short label, then **, and N more** where needed;
escalated aria stays **Stale: still incomplete;** plus those short labels.
Desktop panels show every reason. Phone sheets show the first two reason
sentences and a keyboard-accessible 44 px **+N more** button, named **Show N more
reasons** (singular **Show 1 more reason**). Activation removes the button and
focuses the first revealed sentence (`tabindex="-1"`) in a polite live region.
Reopening starts collapsed. The sheet reserves its expanded content height,
capped at 80vh; collapsed spare room stays at the bottom. Revealing changes
neither sheet top nor height, and short days have short sheets. A desk filter
adds **Applies to the whole day; this desk may be unaffected.** after the reason
or legacy default sentence; today gets this scope only with explicit reasons.
The reason/desk block and the positions note are separate paragraphs with an
8 px gap in both the desktop panel and phone sheet. The reserved expanded height
includes this gap. Today without reasons has only its positions note if a matching
position exists, otherwise no note. Today with no trades in the selected desk, including
an empty-desk row, reads **No trades so far**, without Partial or “record incomplete”.

The row `{date, desks: {}, coverage: "partial", partialReasons: ["history_gap"]}`
is valid and remains **—** under all desk filters. It adds no money or trades to
range totals and counts toward the closed-partial-day hint. The complete shared
contract package, manifest/release requirements and runtime closure are pinned
together; downstream re-vendoring and producer sign-off remain coordinator gates.

## Local layout

The rebuilt board (JOED-23) has a fixed layout: no GridStack, no layout menu
and no layout storage. The old `joe-board-layout-v1` key is left untouched and
unread. Charts are plain SVG drawn by the board's own modules, so no vendored
library or public CDN is involved.

Use `null`, not zero, when a money value is unknown. Set `stuck` and add a short
entry to `issues` when a desk cannot continue. The combined board signal keeps
the underlying detail available without placing per-desk diagnostic prose in
the default banner.

Do not copy raw account identifiers, order payloads, credentials, or the whole
book into this file. `data.json` is a small projection, not an archive.

## Atomic host sync

After the Mac-side `book.json` mapper produces a contract-valid snapshot, stage
and replace it atomically. Adapt only `JOE_WEBROOT` to the hsb1 nginx bind mount:

```bash
JOE_WEBROOT=/var/lib/joe-dashboard
install -d -m 0755 "$JOE_WEBROOT"
jq -e '.schema == "inspr.joe.household.v1" and .mode == "PAPER" and (.desks | length == 3)' joe-data.next.json >/dev/null
install -m 0644 joe-data.next.json "$JOE_WEBROOT/data.json.next"
mv "$JOE_WEBROOT/data.json.next" "$JOE_WEBROOT/data.json"
```

Bind-mount that single file at
`/usr/share/nginx/html/joe/data.json:ro` for the legacy hsb1 LAN board if still
enabled. Primary cloud path is `https://cs0.barta.cm/joe/` behind HostDash
oauth2-proxy / Zitadel. csb0 `joe-board` accepts machine pushes at
`POST /joe/inbox` (Bearer token; no browser OAuth on that path) and serves the
latest snapshot at `/joe/data.json` to authenticated browsers. Canonical hosts
for the full board UI include `cs0.barta.cm`, `cs0`, `hsb1.lan`, Tailscale CGNAT
IPv4 (`100.64.0.0/10`), hsb1 `*.ts.net` names, and localhost. Other public
hostnames stay on the private stub before any `data.json` fetch.

## Release/deploy hand-off

After this repository PR lands:

1. bump the `hostdash` flake input in `nixcfg`;
2. add the hsb1-only `data.json` bind mount/producer wiring;
3. build the hsb1 configuration;
4. deploy hsb1 through the normal HIL-gated host path if the change requires it;
5. verify `http://hsb1.lan/joe/` (legacy) and/or Tailscale IP render three desks if still mounted;
6. verify unauthenticated `https://cs0.barta.cm/joe/` redirects to login via oauth2-proxy;
7. verify authenticated `https://cs0.barta.cm/joe/` renders the household Desk from inbox data;
8. verify `POST /joe/inbox` without token is rejected and with token updates within ≤35s.

This repository change does not perform the nixcfg bump or live deployment.
