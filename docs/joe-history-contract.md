# Joe household history contract

`GET /joe/history.json` is the desk time series companion to `/joe/data.json`.
It serves the unchanged `inspr.joe.household.history.v2` contract from
`contracts/history.schema.json`: `schema`, `seq`, `generatedAt`, `receivedAt`,
`points`, `sizeBytes`, and optional `compactedThrough`/`reason`. Each point has
`t`, `desks.<id>.money` (EUR decimal-string money or null with `reasons`), optional
per-desk `accounting`/`historyBasis`, and `totals`.

## Unlimited history retention

Desk and paper-account observations have **no age cutoff**. JoeDesk keeps
every observed Vienna date. Under storage pressure it thins intraday points
progressively, preserving actual observations, their original times, daily
closes and extrema. Dates with no observations stay missing. Compaction
cannot recover samples removed by older releases.

| Store | Byte limit | Record limit |
| --- | ---: | ---: |
| `history-state.json` | 32 MiB | 50,000 points |
| `account-history-state.json` | 8 MiB | 50,000 points |
| `account-closes-state.json` | 8 MiB | 25,000 days |
| `desk-closes-state.json` (Results cache) | 2 MiB | 2,196 days |

The first three limits protect storage. If required observations alone exceed
a limit, the live recorder keeps the previous file intact and reports
`history_size_limit` for desk History or `history_write_failed` for an account
store. Waiting for older dates to expire cannot clear this condition. The
separate Results cache continues to keep its latest 2,196 observed dates.
Its window does not shorten either history.

The pinned v2 reader accepts 8 MiB and 10,000 points per document.
`history-state.json` uses `joedesk.history-store.v2` while it fits. A larger
store uses `joedesk.history-store.v3` with the same fields and all retained
points. The server checks every page against the v2 contract and checks
strict timestamp order between pages. Disk `sizeBytes` measures the entire
UTF-8 envelope, including itself. The chart receives a v2 view of a large
store, with older intraday extrema thinned further for display. It keeps
daily closes and marks unproven intervals as gaps. If even the daily view
exceeds one document, the response explicitly reports `history_size_limit`
and shows the newest portion. The full store continues recording independently.
The view has its own measured `sizeBytes` and matching continuity evidence.

Each desk field requires a fresh, unretained, reason-free panel reading.
A missing or rejected reading affects that field and its household sum.
Other desks keep their own exact amounts. The inbox translates the producer
reason `intent_unmatched` to the v2 reason `desk_unmapped` for desk money
and P&L evidence. Session and policy checks still apply.

Desk-envelope `generatedAt` and `receivedAt` are the same trusted server receipt
time; point `t` preserves producer time. On restart, a missing or different
receipt timestamp is invalid storage because its freshness age cannot be trusted.
The server leaves those bytes untouched, reports `history_write_failed`, and
continues accepting data and recording the independent account stores.

Each desk's compatibility identity is composite:
`[historyBasis ?? null, accounting.periodStart ?? null, accounting.method ?? null]`.
An explicit basis adds to, and never replaces, the accounting identity. A change
creates a boundary for that desk alone. Untyped old-only series remain one
legacy basis. All-null rows without metadata are unknown, not a new basis;
a trailing unknown row breaks the solid observed series, and matching known
observations on both sides keep that break. The newest contiguous compatible
run supplies each selected desk's observations and comparisons in every range,
including ALL. Older points remain stored; no consumer infers a basis cutover
from a money value.

## Daily desk closes

`desk-closes-state.json` preserves History's last exact desk-equity observation
for each cached Vienna calendar date. Its envelope
format is `joedesk.desk-closes-store.v1`; the value has schema
`inspr.joe.desk-closes.v1`, `timeZone: Europe/Vienna`, and sorted `days`. It is
an independent bounded atomic/fsynced mode-0600 store with a 2 MiB cap and the
latest 2,196 observed dates.

One day entry is:

```json
{
  "date": "2026-11-26",
  "desks": {
    "j": {
      "equityClose": { "amount": "5000", "currency": "EUR" },
      "observedAt": "2026-11-26T20:00:00.000Z",
      "basis": "[\"j.paper.v2\",null,null]"
    }
  }
}
```

`observedAt` is the accepted snapshot generation time, exactly the timestamp of
the corresponding History row. `basis` is History's composite identity
`[historyBasis, accounting.periodStart, accounting.method]`. Each exact desk
equity replaces only an older observation for that desk and date. Another desk
can remain absent. Null, retained or reason-bearing values cannot erase a close
or renew its timestamp. A date with no exact desk values has no entry. Nothing
is interpolated, estimated, synthesized, or carried into another date; these
are last-observed daily values, not NY market closes.

After a successful data acceptance the recorder first visits all still-retained
History rows available to the board, which backfills the cache on first use,
then independently considers the current selected desk equities. Thus a History
write failure cannot prevent an exact current close from being recorded. Store
failure cannot block the snapshot, desk History, account stores, or Results
producer storage.

`GET /joe/results.json` may project this store into the existing v2
`days[].desks[].equityClose` cells without changing `results-state.json` or the
sealed contract. It fills an omitted/null executor close, supplies an observed
quiet date, or fills a missing desk. From this ledger's first retained
observation through the Results generation date, the read makes every Vienna
date and all three desk cells explicit. Any new full-day summary is derived
exactly from the Results trade list; a new partial-day desk keeps its summary
money null.

For a finished past Vienna date, a non-null executor close is authoritative and
is never replaced by a differing board observation: the latter is exact at its
timestamp but may be an earlier intraday value. For the still-open current
Vienna date, Results calculations use current exact, non-retained snapshot
equity rather than either daily cell. A desk/date with neither a reported nor
recorded exact value is null, never forward-filled, and the result explains
that no exact close was reported or recorded. If this projection cannot fit the
unchanged Results byte budget, the accepted producer document is served
unchanged.

This store uses the same missing, damaged, future-version, discontinuity-journal
and retry policy documented below for the account stores. A missing file starts
with `feed_not_received`; valid data creates it on the next accepted snapshot.
Corrupt bytes are preserved before replacement, future formats remain read-only,
and I/O failures report `history_write_failed`.

## Account observations (JOED-150)

The server records whole paper-account equity and cash from `brokerAccount`,
including kept holdings, separately from the desk totals. Amounts preserve the
exact EUR decimal strings, including zero and negative cash; no conversion,
rounding, summing, interpolation or last-good substitution takes place. Only
fresh, unretained, reason-free panel values from an accepted new generation
qualify. Other observations contain null with the existing per-field reason,
or `source_unavailable` when the field was absent. The account's own
`observedAt` is preserved; a timestamp ahead of snapshot generation is withheld
with `clock_ahead`.

The persisted desk file contains no account data. Its size, compaction
and validation are independent of account recording.

Account samples live in **`account-history-state.json`**, envelope format
`joedesk.account-history.v1`. The value has schema `inspr.joe.account-series.v1`,
`generatedAt`, `receivedAt`, and chronological `points`. An account point is:

```json
{
  "t": "<snapshot generatedAt UTC instant>",
  "account": {
    "observedAt": "<brokerAccount observedAt UTC instant or null>",
    "equity": { "amount": "<exact decimal string>", "currency": "EUR" },
    "cash": null,
    "reasons": { "cash": "source_unavailable" }
  }
}
```

The timestamp `t` is the accepted snapshot generation; `account.observedAt` is
the broker observation time, or null when absent. As in desk History, envelope
`generatedAt` and `receivedAt` are the server receipt time, while point `t`
preserves producer time. Validation uses the acceptance contract's shared
`MAX_CLOCK_AHEAD_MS` tolerance, including its boundary, relative to `receivedAt`;
it never clamps accepted producer timestamps to receipt time. Each field is
independently exact or null; `reasons` contains only null fields. Reason-bearing values are
unavailable even when they contain an amount. No account identifiers are copied.
Older desk-only files do not create account points: absent means not recorded,
never zero.

Above 10,000 points or at 80% of the account byte budget, the recorder
compacts the series. Within the newest 14 days it keeps real samples at most
15 minutes apart wherever the raw cadence permits and retains both ends of
longer raw gaps. Older dates keep daily equity and cash extrema, endpoints,
last exact field observations and both sides of each null gap. The recorder
also protects the last broker observation of each field on its own Vienna
date when it differs from the snapshot date. The time series reserves 4 KiB
for recovery metadata. Account write failures cannot stop desk History or
daily recording, and desk corruption cannot stop either account series.

## Daily account closes

`account-closes-state.json` sits next to `history-state.json`, independently
persisted using the same bounded atomic write, fsync, rename and mode 0600.
Envelope format is `joedesk.account-closes-store.v1`; its value has schema
`inspr.joe.account-closes.v1`, `timeZone: Europe/Vienna`, and sorted `days`.

The day boundary uses the board's existing `viennaDay` helper on the broker
observation timestamp. Vienna calendar days align with the existing History
retention/compaction and board day helpers, and work beyond the pinned trading
calendar's coverage. These are last-observed daily values, **not NY market
closing valuations**. Weekends may have entries if exact observations arrive.
The current day remains provisional. DST and NY/Vienna offset mismatches do
not change this rule.

To compare a reading’s Vienna reporting date with its New York accounting
date, save the [offline clock comparison](board-clocks.html) and open the
HTML file locally in your browser.

A day's entry is:

```json
{
  "day": "<Vienna YYYY-MM-DD>",
  "t": "<latest exact field observation UTC instant>",
  "equity": { "amount": "<exact decimal string>", "currency": "EUR" },
  "cash": null,
  "equityAt": "<equity observation UTC instant>",
  "cashAt": null
}
```

Each exact field replaces only an older observation of that same field and
date. Equity and cash can therefore have different observation timestamps.
Unavailable samples cannot erase a close or renew its timestamp. An unrecorded
field and its timestamp are both null. A day with no exact account fields has
no entry. Missing days are never synthesized, and nothing carries into the
next day. Repeated broker observations cannot create a new day's close merely
because their snapshot generation or transport receipt advanced. Late broker
observations can update an older field/date without regressing a newer one.

Account closes never age out. A write exceeding the limits above fails
without removing the earliest date. The daily recorder works independently
of time series compaction and storage failures.
Both account stores use the following independent recovery policy:

- A missing file starts empty with `feed_not_received`, clearing after its
  first successful recording. No older account observations are invented.
- A file or journal I/O error reports `history_write_failed` without moving or
  replacing the file. A later recording retries the load before appending, so
  temporary read failures cannot restart a healthy series from empty memory.
- A corrupt, oversized or unknown-format file starts empty with
  `contract_invalid`. Before the first replacement write, the server atomically
  renames its bytes to `<filename>.damaged-<UTC instant>` (adding a numeric
  suffix on collision), then fsyncs the directory. The damaged bytes survive.
- Recovery adds `{ discontinuity: { at, reason: "contract_invalid", preservedAs } }`
  to the new envelope and API series. `preservedAs` is the damaged basename.
  Its reason stays visible after successful writes and restarts. A bounded,
  atomic mode-0600 `<filename>.discontinuity.json` journal records the same
  marker before the rename, so an interruption before replacement cannot hide
  the loss. Keep that journal and preserved file with backups. Each later
  corruption gets a new timestamp and preserved name, even if an earlier
  preserved copy has been retired.
- Recognized future versions (`v2` and higher) stay untouched and read-only,
  returning `store_version_unsupported`. New observations continue to the
  other stores. This release never overwrites or quarantines a future format.
- Write failures retain committed data and report `history_write_failed`.
  Successful writes clear a transient write reason; a durable discontinuity
  remains `contract_invalid`. A rename followed by directory-sync failure
  honors the committed data while reporting the failed durability check.

An invalid journal keeps that store read-only with `contract_invalid`; an
unreadable journal is retried as an I/O failure. For recovery, stop the server
and back up the store, journal and preserved copies together. Restore a valid,
matching journal/store pair from backup, then restart and verify the series.
Loss markers never expire. To acknowledge a loss and clear its alarm, with the server stopped and
the backup retained, remove the `discontinuity` property from the valid store
envelope and retire its journal together; restart and verify both history and
the cleared reason. Clearing only one leaves the other marker active. This
operator action acknowledges the gap; it does not reconstruct missing values.

## Offline historical import

Use a stopped, backed-up paper dashboard or a private copy. The server holds
state in memory and could replace an offline edit at the next snapshot. Back
up the **entire directory**, including continuity, journals and damaged copies.
The older v2 migration utility has a 16 MiB file limit, a fixed list of names
and a v2-only desk reader. An older server may also reject expanded stores.
Keep the original backup for rollback.

Supply a JSON array, a single observation, a `{"points":[...]}` object or one
observation per line in a `.jsonl` file. Each row has a canonical UTC `t`,
with desk fields, an account observation or both. Use only independently
verified paper observations. This example includes a real zero and missing cash.

```json
[
  {
    "t": "2025-01-03T20:00:00.000Z",
    "desks": {
      "j": {
        "historyBasis": "j.paper.v2",
        "money": { "equity": { "amount": "5000.00", "currency": "EUR" } }
      }
    },
    "totals": {},
    "account": {
      "observedAt": "2025-01-03T19:59:58.000Z",
      "equity": { "amount": "0", "currency": "EUR" },
      "cash": null,
      "reasons": { "cash": "source_unavailable" }
    }
  }
]
```

Desk rows use the History contract above. Omitted totals default to `{}`.
Account rows require both `equity` and `cash`, with a reason for each null.
Use exact EUR decimal strings and the original broker timestamp. The importer
rejects invalid rows, including invalid duplicates, and future snapshot times.

```sh
node scripts/backfill-history.mjs --data-dir ./paper-copy --input ./observations.jsonl --dry-run
node scripts/backfill-history.mjs --data-dir ./paper-copy --input ./observations.jsonl --apply
```

Preview is the default. The JSON report lists the files that would change and
counts added, skipped and gap-filled points or days for each store. To repair
null fields, add `--fill-null-gaps` to both commands. Without the flag, an
existing timestamp or close date wins in full. With it, a missing field can
receive an exact observation on a compatible desk basis or at the same broker
time. The importer removes the filled field's reason. It never replaces a
non-null value or moves its observation time, including on an existing daily
close. New daily entries use the latest accepted exact field on that Vienna
date. No amount is inferred from another desk, date or series. When the Results
cache cannot mirror every date, the importer preserves existing cache entries
and uses the remaining places for the newest missing dates. The report
counts the others under `deskCloses.capacitySkipped`. Their exact points
remain in History.

The importer recognizes the server's `account-history-state.json` and the
alternate envelope name `account-history.json`. It refuses an ambiguous pair.
A new offline directory uses `account-history.json`, which the server also
reads. The HTTP response shape below is distinct from the on-disk envelope.

The importer sorts the merged points, keeps the original receipt for older
insertions, and advances the desk sequence only for a change. It retains
continuity claims only for still-adjacent pairs from the matching sequence.
If the input exceeds the point or byte budget, compaction protects all
pre-existing points and reports how many imported rows it thinned. Invalid or
oversized outputs stop the entire plan before writing. Each changed file gets
an atomic, fsynced mode-0600 replacement. A group of files does not share
a transaction. After an interruption inspect the files and rerun the same
input with the writer stopped. An unchanged replay writes nothing.

## Read-only account endpoint

`GET /joe/account-history.json` returns HTTP 200 with both series, including
when empty. Only GET is accepted (other methods return 405, `Allow: GET`).
It uses the same proxy-authenticated reader requirement as History (anonymous
requests get 401), `Cache-Control: no-store`, CSP and server/History feed headers.
There is no new ingress, credential, pusher contract or browser poll.

Value-free response shape:

```json
{
  "schema": "inspr.joe.account-history.v1",
  "generatedAt": "<account series generation UTC instant or null>",
  "receivedAt": "<account series receipt UTC instant or null>",
  "reason": null,
  "points": [
    { "t": "<snapshot generation UTC instant>", "account": "<account observation above>" }
  ],
  "dailyCloses": {
    "schema": "inspr.joe.account-closes.v1",
    "timeZone": "Europe/Vienna",
    "days": ["<daily entry above>"],
    "reason": null
  }
}
```

`points` is chronological in the independent account series; it need not
match desk History timestamps. `days` has chronological unique date keys. The
top-level reason and optional `discontinuity` describe account series storage;
`dailyCloses.reason` and its optional `discontinuity` describe daily storage.
Empty series are arrays, and timestamps are null before account History
exists. No client may treat missing observations as zero. The route remains
useful when any independent store is unavailable. Existing History feed headers
remain desk diagnostics; consumers use body reasons for account-store status.

Desk's whole-account block (JOED-156, `public/joe/account.js` and
`account-model.js`) is the consumer. It reads this route when Desk is shown,
then every 60 s (15 s after a failed read, which keeps the last good series
and says so). A module worker (`account-worker.js`, started under the
release's own path like the History worker) fetches, parses and checks it
and transfers compact columns to the page; it answers "unchanged" only when
the response is byte for byte the one it last sent the page (its key is the
response's length and 64-bit FNV-1a hash). A worker that fails or does not
answer within 20 s is terminated and that read runs on the page at once; the
next read tries one new worker, and after its failure, or without module
workers, the page reads it itself for the rest of the session. 1D and 5D
draw `points`, the longer ranges `dailyCloses`
(`equityAt` and `equity`; a cash-only day draws nothing). Only exact values
are drawn: an unavailable value, more than 20 minutes between snapshots or a
missing Vienna day breaks the line with a hatched band, and nothing is drawn
before the first or after the last value. The value the board shows now joins
the line only when it is current and exact. A range longer than the record
says since when it records; the change says what it covers. The store's own
reason and `discontinuity` appear as one line under the chart.

## Display-only continuity

History draws a second, gray dashed dataset for each desk. These lines are
explicitly estimated: linear interpolation across null values and across
unproven intervals more than 20 minutes apart, plus a last-value carry to the current chart time.
The 20 minutes are `GAP_MS` in `time.mjs`, one value shared by the server and
the page: the longest time between two rows that still counts as continuous
reporting, above the producer's slowest normal cadence (one snapshot every
900 s overnight). A leading segment uses an assumed €5,000 baseline; its
starting time is a display assumption based on the retained history, not an
authoritative founding timestamp. With no observations, a gray €5,000 guide is
shown while the board still reports missing data. Where no chosen desk has a
number for more than five minutes, the chart also hatches that stretch (one
legend entry, "No data"); a stretch without rows lasts more than 20 minutes,
so it is always hatched, and a desk missing alone is shown by its dashed line.

The desk recorder keeps raw intraday samples until it reaches 80% of the
v2 byte budget or exceeds 10,000 points. When a compacted baseline itself
reaches this threshold, the recorder waits for an hour of new samples before
the next pass unless a storage limit requires earlier compaction.
`compactedThrough` marks the end of the range subject to thinning.
`compactHistory` uses 4-hour UTC buckets on the newest UTC day, 12-hour
buckets on the preceding six UTC days, and one Vienna calendar day per
bucket before that. Buckets split at Vienna midnight, including on DST
changes. The reference comes from server time or the newest observation
for standalone compaction.
It keeps the last observation of each bucket, every money series' extrema,
value-presence and bookkeeping-transition edges, each Vienna day's final
valued row, and both endpoints of every gap-free run. A raw interval longer
than `GAP_MS` ends a run. Compaction never merges across it. Repeating a pass
with the same reference and provenance returns byte-identical rows and claims.

Continuity provenance lives beside `history-state.json` in a separate bounded
1 MiB file, `history-continuity.json`, served read-only at the protected
`GET /joe/history-continuity.json` route with the same no-store, CSP and server
clock headers as History. Its format is:

```json
{
  "schema": "joedesk.history-continuity.v1",
  "historySeq": 42,
  "intervals": [["2026-10-07T00:00:00.000Z", "2026-10-07T04:00:00.000Z"]]
}
```

Each pair names adjacent kept observations with known continuous reporting
between them before thinning. Claims can be composed only across raw intervals
at most `GAP_MS` long or previously proven pairs. They never bridge a raw gap.
Claims remain valid while the exact observations are adjacent. The v1
sidecar can hold the latest 10,000 claims. Older unproven intervals are
treated conservatively as gaps. Both files use atomic rename
and fsync in the history-write step: sidecar first, History second. The
sequence binds the pair; a crash between renames, or racing HTTP reads, gives
no claims for a different History sequence. This is conservative crash
recovery, not a two-file filesystem transaction.

The worker and page fallback fetch both reads together. An interval is observed
only if it is at most `GAP_MS` long or its exact pair is listed by a valid,
matching-sequence sidecar. Comparisons use that same classifier. Missing,
corrupt, oversized, future-version or mismatched sidecars provide no claims;
compacted intervals without a claim remain no data, and their tooltip says
"Thinned or not reported: coverage unknown". On startup, a damaged or
unsupported file is preserved as `history-continuity.json.damaged-<UUID>`
before recovery writes; opening it never rewrites the desk History store.
Explicit null values survive thinning and stay estimates.

The renderer builds continuity over the whole kept history before clipping to
the shown window, so a window inside an outage still contains a line. Solid
observations keep the desk color; gray segments and their tooltips identify the
assumption. The window is a preset (Fit all, Day, Week, Month; a preset longer
than the kept history shows all of it) or a manual view chosen on the chart or
its overview strip; it never leaves the kept history, never shows less than
five minutes (a narrower manual view is widened around its middle each time the
window is resolved, also once newer history allows it), and ends at the current
chart time while it follows the newest. A move by pan, zoom, drag or keys keeps
following only if the window still ends exactly at the newest time.
The comparison always uses the window the chart settles on, over the last
stretch of continuous data in it: every chosen desk has a number on its
current basis and every interval is observed by the same rule. A stretch that
starts after the window's first row is named ("Last 3 h 22 min with
continuous data, from …", or "on the current bookkeeping" after a basis
change); nothing is claimed across a stretch without rows. This policy applies
to each newly encountered gap. Estimates are never written to `history.json`,
counted as broker observations, or used by P&L, comparison or sparkline
calculations. Historical accounting boundaries remain intact; the display layer
does not recover missing records.

History draws in Change by default: each desk's line is shifted by its own
drawn value at the window's left edge, so every line starts at 0. The shift
moves numbers only. The interval classifier, the no-data bands, the dashed
estimates and "coverage unknown" are the ones above, the honest-scale floor
stays ±0,5 % of the money, and the comparison's change is the exact
difference of the two observed decimals it names. Money draws the money as
observed. Neither ever writes to `history.json`.

When selected J has a validated captured backfill curve in the current
snapshot, the History tile also shows it in a distinct native-currency panel.
The desk and range controls apply to that panel, but its USD or EUR realized
result is never overlaid on the complete EUR desk-equity axis and never written
to this history payload. A 1D selection is a trailing 24-hour window ending at
the latest retained history observation (or the snapshot observation when no
history exists); captured points outside it remain accurately unavailable.

The pusher submits observed snapshots to the authenticated inbox. Repeated or
older snapshot timestamps do not append History points; publisher heartbeats
must not invent financial observations. Account fields remain outside the
immutable desk wire contract and are exposed only by the sibling route above.
