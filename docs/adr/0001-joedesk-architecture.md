# ADR 0001: JoeDesk contracts and resilient read model

Status: P1 foundation, P2 server, P3 UI and P4 Results merged into rebuild/v2;
P5 Settings candidate for JOED-25 (last section). Earlier text: P2 server integration
candidate for JOED-22 (mapping below), under JOED-19. Coordinator
review remains outstanding. No runtime cutover, producer edit, push or deployment
is part of P1. P1 left the existing server and browser on legacy contracts;
the P2 candidate below connects the server, while browser integration stays P3.

Evidence: JOED-19 approved HTML/spec r3.1, decisions, research, art direction,
inventory, build handover §§1–9 and Amy's failure history a–j. The HTML is a
design reference; its generated demo trades, hard-coded session hours and sample
account hint are not production data or calculation code.

## 1. Contracts and ownership

Choose plain ES modules and native CSS/SVG components. The approved component
list already calls for small vanilla components. Three desks, four screens and
a small read model do not justify a framework, hydration or a dependency graph.
Use dependency-free modules with pure selectors and explicit errors, then
separate transport, persistence and rendering. No GridStack, layout manager,
layout storage, service worker, broker client or trade command enters the rebuild.
Old layout keys are left untouched and unread. Theme, observed events and the
reviewed Fleet Config draft retain their narrowly scoped browser storage.

`contracts/manifest.json` identifies `joedesk.contracts.v2`; five JSON Schemas,
`reason.schema.json`, `common.schema.json` and `index.mjs` form one offline set.
`validateContract(kind, payload, {stage})` is the same entry point for server,
browser and pusher CI. Browser imports require native JSON import attributes;
the server uses Node 22+. No runtime schema fetch, code generation or dependency
installation is needed. JSON Schema callers outside JS can use the same schema
files, then must run the shared semantic checks for ownership, evidence, sums
and KEEP; structural schema validation alone is insufficient.

The tiny validator implements only the vocabulary exercised by these schemas
(listed and checked in `test/contracts.mjs`), not general JSON Schema. Formats
are asserted, objects are closed, array lengths and wire sizes are bounded,
timestamps are real calendar-valid UTC instants, and decimals are strings with
at most eight fractional digits. No coercion, defaults or extra-field stripping.
Errors contain schema paths and rules, never rejected values or arbitrary keys.

| Contract | Candidate wire identifier | Effective owner |
| --- | --- | --- |
| data | `inspr.joe.household.v2` | pusher; exceptions below |
| history | `inspr.joe.household.history.v2` | server |
| results | `inspr.joe.household.results.v2` | paper executor 8470; `receivedAt` is server |
| fleet-config | `inspr.joe.fleet-config.v1` | server, accepting reviewed human policy |
| healthz | `inspr.joe.healthz.v2` | server |

Every property has an `x-owner`, or inherits exactly one from its enclosing
property when expanding a shared definition. The ownership traversal test
expands every reference and union. No field has multiple authorities:

- The pusher owns data sequence/generation, live API positions and valuation,
  desk/family accounting, DAY/OPEN evidence, heartbeat, learning and masked broker
  facts. J combines J2–J5; Joe and Joel remain separate. Data's
  `safety.halt` is the pusher's safety observation.
- Executor 8470 owns results days, FIFO round trips, commissions and close FX,
  and every field under `data.safety.executor` (including its own halt, brakes
  and `gatewayReachable`). The pusher may relay those facts without recomputing
  them. Broker API positions are not a substitute for executor order/fill truth.
- The server owns every `receivedAt`, generated-history fields, health projection
  and Fleet Config revision/update metadata. A transport relay does not transfer
  semantic ownership. Board-derived ratios are selectors, not competing fields.

The handover's sequence, decimal and reason requirements are incompatible with
the freeze's earlier additive-v1 proposal. Explicitly revise data/history to v2
and the not-yet-shipped results proposal to v2; never silently widen v1 or
autoconvert unproved money. Amy and JOED-20 must agree before activation.
Fleet Config keeps all v1 keys, editability, revision/conflict behavior and the
Diff → Confirm → Send flow. The P1 schema corrects the legacy timestamp-pattern
escaping and additionally requires SXR8 and TSLA to remain in KEEP. Those
validation fixes are candidate safeguards; the active legacy validator is not
changed in P1. The numeric v1 policy cap remains a bounded config value; it is
not valuation data and must be parsed into decimal units before calculations.

Schema IDs are protocol revisions, not release coordinates. Release identity
will use INSPR-CalVer3 (§8). Validation accepts exactly `manifest.contracts[kind]`
and the matching schema const; it does not read `manifest.compatibility`. That
list documents the current singleton IDs, not an implemented multi-version
allowlist. Compatibility is never inferred from version ordering. Old/unknown
schemas and invalid payloads return a transport-neutral `status: 422`;
`validateAndRetain` retains the identical
last-good value for all five contracts, and `acceptSnapshot` adds snapshot sequence
and receipt handling. P2 must map rejection to HTTP 422 before any atomic write,
and persist a separate safe rejection reason. Transport oversize remains HTTP
413 at the pre-parse body limit; an overbound parsed contract returns 422.
P1 tests exercise this boundary, not a claim that the legacy HTTP server now
accepts v2. Malformed JSON remains HTTP 400 in P2.

Results has one storage exception for the midnight-straddle predicate documented
in `docs/joe-data-contract.md`: its 422 response is unchanged, while the first
qualifying rejection preserves the feed reason and rejection file and logs
`rollover_resend_pending`. Only instants and failing dates enter that event.
Acceptance re-arms the in-memory flag, as does restart; a second rejection is
stored normally, and a missing resend surfaces through normal 60-second staleness.
Data/history ingress and the revision-6 contract package remain unchanged.

## 2. Freshness truth

Data, history and results carry an independently monotonic positive safe-integer
`seq` and UTC `generatedAt`. Producers persist sequences across restarts; P2
persists accepted sequence and generation-progress metadata across board
restarts. Exact/replayed or decreasing sequence returns 422
`sequence_replayed`; regressing generation/receive clocks return 422
`clock_regressed`. Recovery requires a higher valid sequence, not clearing the
last-good file. No wall-clock-derived sequence or guessed producer identity.

Ingress forbids `receivedAt`; the server stamps it after validation. Served
snapshots require it. Receipt age is server now minus server receipt, never
producer clock minus browser clock. P2 serves its clock so the browser can anchor an
elapsed monotonic timer; a client clock error cannot make old data fresh.
Future producer clocks do not make receipt age negative or extend freshness.
The ingress clock tolerance is exactly 5 seconds: `generatedAt` at receipt
+5000 ms is accepted; anything later is rejected as `clock_ahead` before a
snapshot/history write. A producer more than 5 seconds fast will have every
push rejected. Restore its clock synchronization (NTP), then send a higher
valid sequence; do not clear the board stores or reset sequence to recover.
Server clock regressions require an operator diagnostic, not a freshness reset.
Selectors take only validated served snapshots; missing/invalid data `receivedAt`
or invalid supplied `generatedAdvancedAt` fails closed with `contract_invalid`
for money/account/position and Gateway panels, while absent progress metadata
still falls back to the valid receipt anchor.

At receipt age below 60 seconds a reported value is fresh; exactly 60 seconds
is stale. The 30-second producer cadence gives this two-cadence threshold.
`generatedAdvancedAt` records the receive time of the last advancing generation.
New sequences with unchanged `generatedAt` do not advance it. After 60 seconds
without generation progress, data is stale with `producer_frozen`, displaying
the progress age. Otherwise stale displays receipt age and `snapshot_stale`.
Gateway check expiry applies only while receipt age is below 60 seconds and
generation is not frozen. At and after the stale boundary, otherwise valid
money/account/position values stay visible as stale, including on a cold load
without prior selector state; expiry never replaces this with a broken or empty
cell. Explicit upstream/field reasons and rejected feeds still take precedence.
This metadata stays outside producer JSON. All error codes come from the one
closed enum, including transport and storage failures.

That timed rule governs observation feeds, not Fleet Config. Fleet Config is
reviewed desired policy whose revision remains authoritative until another valid
revision replaces it. Its receipt age is still reported as revision provenance,
but it has no producer cadence and no age-only staleness threshold.

The Gateway signal is exclusively `apiSessionReady` plus `checkedAt` and a
reason when false. A port, container status or executor `gatewayReachable`
cannot set it true. **Choose explicit nulls while the session is dead or
unconfirmed**, rather than treating a new envelope as a new valuation. A missing
`safety.gateway`, or a ready check aged 60 seconds or more, is
`gateway_unconfirmed` (the freeze's “Gateway unsure” for absent/late checks).
The bound is two 30-second cadences; exactly 60 seconds is no longer fresh.
Checks later than their producer's `generatedAt` cannot confirm current money.
The shared validator compares `checkedAt` with `generatedAt`. Selectors use
`(generatedAt - checkedAt) + (now - generatedAdvancedAt)`: the first difference
uses only the producer clock, the second only the anchored server clock.
Without progress metadata, the accepted receipt is the fallback anchor.
A producer clock 5 seconds ahead or 61 seconds behind cannot cause flicker or
premature expiry. A frozen generation keeps ageing from its original progress
anchor. The Gateway panel displays this check age, rather than receipt age;
an invalid/future check has unknown age. An otherwise fresh feed whose check
expires between receipts invalidates its money/account/position cells with
`gateway_unconfirmed`; a stale/frozen feed keeps its freshness state as above.
That stale exemption covers only expiry between receipts; a gateway already
unconfirmed at generation stays broken with `gateway_unconfirmed` at every feed age.
When `apiSessionReady` is false, or confirmation is missing/expired, every
supplied desk/total money field (including total P&L, which depends
on marks) and broker equity must be null with a closed per-field/account reason.
Position marks, market values and DAY/OPEN must be null; the position set must
carry a reason even when its rows are empty. DAY/OPEN sources become unavailable.
Omit `desks[].moneyEvidence` while the session is dead or unconfirmed;
`observed` evidence alongside null money is rejected with `sessionUnavailable`.
Static position identity/quantity and the original observedAt may remain for
diagnosis; they cannot make the position panel fresh. A violation returns 422
`contract_invalid` with `sessionUnavailable`/`reasonRequired`, keeping last-good.

The conforming outage is accepted, but its money, paper-account and position
panels are broken with the explicit upstream reason. Previously observed money
is separately retained with its original board receipt, never relabelled as a
current observation. The ten-minute `a-gateway-up-but-dead` fixture freezes all
source observations while sequence/generation advance; the counterpart
`a-dead-session-current-money` rejects a contradictory non-null valuation.
`a-missing-gateway` and `a-frozen-ready-gateway` cover the two unconfirmed cases
with nulls and `gateway_unconfirmed`; each has its own 20-push regression over
ten minutes with frozen observations and advancing seq/generatedAt. Each test
also rejects contradictory current money, checks original retained ages and
proves recovery on a genuinely newer ready check. Static rows with null marks
can remain diagnostic; selectors withhold a still-valued row set when its check
expires, retaining prior rows only with their original receipt metadata.
`test/contracts.mjs` repeats 20 dead-session pushes as well. Independently
complete history/results remain available with their own receipt ages.

P2 must also track advancement of the Gateway's check timestamp; a repeatedly
relayed old ready check must become unconfirmed even if other data advances.
That persisted tracker must un-freshen **all desk/family money, paper-account
equity and both position panels**, as well as the Gateway panel, using nulls
plus `gateway_unconfirmed` and original last-good receipt metadata while the
feed is otherwise fresh. Stale/frozen feeds keep their stale state unless an
explicit upstream/field or transport error applies. Persistent check-progress
integration remains P2, including restart and clock-skew integration tests;
P1 bounds reported check age and tests both producer-skew directions in memory.
Broker observation times never reset a cell's receipt age. Missing retained
`valueReceivedAt` means unknown age, never
the newest envelope's age; P2 persistence must always carry that metadata.

## 3. Panel isolation and approved UI mapping

`panel-state.mjs` defines fresh, stale with age, not reported, and broken with a
closed reason. `fixtures/panel-state-table.json` names every tested panel/cell;
each incident records the expected state, age, reason and retained flag for all
25 entries. Fixtures for rejected/unreachable feeds fail ten minutes after the
last accepted receipt, so resetting age on failure cannot pass the table test.
State precedence is rejected feed/explicit reason → broken, missing/null without
reason → not reported, then stale/fresh. Computed gateway expiry adds a broken
reason only for an otherwise fresh feed; it cannot mask `snapshot_stale` or
`producer_frozen`. Gateway `ageSeconds` is the generation-relative check age
plus server elapsed time; the stale exemption covers only expiry between receipts,
so generation-time gateway failures still make the Gateway panel broken.
Other cells keep their receipt/progress/retention ages.
False HALT and a known-empty position list are reported values. Missing rows
are never known-empty. Independent
history, results and Fleet Config continue when data fails. An explicit null
with a field error may display a separately retained prior value, labeled as
last-good; it cannot enter current totals or observed history as fresh data.
Every displayed value from a rejected or unreachable feed has `retained: true`,
including false HALT and known-empty lists. A missing value with no prior value
has `retained: false`. The selector carries server-owned `valueReceivedAt`
outside the wire payload and preserves it through successive null/error states;
the retained value's age is now minus that original receipt. P2 persists this
metadata with the last-good values. Successful refreshes never stamp an old
retained field with the new snapshot's receipt.

P3 connects per-cell selectors to the frozen Desk hero, desk cards, runtime rows
and History. A single null does not blank the hero, a desk or the page. P2/P3
preserve the approved health labels and reason copy, including the stricter
stopped-feed/RTH severity presentation; the four data states do not replace that
presentation. The new enum is a wire error vocabulary, separate from legacy
`board_ok` and other presentation labels. Unknown codes are contract failures.

The five Today figures map to totals DAY/OPEN/total/equity and broker equity.
DAY/OPEN require their available method, currency, scope and observation;
SOD additionally needs `periodStart`. Totals require complete corresponding
desk values and exact sums. Positions explicitly come from the live IB API;
side-file truth is rejected. Native currency stays native. Optional company
names, opened times, learning, accounting and captured J metadata have schema
homes. The masked account hint is optional and restricted to paper `DU…dddd`,
narrowing the freeze's generic account-prefix pattern; no hint ships in fixtures.

### Legacy producer fields → candidate v2 mapping

This is an explicit producer migration, agreed with Amy before activation, not
an automatic legacy-to-v2 converter. Owners below are all **pusher**; the board
alone owns retention and its receipt metadata. Unavailable copy is selected from
the closed reason, never by parsing arbitrary diagnostic detail.

| Legacy field / meaning | v2 field and rule | Approved UI use |
| --- | --- | --- |
| `desks[].moneyEvidence.status = observed` | Preserve optional `moneyEvidence.status` as const `observed` | Distinguish actual producer observation from board retention |
| `desks[].moneyEvidence.observedAt` | Preserve `moneyEvidence.observedAt` with observed evidence; producer diagnostic time, not a substitute for server receipt | Observation detail; retained age uses the original server receipt |
| `moneyEvidence.status = carried` | Do not send `carried` as current evidence: publish null equity/total P&L with closed per-field reason `retained_values`; DAY/OPEN follow their own evidence. A known dead/unconfirmed session takes its upstream/`gateway_unconfirmed` reason for all money instead. Omit `moneyEvidence` until observed again. Board retains prior cells with `retained: true` and original `valueReceivedAt` | `Valuation input {age} ago` and retained-values yellow presentation, using retained receipt age; unknown if receipt metadata is absent; never current totals/history |
| `pnlSources.day.method = sod-virtual-equity`, genuine SOD | Preserve method plus required `periodStart` | `SOD · virtual desks · since …` |
| `pnlSources.day.detail` starts `session_open_proxy` | Explicit method `session-open-estimate`, required `periodStart` naming the actual estimate start; preserve bounded `detail` | `Session estimate`, distinguishable from genuine SOD without parsing text |
| Other available DAY method | Preserve `ib-daily-pnl`, `observedAt`, EUR and virtual-desk scope | `IB DailyPnL · virtual desks` |
| Available OPEN method | Preserve `ib-unrealized-pnl` or `owned-lots-current-mark-fx`, observation/currency/scope | Approved unrealised source caption |
| `pnlSources.day.detail`, `pnlSources.open.detail` | Preserve optional diagnostic strings, at most 240 characters; never a reason or freshness authority | Source tooltip detail; no status inferred from wording |
| Unavailable DAY/OPEN status and producer wording | Preserve `status: unavailable`; map cause to `pnlSources.{day,open}.reason` and affected `money.reasons`/`totals.reasons`; values null. The source reason is a selector fallback | `gateway_down`/`upstream_lost` → `Unavailable · Gateway down`; `gateway_degraded` → degraded copy; `baseline_pending` → `DAY is waiting on data`; other closed codes use the approved reason copy |
| `brokerAccount.status = unavailable` with old equity | Publish null equity plus `brokerAccount.reason`; board owns any displayed last-good NAV and its receipt age. `observedAt` stays the producer observation | `· unavailable · last observed {age} ago`; account cannot be fresh during a dead session |

The candidate's DAY method enum is closed; an arbitrary estimate name fails.
A legacy `session_open_proxy` detail without the explicit estimate method also
fails with `estimateMethodRequired`; it cannot silently masquerade as real SOD.
`b-session-open-estimate` and finding 3's regression test prove observation and
detail preservation, the distinct method, required start, unavailable reason
mapping, and rejection of `carried` or arbitrary reason text. P2/P3 retain the
approved health severity/grace; these P1 data states do not implement its colours.

P4 Results uses executor closed trips, Vienna daily equity closes and current
snapshot equity for today; Day drawdown uses intraday history. Closed trade
net, fees, counts, extremes and calendar cells are realised only. No-trade
periods show dashes and the approved empty copy. The benchmark is explicitly
null until Markus chooses one. JOED-20 absence shows the approved not-wired
state, never synthetic zero results. P4 must implement the freeze's scratch
threshold (absolute net below €0.005), small-sample, no-loser, drawdown and
empty-period tests. Generated design trades never ship.

P5 preserves all Settings keys and audited stale-revision conflicts. Phones
remain read-only. LIVE remains locked under OPS-266; even the typed-phrase
dialog cannot send a request or change mode. PAPER is fixed in both contracts.
KEEP SXR8/TSLA are excluded from desk totals/results and always inert in the
UI; their native values are included only in the broker account total. This
package contains no trading transport or action API.

`panelStates` takes the accepted Fleet Config KEEP list (from the config feed,
or its fourth argument). Any matching symbol goes only to Kept, regardless of
the producer's scope/desk. SXR8/TSLA remain an unconditional safety floor when
config is missing or retained. A scope/KEEP disagreement flags both row panels
with `source_not_authoritative`; it also withholds the affected desk's current
money and family totals, rather than attempting an unproved subtraction. An
unattributed disagreement withholds all desk money. Prior cells may be shown
only as retained. Independent desks and the inclusive broker NAV stay separate.
The payload's scope is never rewritten. `h-keep-policy-mismatch` proves a new
config-protected DEMO row cannot remain a desk position or trusted desk total.
P2/P4 and producer CI must use the same accepted policy to exclude all configured
KEEP symbols from accounting/results; the two hard-coded symbols are a safety
floor, not the full policy.

## 4. Time

P2 implements one `time.mjs` for NY day, Vienna day/ISO week, RTH boundaries
and calendar iteration. Use explicit IANA zones, cache formatters, and use a
pinned market calendar for holidays/early closes. Ordinary RTH is
[09:30, 16:00) America/New_York. A Vienna Results date is determined by
`closedAt`, distinct from the NY accounting day. Do not hard-code a six-hour
offset or display 06:00/15:30/22:00 when the actual offset differs.

P1 supplies 24 literal acceptance vectors in `fixtures/time-vectors.json`.
`test/time-vectors.mjs` checks them against an explicit-zone Intl oracle:
both midnights, open/close inclusivity, both instants at each DST transition,
the autumn 25 Oct–1 Nov 2026 five-hour interval, and the spring 8–29 Mar twin.
The spring mismatch lasts three weeks. The production module is deliberately
deferred; P2 must run these same vectors against it, then add holiday and
early-close vectors. The test oracle is not product code.

## 5. Money

Each measured value is `{amount: decimal-string, currency}`. No implicit EUR,
binary floating-point accumulation, fabricated zero or cross-currency sum.
`decimalUnits` converts up to eight fractional digits into BigInt units for
exact addition/subtraction and comparisons. P4 adds exact multiplication,
division and explicit final display rounding, including half-cent scratches;
never round every intermediate trade/statistic.

Converted results record FX base, quote, decimal rate, source and observedAt
at close. Entry/exit prices remain in native currency; gross/fees/net are
explicit EUR and net equals gross minus fees exactly. Captured J results stay
on their own native scale and never populate complete EUR history or totals.
An unavailable conversion remains unavailable. The pusher owns valuation FX;
executor 8470 owns close FX. P1 proves decimal sums, fee subtraction and unit
consistency; P4 must prove FX arithmetic and the complete §4.2 Results math.

## 6. History and bounded storage

The existing server already prunes at 10,000 points/14 days; Amy's unbounded
append concern remains relevant to bytes, write cost and the executor ledger.
Do not claim the current file has no point cap. P2 adds an 8 MiB hard bound and
a warning at 80%, compacts intraday observations in one bounded pass and
publishes an explicit `history_size_limit`/`history_write_failed` alarm instead
of silently swallowing failures. Reserve daily observed closes for Results;
its all-time retention belongs to the executor's separately bounded store,
not an endlessly growing board JSON array (100,000 trades/40,000 days and
8 MiB per response are the P1 limits; JOED-20 must define paging before them).

Only complete observed values enter measured series; null gaps are retained.
For each of the four money fields at **every point**, a non-null family total
requires non-null values for J, Joe and Joel and must equal their exact decimal
sum. A missing desk/field is incomplete just like null: reject with
`incompleteDeskSum`; unequal complete sums reject with `deskSum`. In
`f-history-gap`, J equity and family equity are both null with a reason, while
other observed fields/desks remain valid. `f-history-partial-projection` supplies
a real missing J value alongside a family total: 422 `contract_invalid`,
retaining the earlier history. The regression covers every money field, missing
desk, missing field, null and unequal sums, not merely a top-level error label.
Deduplicate by accepted generation/sequence, not receipt heartbeats. Preserve
the composite accounting/historyBasis identity independently for each desk.
No partial family result, carried value or basis cutover becomes profit.

P3 builds display continuity before clipping a range: grey dotted hold or
interpolate from an explicitly assumed €5,000 per desk, across missing spans
and beyond the last observation. Solid means observed. Estimates never enter
P&L, comparisons, sparklines, history storage or Results. Time-axis min/max
are explicit; no categorical financial timeline. Tests required in P2/P3:
empty, leading/internal/trailing gaps and a range wholly inside an outage;
basis breaks; retained money exclusion; bounded compaction preserving endpoints
and basis transitions; near-limit writes and alarm visibility. P1 provides
gap/rejection fixtures and contract bounds, not a history renderer/compactor.

## 7. Health and authentication

P2 adds unauthenticated read-only `/joe/healthz` with canonical version/scheme,
contract-set version, receipt-derived snapshot age and exactly four feed
entries with closed states/reasons. Schema is an exact nested allowlist: no
money, account/desk/trade IDs, actor, file path, free diagnostic detail, token
or full snapshot. The health validator's rejection tests cover nested additions.
Existing `/healthz` and `/readyz` remain legacy probes until that change is
separately integrated.

Contract-set revision 12 makes the static-policy exception explicit without
renaming healthz v2: only `feeds["fleet-config"].state` adds `current`. Data,
History and Results retain `fresh`, `stale`, `not reported` and `broken` exactly.
For compatibility, the revision-12 validator still accepts a prior v2 health
document whose valid Fleet Config state was `fresh`; the server and release smoke
emit/require `current`. A current config has a null reason and its real revision
age. Rejected, unreadable or clock-regressed config keeps the established broken
state/reason. Settings says “Current · stays current until replaced”, so neither
the JSON reader nor the board reader sees an old static revision described as
fresh. This is a health presentation change only; Fleet Config v1 bytes,
revision rules and consumer reload-on-`rev` behavior are unchanged.

P6 must declaratively exempt only the health path from SSO and test it without
a cookie. Protected reads stay protected; a 302 is `auth_required`, not JSON
or successful live verification. Browser failures retain last-good and show
why; refresh never invents a new producer receipt. Cookie/session policy stays
with OPS; the board cannot repair an expired SSO session.

JOED-173 fix 15: a native auth refusal freezes the current document until a
fresh page load; feed responses never resume it in place. Manual Reload calls
`location.reload()`. A single protected `/joe/state.json` probe uses the normal
transport and body validator after 30 seconds, backing off to 60 then 120 seconds.
Only validated same-origin 2xx may request a reload; every other outcome leaves
the display frozen. A host/tab-scoped sessionStorage timestamp list caps automatic
reloads at three per rolling ten minutes; unavailable storage permits one per
page lifetime. At the limit probing stops until a manual reload, which is always
available. This replaces per-endpoint recovery evidence and coordinated in-place
refresh/unmark; normal sequence/receipt rejection and last-good reasons remain.

Optional OPS proposal: provision a separate read-only machine identity for
agent data reads through a narrowly scoped route. OPS owns issuance, storage,
rotation, redaction, proxy header stripping and negative authorization tests.
It must never reuse the inbox credential or grant push/config/trading access.
No credential is requested, created, read or embedded by this package. Public
health is sufficient for deployment smoke even if this option is deferred.

## 8. Build, deployment and version adoption

JOED-19 explicitly chooses **INSPR-CalVer3**, machine `inspr-calver-3`, canonical
`YYMMDDhhmmss.0.0`. This supersedes JOED-13's v2 plan; P6 must rescope/close that
ticket with the recorded owner decision. Published/live release authority remains
legacy `calendar` until P6 completes the migration inventory/gates. P6a may set
`release.json` to its reserved CalVer3 candidate for local builds while keeping
adoption closed; this does not change the deployed version. P1 does
not relabel package.json, existing releases or tags. Reserve one UTC coordinate
for an immutable release set; preserve release_sequence continuity and record
the legacy anchor. Protocol schema IDs remain independent.

P6 vendors the complete approved shared presentation bundle from `inspr-at/inspr`
at an exact full source commit, config digest and independently reviewed
manifest digest. Verify closure, sizes, hashes, missing/extra/untracked files
offline on every build. Review the saved presentation pin; do not invent a pin
in this ADR or fetch mutable settings at runtime. One thin adapter draws the
six-segment Pretty default, supports SemVer/reduced motion/focus/touch, and
copies the exact canonical coordinate including `.0.0`; accessibility and
tooltip include UTC. Pretty draws neither `v` nor `.0.0`. Carry forward any
explicit template selection. A bundled but unused renderer is not adoption.

Pin runtime/base image by digest and Nix inputs by immutable revision; the
current floating `node:22` development runner/image is not reproducibility
evidence. New JS dependencies: none. Versioned asset URLs reference one release
closure, with no service worker. P2 must package `contracts/` in both Docker
and Nix artifacts and serve only the explicit offline schema/module allowlist.
P1 intentionally changes neither install artifact nor legacy route table.

Declare the board/pusher/executor contract-set digest and exact compatibility
IDs together in release evidence. Stage producer compatibility tests before
cutover; pin all halves declaratively or prove their declared compatibility.
Do not roll v2 data into a v1 board. Keep previous artifacts/pins and a tested
data compatibility backup. No compose override, live container edit or hot-patch.
The production host gate must include `cs0.barta.cm`; P1 checks the actual
current function, P3 ports this test to the replacement host module.

P6 supplies and rehearses one operator command, `just rollback-joedesk`, in the
owning deployment repo: select the recorded previous compatible board/producer
pins and data backup, use its normal human-controlled switch, then run health
smoke. This command is a required future deliverable, not an existing verified
command. All changes in nixcfg/producer repos belong to their owners and review
paths. A release is complete only after anonymous `/joe/healthz` reports the
expected canonical version/schema/feed ages, protected reads reject anonymous
access, and Tick/Markus verify the signed-in approved UI. No production host
connection or smoke was run in P1.

## 9. Performance and package boundaries

Bound inputs before parse (P2), validate in linear passes and cap nested arrays.
Persist once per accepted snapshot; reject replay without cloning or history
work. Never recompute coverage over the full ledger per field, repeatedly clone
the whole payload or rebuild Intl formatters inside inner loops. P1's acceptance
path clones only once after validation; its schema/semantic checks are bounded.
OPS owns regression benchmarks for the pusher's combineIntervals/coverageFor
and accounting routines. The board cannot fix producer CPU by polling faster.

P3 budgets on the reference 390/1024/1440 layouts: no poll-triggered task over
50 ms, a normal patch under 16 ms on the agreed reference device, at most one
animation-frame batch per feed update. Data polls at 15 s, history at 30 s,
freshness text at 1 s; charts update only on changed inputs. Downsample only
display data, preserving extrema/basis transitions. P2/P3 record measured
worst-case 256-position/10,000-point traces and fail an agreed CI budget.
The fixed 6-row calendar, reserved values/heights, opaque overlays, honest
scales and reduced-motion behavior remain the freeze's AC-1…AC-47 obligations.

Where the budget is measured (LEAD decision, JOED-23 fix round 3): the
budget above (a normal patch under 16 ms, no task reaching 50 ms) is
measured on a named reference device, mbp2606 or mbp2607, by
`scripts/budget-reference.mjs` (`npm run budget:reference`); each record
names the device. CI runners are slower and vary from run to run, so CI
enforces a regression guard of 2.5 × the reference budget on the same
workload (`scripts/browser/budget.mjs`): a normal patch at most 40 ms, a
History draw at most 125 ms, no task reaching 125 ms.
The Board and Results CI guards re-measure once per viewport (the Board:
per viewport and phase), only when every failed condition is a render-time
or long-task limit. Before that CI-only second attempt, poll load1 every 5 s
until it is at most half the affinity-aware available CPU count (falling back
to the logical CPU count), bounded by one 300 s wait budget shared by every
Board and Results runner process in the CI job, then measure anyway. The budget
is kept in an atomically updated file under `JOED_QA_ROOT`, or `RUNNER_TEMP`
when no QA root is set; the directory is created as needed. Without either,
the allowance is per process. After any wait ends without quiet, later second
attempts skip waiting and measure immediately. Each second attempt records
waited seconds, quiet yes/no, the threshold, starting load1, budget before/after,
and whether waiting was skipped with reason “budget exhausted” or “an earlier
wait never reached a quiet host”; a corrupt budget resets to 300 s and is recorded.
Budget I/O failures are recorded as `unavailable (<code>)` and skip waiting so
the second attempt still runs. A budget lock older than 10 seconds is treated
as abandoned, recorded, and skipped without deleting it. Refunds record their
own budget source; failures leave the remaining allowance marked unavailable
while preserving the reservation's budget state. An abandoned refund lock is
recorded as a refund reason, without marking the completed wait as skipped.
The second measurement is final; a reproduced breach with `quiet:true` or
any functional failure still fails. Both
attempts appear in the trace, table and failure detail. Results keeps its
40 ms base switch-render guard and rejects tasks reaching its 125 ms base
limit (both scale with the calibrated ratio); worker/main-thread
and render-count failures never trigger a re-measure. The reference budget
never re-measures and its limits stay unchanged.
JOED-186 records a fixed synthetic table/layout and JavaScript probe before
every Board and Results attempt, including re-measurements and the shared
reference-device run. JOED-187 adds one untimed warm-up before seven timed
repetitions in a fresh `about:blank` document; a fresh navigation then opens
the budget windows. Separate layout and JS medians plus total median/min/max
milliseconds stay in the trace. Non-finite or unavailable probe results are
caught and recorded as null with a short reason, so the attempt still runs.

JOED-187 scales only CI timing guards by
`k = max(1, probeNow.medianMs / quiet[width][kind].medianMs)`, using exactly the
same width (1440, 1024 or 390) and kind (`board-live` or `results`). Board cold
History and live measurements use that width's `board-live` baseline; cold
probes are retained as evidence but excluded when building the live calibration.
Patch and Results renders use `40 × k` ms, History uses `125 × k` ms, and
long tasks must stay below `125 × k` ms. Each re-measure uses its own fresh
probe and ratio. Non-timing checks, the reference-device budget, the existing
one-time timing-only re-measure, and JOED-180's quiet wait/shared 300 s
allowance remain unchanged.

The strict `scripts/browser/probe-calibration.json` record is calibrated
from two quiet agm2 runs (42538794854 and 42543351170, Chrome/151.0.7922.75,
load1 1.34–2.20) with cap 3.0; an `"uncalibrated"` record gives absolute guards
and exactly the previous decisions. The validator requires `1 < cap ≤ 3`. A calibrated ratio is floored
at 1; an unavailable probe uses `k = 1` and says so in the evidence. Calibration
applies only to its exact host and Chrome version. A different host (including
an ubuntu-latest fallback) or Chrome version uses `k = 1`, with the reason
`calibration is for <host>/<chrome>, this run is <host>/<chrome>: absolute guards`.
An invalid calibration fails loudly at startup. Within the cap, timing limits
scale with k. If `k > cap`, the measured ratio remains in the evidence and the
attempt records `hostTooSlowToJudge: true`, but all timing limits revert to the
absolute CI guard (`k = 1` for limits): a 35 ms patch passes and a 45 ms patch
breaches the timing guard at k = 3.5, cap 3. The existing timing-only re-measure
still uses its own probe and limits. JOED-197 adopts option “(4) inconclusive
on overload” in narrowed form: only the final re-measure, after a quiet wait
ended `quiet:false` (expired or skipped), is inconclusive when every failed
condition in that check is a timing guard. Functional failures, including
non-finite render timings, still fail and never trigger a re-measure.
Budget and machine-load tables show k to two decimals and applied
patch/history/task limits to 0.1 ms; check names round fractional limits to
0.1 ms. JSON evidence keeps exact values. Failure-line `measurements` keep each
attempt's k, `limitMs`, `hostTooSlowToJudge` (true or false), probe and load before
task attribution. The step summary is written once per budget process (P3,
and each P4 zone), including when the runner throws. Processes whose budget
did not run write nothing. It includes calibration provenance plus one line
per width/kind with any over-cap attempt, using its highest k, even if a
re-measure passed:
`Host too slow to judge: <phase> <zone> <width> <kind>, k = <k>× (cap <cap>×); absolute guards applied`.
Conclusive over-cap timing-only failure labels end with
`host too slow to judge (absolute guards applied)`. Functional failures keep
their normal labels; checks meeting their conditions keep their names.
Uncalibrated and within-cap attempts add no over-cap line. Each inconclusive
check adds `**Inconclusive:** <phase> <zone> <check>; <guard> worst <measured> ms (applied limit <limit> ms)`.
The check name includes the quiet-wait reason and retains k/cap when over-cap.
One `Top load owners by summed pcpu (lifetime-average CPU, names only): <names or unavailable>`
line follows per inconclusive attempt; CPU is summed by command, keeping
kernel-thread names whole. The runners never write
the summary file; their simulated tests inject a writer that captures the text.

To prepare calibration, retain Board and Results evidence from 1–5 quiet CI
runs on the same host and Chrome, then pass their evidence files to
`node scripts/probe-calibrate.mjs /path/to/p3/index.md /path/to/p4/index.md`.
A combined index or JSON evidence bundle can include several runs. The indices
include lossless JSON probe evidence with provenance; JSON input is an object
or array of `{ source, traces }` bundles. Calibration evidence and records require
GitHub Actions run IDs: strings of 1–20 ASCII digits with no leading zero
(`/^[1-9][0-9]{0,19}$/`); `local-…` and other run IDs are refused. Probe
capture records its own timestamp just before the workload; `source.capturedAt`
is the latest actual probe time, rather than the browser launch time. Every
recorded attempt must have known load1 < 5 and an available positive probe;
each run (ID and attempt) must include all three widths and both kinds across
its evidence files (a P3 index plus each P4 zone index is accepted). Duplicate
probe evidence, identified by run, attempt, viewport, cold/live bucket, kind and
probe capture instant in integer milliseconds, is refused even if timestamp
spelling or the phase name within its bucket changes. Any timestamp that is not
strict UTC `YYYY-MM-DDTHH:mm:ssZ` with optional three-digit milliseconds
(`YYYY-MM-DDTHH:mm:ss.sssZ`) is refused, including parseable timezone offsets;
invalid calendar dates are also refused. The five-run cap counts distinct runs,
not files.
The tool takes the median of recorded live/Results medians within each width
and kind across the quiet runs. It prints per-cell min/max
spread across those samples and per-width cold/live total-median ratios to stderr (or an explicit unavailable
label without cold probes), plus the candidate JSON record to stdout, without
writing any file. Multi-run candidates retain every run's provenance in
`sources`, with the latest probe's run in `source`. The coordinator shows LEAD
the candidate, spread and cold/live ratios before committing an approved record;
no calibration is silently learned from loaded runs. Historical phase-1 indices
without lossless probe evidence are refused rather than reconstructed from
rounded table cells.

Recorded reference:
mbp2607 (Apple M5 Max, 18 cores, HeadlessChrome 153.0.8010.12, Node
v26.11.1) on 2026-10-15: Desk patch worst 7.7 ms, History draw worst
11.3 ms (8 MiB cold) and 5.7 ms (live), no long task at 390, 1024 or 1440.

Packages after P1: P2 server acceptance/health/time/history; P3 shell/Desk/History;
P4 Results and JOED-20 wiring; P5 Settings/mode; P6 CalVer3/build/deploy/rollback.
Their runtime tests are not substituted by P1 fixture tests. The coordinator
runs the cross-family gate after this worker exits; Amy reviews producer scope,
Tick reviews UI implications, and deployment remains human-controlled.

## Failure classes: mechanism → proof

`test/failure-fixtures.mjs` runs every named fixture below against the full
panel-state table. These are synthetic reconstructions, not captured production
payloads. Amy-owned recordings can replace them after safe anonymization.

| Class | Preventive mechanism | P1 proof | Later integration proof required |
| --- | --- | --- | --- |
| a Gateway up but dead | API-session readiness and check-age bound; dead/missing/old check requires null current money/marks plus reasons; board retention never current | `a-gateway-up-but-dead`, `a-dead-session-current-money`, `a-missing-gateway`, `a-frozen-ready-gateway`; three 20-push regressions and the exact 60-second boundary | P2 persisted check progress invalidates all money/account/position cells as well as Gateway; OPS real session probe, never TCP-only |
| b Null accounting / DAY | Per-field reasons, evidence gates, complete exact sums, last-good display | `b-equity-null-gateway-ready`, `b-weekend-no-sod`, `b-incomplete-family`; null sibling/retention test | P3 hero and desk render with one null, no red flash on brief retention |
| c Image regression / CPU | Exact contract allowlist, persistent sequence/progress, bounded linear work, immutable compatible pins | `c-old-producer-image`, `c-frozen-producer`, `unknown-schema`, `stale-receive-age`; replay/size tests | OPS image-pin recreation and CPU benchmark; P2 restart persistence |
| d Routing/deploy | Declarative routing, canonical-host inclusion, version-bound live smoke/rollback | `d-routing-stub`; production-host function test | P6 proxy path smoke and rehearsed rollback with previous pin |
| e Layout manager | Plain fixed modules, no layout reads/writes or GridStack dependency | `e-layout-storage-unavailable`; contract import/selector test with storage and GridStack getters that throw | P3 no-storage browser render at three widths; remove old GridStack checks with code |
| f History | Per-point complete three-desk exact sums, null gaps; observed basis separation and display-only dotted continuity | Real partial-point rejection in `f-history-partial-projection`, corrected `f-history-gap`; finding 2's missing/null/sum tests for all fields | P2/P3 compaction, continuity, clipping and basis-break tests described in §6 |
| g Expired auth / unverifiable live | Retain last-good on SSO failure, explicit auth reason; public allowlisted health | `g-expired-sso`; nested health leakage rejection tests | P2 endpoint and P6 unauthenticated smoke/SSO-negative tests |
| h Stale secondary positions | Live-API source only; Fleet Config KEEP owns routing and mismatches withhold untrusted rollups | `h-secondary-position-source`, `h-keep-policy-mismatch`; finding 5's policy/scope routing test | OPS producer open-order/position truth reconciliation and config-aware exclusions |
| i Store cap | Byte/item bounds, size alarm, bounded rollup and explicit executor failure | `i-executor-ledger-cap`, `i-history-size-alarm`, `i-oversize-data`; byte/point limit tests | P2 near-cap compaction/write failure; OPS ledger compaction/recovery |
| j Time | One explicit-zone time module, NY accounting/Vienna results distinction | `j-ny-midnight-gap`; all 24 time vectors, both odd seasons | P2 module runs same vectors plus pinned holidays/early closes; P4 Vienna bucket tests |

## Separate proposed owner tickets (not filed or implemented here)

These are proposed scopes for OPS/Amy, not JOED-21 implementation authority.
The coordinator must deduplicate/file them in the owning personal OPS project;
no hsb0 files, pins, secrets, executor or infrastructure are edited by P1.

1. **OPS proposal: pusher sequence and receive protocol.** Persist monotonic
   seq across recreate, advance generatedAt only for actual new generation,
   never send receivedAt, accept safe server receipt/rejection responses and
   publish API-session check progress. When the session is not ready, absent or
   unconfirmed by a ready check younger than 60 seconds, publish
   null current money/marks plus closed per-field/account/position reasons;
   advancing seq/generatedAt must never turn relayed old observations current.
   Test frozen generation, retry, restart, clock regression and ten minutes of
   an accepting socket with a failed, absent or frozen-ready session check.
   Coordinate P2's durable check-progress tracker: unconfirmed checks must also
   un-freshen every desk/family money cell, paper-account equity and both position
   panels with nulls plus `gateway_unconfirmed`, not only Gateway, while the feed
   is otherwise fresh; preserve stale/frozen precedence and compute check age
   using producer-relative age plus server progress elapsed time. Persist original
   retained-field receipt metadata and provide compatible rollback.
2. **OPS proposal: shared contracts in producer CI.** Vendor this exact complete
   contract set/digest in the producer repo and JOED-20, test ingress fixtures
   with the shared JS semantics, agree v2/decimal/evidence/owner mappings with
   Amy, and declare board/pusher/executor compatibility in declarative pins.
   Include a recreate-from-pin test and a bounded CPU regression benchmark.
3. **OPS proposal: closed reason enum adoption.** Map real gateway, ownership,
   baseline and store failures to the shared enum per field; preserve unknown
   data as absent/null, never invent zeros, never emit arbitrary reason strings.
   Adopt the field-by-field legacy mapping in §3: carried valuation becomes null
   plus `retained_values` and board retention with original receipt age; session-open proxy
   becomes explicit `session-open-estimate` with its actual start; unavailable
   wording becomes a closed reason with approved copy, preserving bounded
   diagnostics. Preserve observed evidence and DAY/OPEN detail fields. Use the
   accepted full Fleet Config KEEP list for exclusions, not only scope or the
   two mandatory symbols. Test every Amy failure recording and API-session
   truth; add codes only by reviewed contract-set revision.
4. **Optional OPS proposal: read-only machine data identity.** Provision and
   rotate a narrowly scoped read capability independently of ingress/SSO;
   implement deny-write/deny-config and redaction tests. Public health does not
   depend on it. No secret values in tickets or fixtures.

JOED-20 already owns the results producer; its executor-ledger compaction and
bounded retention remain OPS-owned, not an excuse for a board-side trade path.
The worker marker and version-adoption outcome are recorded on JOED-21.

## Deferred review notes

These notes preserve the round-1/round-2 review follow-ups. Phase ownership is
an integration obligation, not a claim of runtime completion in P1.

| Review note | Disposition / owner |
| --- | --- |
| Compatibility text claimed a manifest allowlist that validation did not read | **Fixed here:** §1 states the exact `manifest.contracts[kind]`/schema-const behavior. `compatibility` is descriptive; P2/P6 must agree and test any broader compatibility before activation. |
| History sizing by points/items underestimates v2 bytes | **P2:** measure serialized UTF-8 bytes, including envelope/metadata, before persistence; compact before the 6.4 MiB warning (80% of 8 MiB) and enforce the 8 MiB hard cap. The valid v2 point measures about 791 B: 10,000 such points are about 7.5 MiB before envelope overhead. Count limits are secondary, not a byte budget. Results paging/retention stays P4 with JOED-20. |
| Three additional time cases | **P2/P4:** add Vienna-midnight bucket behavior independently of the NY accounting day; distinguish both occurrences of New York's repeated 01:xx hour by UTC instant; cover extended-hours events after 18:00 New York. Existing boundary vectors do not prove these consumer behaviors. P2 owns clock/calendar vectors; P4 owns Results bucketing. Amy's 2027 spring mismatch vectors (US 14 March, EU 28 March) also belong to P2. |
| Gateway signal absent from healthz | **P2:** add an allowlisted gateway confirmation/check-age/reason projection, separate from feed freshness; no money, identifiers or diagnostic text. **P6:** verify the anonymous endpoint and SSO exception. |
| healthz `not reported` with a closed reason | **P2:** preserve and explicitly test this accepted combination when no feed has been received; retain null age and a safe closed reason. Test missing-feed and failed-refresh distinctions through the endpoint. |
| `e-layout-storage-unavailable.clientContext` is never consumed | **P3:** exercise the actual renderer with unavailable storage and layout globals at all three reference widths. P1's separate throwing-global import/selector test is the executable proof; fixture metadata alone is descriptive. |
| `g-expired-sso` covers data only | **P2/P6:** exercise auth failure and last-good age independently for data, history, results and Fleet Config through protected reads; anonymous health remains usable. |
| `b-incomplete-family` nulls all three desks | **P2/P3:** add a single missing desk with two observed sibling desks, no family sum, and unchanged sibling ages. Preserve per-field isolation and the approved yellow/no-red-flash grace. |
| `b-equity-null-gateway-ready` has fresh total P&L alongside null equity | **P2/P3:** confirm producer evidence for independently observed total P&L; add the coupled unavailable-equity/total-P&L recording when both depend on missing marks. Never infer profit from carried equity. |
| Results proposal renamed v1 → v2 | **P4 / JOED-20:** coordinate `inspr.joe.household.results.v2`, decimal money, seq/receipt ownership and shared validation before producer activation; no silent v1 widening. Coordinator must include JOED-20 in cutover/pin compatibility evidence. |
| Browser smoke | **P3 / coordinator:** **BLOCKED** by the installed NIX-445 browser guard in the prior native attempt. Saved runner includes the new gateway module and exact schema-error assertions; it still needs a supported browser run after worker exit. **P3/P6:** full signed-in design/live smoke remains separate. No bypass or browser-pass claim. |
| Low 4: observed money evidence during a dead session | **Fixed here:** `sessionUnavailable` rejects `desks[].moneyEvidence` during dead, absent or expired-check sessions, even with all money null. |
| Low 5: carried → null lacked a named reason | **Fixed here:** §3 and OPS proposal 3 name the closed `retained_values` code; dead/unconfirmed-session reasons take precedence. P3 owns the approved yellow retained-value presentation. |
| Low 6: retained value without receipt metadata reset its age | **Fixed here:** age stays null/unknown; it never borrows a newer feed receipt. **P2:** persist `valueReceivedAt` for every retained cell and prove restart behavior. |
| Low 7: baseline error path always named DAY | **Fixed here:** `baselineRequired` reports `$.pnlSources.{day,open}.periodStart` for the actual failing period. |
| Check already 20s old at generation: fresh → broken → stale | **P3 copy sign-off:** money is fresh until +40s, broken with `gateway_unconfirmed` from +40s to just before +60s (empty money on a cold load), then stale with its value from +60s; elapsed times are from the advancing receipt. |
| Amy's executor-vs-broker disagreement (orders, fills, brakes) | **P5 / producer; Amy sign-off required:** real disagreement needs executor order/fill/brake evidence. Gateway reachability and API-session readiness are independent signals, so P2 restores P1 executor selection and the original dead-gateway fixture. The closed reason remains available for actual producer evidence; P2 does not infer it from reachability. |

## P1 verification boundary

`npm test` runs the new contracts/fixture/vector suite and the 18 existing HTTP
tests in a local disposable Docker container with no network and an empty
tmpfs store. `npm run check` retains the current runtime's full check set.
The optional `npm run test:contracts:browser` smoke serves only local module
fixtures and tests the same entry point in installed Chrome with storage
unavailable. This worker's native launch was refused by the installed NIX-445
browser guard; it is **BLOCKED**, not a passed browser test. The coordinator can
run the saved script in its supported browser environment after worker exit.
No guard was bypassed. This optional smoke is separate from the required P1
Node tests and from P3's full approved-design browser gate.

Fix2 evidence: five named `fix2 finding 1`–`5` regressions were first run with
only tests changed on `4d4a218`; all five failed for the reported defects. After
these fixes, all 68 contract/fixture/time tests pass on native Node 24 and
isolated Node 22. The 18 existing HTTP tests pass with networking disabled and
an empty tmpfs; `npm run check` and `git diff --check` pass. The local Colima
instance was started solely for those isolated tests and returned to its prior
stopped state. No push, deployment, production-host probe, review gate or other
model CLI was run. Coordinator review remains pending.

Fix3 evidence: `npm run test:contracts` passes **77 tests, 0 failures** on native
Node 24.20.0, including the five fix2 regressions, two 20-push unconfirmed-session
regressions, the 60-second boundary/recovery checks and low 4–7 regressions.
A separate read-only in-memory replay loaded the original contracts directly
from `7b3eec2` without a checkout: both missing and frozen-ready gateway signals
left money, account and positions fresh after 20 pushes. The same contradictory
pushes now return 422 and retain last-good as broken; conforming fixtures accept
null money/account/marks with `gateway_unconfirmed` and 609-second retained
money age. Compact sample history points measure 787/791 bytes.
All 422 contract tests and rejection fixtures name their exact rule and path;
sequence/clock rejections now provide those structured diagnostics too.
`npm run check` and `git diff --check` pass. The unchanged legacy HTTP server
suite and optional browser smoke were not rerun in this round; the prior fix2
HTTP evidence above is historical, and browser verification stays BLOCKED for
the coordinator. No push, deployment, production-host access, review gate,
delegation or other model CLI was run.

Fix4 evidence: all five new A/B regressions first failed against the unchanged
`e19b0ef` implementation. After the fixes, `npm run test:contracts` passes
**82 tests, 0 failures** on native Node 24.20.0, including all fix2/fix3 tests.
Receipt and generation-freeze cases cover 59.999, 60.000, 60.001 and 90 seconds
across all 20 gated cells. Cold loads at 60 and 609 seconds keep all 17 money
cells visible as stale. The no-push check-expiry test uses a 30-second-old
receipt, so an expired check still cannot show fresh money before feed staleness.
The three rewritten fixtures again expect `producer_frozen`/`snapshot_stale`;
other changed fixture expectations correct only Gateway check age (including
609 seconds in `a-frozen-ready-gateway` and 129 in `c-frozen-producer`).

A separate read-only, in-memory replay loaded the original modules directly
from `e19b0ef` without a checkout or proof files. At 60 seconds, old code gave
broken money, a cold-load null and `gateway_unconfirmed` for frozen generation;
new code gives stale money and `producer_frozen` respectively. For each skew
(+5 seconds / −61 seconds), 20 advancing pushes with five probes per receipt
produce 100/100 fresh, valued observations across all gated cells. Old code
gave 60/100 broken probes for +5 seconds and 100/100 for −61 seconds. A check
already 20 seconds old at generation displays 29 seconds after 9 elapsed,
instead of the old 9-second receipt age. The tests also prove its frozen
check age reaches 149 seconds while money's generation-progress age is 129.
`npm run check` and `git diff --check` pass. The unchanged legacy HTTP suite and
optional browser smoke were not rerun; browser smoke remains coordinator-owned
and BLOCKED as recorded above. No push, deploy, production-host access, review
gate, delegation or other model CLI was run.

Fix5 evidence: all three new C/D regressions first failed against the unchanged
`498d53b` selector. After the fixes, `npm run test:contracts` passes **85 tests,
0 failures** on native Node 24.20.0. Missing and already-600-second-old ready
checks stay broken with `gateway_unconfirmed` at +60 and +300 seconds, with
cold loads and retained prior money covered. Missing/invalid receipt and invalid
progress metadata fail closed with `contract_invalid` across all 20 gated cells;
retained money keeps its original receipt and age. All fixtures are byte-identical
to `498d53b`, preserving the earlier stale/frozen, skew and session-null regressions.

A separate read-only in-memory import of the `498d53b` selector proves C in
4/4 probes: old ready checks previously became stale and missing gateways became
not reported, while the fixed Gateway panel stays broken consistently with money.
D's 4/4 probes at +9/+600 seconds show missing receipt/progress previously made
all 17 money cells fresh even at ten minutes; invalid progress made them fresh
at +9 seconds and stale at +600. Both now stay broken with `contract_invalid`
and zero fresh money cells. No checkout or proof files were written.
`npm run check` and `git diff --check` pass. The deferred notes record P3 copy
sign-off for the 20-second-old check's fresh → broken → stale transition.
The unchanged legacy HTTP suite and coordinator-owned browser smoke were not
rerun. No push, deployment, production-host call, review gate, delegation or
other model CLI was run.


## P2 server candidate — JOED-22

This branch connects the merged shared package to the server; it is not a
producer/UI cutover. P2 adds no trading action, LIVE path, deployment or release
coordinate. `calendar` remains the actual release scheme until P6, so the health
schema accepts the explicitly tagged current legacy identity as well as
CalVer3; it rejects mismatched schemes and invalid dates. LEAD accepts the
`calendar` health scheme and packaging of `server/`, `time.mjs`,
`market-calendar.json` and `release.json` beyond the original contracts-only
packaging wording; the existing Docker base/CMD and deployment/compose stay
unchanged. Closed reasons and selector handling are tested together. Contract
manifest revision 2 retains the exact v2 identifiers and adds candidate revision
metadata. Its complete shared-package delta from P1 needs coordinator
compatibility review before activation:

- The closed reason enum adds `executor_broker_disagreement` and
  `results_not_wired`, plus the five fix1 codes `clock_ahead`,
  `feed_not_received`, `market_closed`, `calendar_unavailable` and
  `history_compacted`. Executor selection retains P1 behavior; actual
  order/fill/brake reconciliation remains P5/producer work with Amy's sign-off.
- `acceptSnapshot` rejects generation beyond receipt +5000 ms as `clock_ahead`
  with the safe `$.generatedAt` / `clockAhead` diagnostic, before persistence.
- Shared selectors accept durable gateway check-progress metadata, validate its
  receipt/clock anchors, use its age for Gateway and current money expiry, and
  run the session check even when the data feed has a rejection. A rejection
  cannot bypass session or KEEP constraints. Never-received null values map to
  `not reported` / `feed_not_received`; false HALT stays a reported retained
  value. Non-identical replay rejections map to advisory `stale`; exact duplicate
  payload digests leave the server's display state and receipts unchanged.
- History adds optional server-owned `compactedThrough`. Fix2 makes it metadata
  without a required reason: successful compaction follows ordinary receipt
  freshness and becomes `snapshot_stale` at 60 seconds without updates. Earlier
  P2 `history_compacted` envelopes remain readable and follow the same age rules;
  that legacy reason still requires `compactedThrough`. The enum code remains
  compatible, but new successful compactions emit metadata alone.
- Health requires server-owned `serverNow` and the closed nested Gateway
  projection (`confirmed`, `checkAgeSeconds`, `reason`). The version schema
  accepts the declared legacy `calendar` coordinate alongside `inspr-calver-3`;
  semantics validate the scheme/coordinate pair, real date and confirmation
  consistency. These changes do not adopt CalVer or widen the data schema IDs.
- The new shared `acceptRead` boundary handles SSO redirects/status failures,
  validates served contracts and closed reasons, requires Fleet receipt time,
  and carries server generation/check progress. A validated HTTP 200 can retain
  the server's last-good snapshot plus its rejection reason on a cold load,
  preserving original receipts rather than discarding it.

Integration targets `rebuild/v2`, not `main`. Producer/UI activation and any
nixcfg deployment-pin movement remain P6/coordinator work after compatibility
approval; this worker does not push or deploy.

`data-state.json` atomically combines the accepted v2 snapshot, generation
progress, gateway check-progress watermark and per-cell valueReceivedAt.
History has an independent byte-bounded envelope; compaction also reserves each
Vienna day's final observed values. Rejection reasons stay in a
separate safe bounded file. The original legacy data/history files are not
silently converted or overwritten. A valid stored Fleet Config is loaded before
first ingress and its receipt survives reads/restarts. Corrupt sequence or
retained-receipt metadata fails closed. Each store has at most one retry file;
a post-rename sync error cannot roll the in-memory sequence watermark backward.
An unreadable, invalid, byte-count-invalid or oversized history store disables
history writes until operator recovery/restart and is never overwritten.
Valid snapshots continue advancing their durable sequence and money-board
receipts; only History stays broken with `history_write_failed`. Its alarm
survives every accepted snapshot and restart. Restore a compatible valid
history backup through the owning operations workflow before restarting.

The protected `/joe/state.json` serves serverNow, feeds/progress and selectors
for P3. `/joe/data.json` withholds current money/marks with closed reasons while
its otherwise fresh gateway check is unconfirmed; prior observations remain in
separate retained cells with original receipts. Stale/frozen precedence stays
as specified above. Health checks current confirmation independently of a
stale feed. Future/unconfirmed checks cannot poison the valid-check watermark.
Results is an HTTP 503 v2 error envelope with results_not_wired, without invented
executor sequence, receipt, days or trades. The executor owns any future producer.

The worker's ignored local status file is coordination state, never a product
artifact. This ADR and the JOED-22 tracker retain the item-to-test mapping.
All `P2 …` names below are `test/server-contract.mjs`; time cases are
`test/time-vectors.mjs`, run against the production module as well as the oracle.

| P2 obligation | Exact test names |
| --- | --- |
| ADR §1/§9: bound bytes before parse; malformed 400; unknown/invalid 422 before snapshot/history writes; keep last-good and serve closed rejection | `P2 acceptance: 400 malformed, 413 streamed bound, 422 contract failure precede snapshot writes`; `P2 transport: chunked oversized input responds 413 without resetting the connection`; `P2 transport: a declared oversized inbox body is rejected before the upload finishes` |
| ADR §2 / class c: server receivedAt; monotonic seq, generation/receive regression and frozen-generation progress across restart | `P2 restart: seq, generation progress and receive regressions stay durable`; `P2 durability: a post-rename sync failure cannot roll sequence back in memory or after restart` |
| ADR §2/§3 / deferred Low 6: retained valueReceivedAt for every cell across repeated null/error states and restart | `P2 retention: every retained cell keeps valueReceivedAt through nulls, rejection and restart`; `P2 outages: 20 dead, missing and frozen-ready pushes retain original money through restart and recover` |
| ADR §2 / class a / OPS proposal 1: durable gateway check advancement gates all 17 money/account cells and both position panels; two producer-skew directions, stale/frozen precedence, future check recovery | `P2 gateway: persisted old-check progress invalidates every money, account and both position panels`; `P2 gateway: stale/frozen precedence, initial check age and check regressions`; `P2 gateway: a future unconfirmed check cannot poison the valid-check recovery watermark`; `P2 outages: 20 dead, missing and frozen-ready pushes retain original money through restart and recover` |
| ADR §3 / class b / deferred single-desk and coupled-PnL notes: isolated unavailable desk, observed siblings, no incomplete family sums or carried equity profit | `P2 isolation: single unavailable desk and coupled equity/total P&L keep sibling receipts`; `P2 history sums: every field rejects missing/null desks or fields and unequal family sums` |
| ADR §3 / class h: accepted full Fleet Config KEEP policy before first ingress, mandatory SXR8/TSLA floor and untrusted-rollup withholding | `P2 KEEP: accepted Fleet Config policy withholds affected money and measured history`; `P2 Fleet receipt: stored policy constrains first ingress; unchanged reads and restart preserve its age`; `paper is fixed, KEEP is excluded from results and cannot be removed from fleet policy` |
| P1 executor behavior: reachability never implies API readiness or order/fill/brake disagreement; Amy/P5 owns real reconciliation | `P2 executor: reachability and API readiness remain independent in both directions` |
| ADR §4 / class j / deferred extra time cases: NY/Vienna day, ISO week, RTH, all 24 literal P1 vectors, pinned holidays/early closes, 2027 spring, Vienna midnight, repeated NY hour and extended hours | `time vector: <all 24 fixture ids in fixtures/time-vectors.json>`; `time: pinned holidays and early closes are closed at the exact boundary`; `time: 2027 spring mismatch spans US 14 March through EU 28 March`; `time: Vienna midnight and ISO week are independent of NY accounting day`; `time: repeated NY 01:xx instants remain distinct; extended hours after 18 NY stay outside RTH` |
| ADR §6 / class f: observed-only history, generation dedupe, per-point complete exact three-desk sums, null gaps and independent composite basis identity | `P2 history: dedupe generation, null gaps and composite per-desk bases survive restart`; `P2 history sums: every field rejects missing/null desks or fields and unequal family sums`; `P2 gap storage: empty, leading/internal/trailing and outage-only windows remain null observations`; `P2 daily closes: compaction retains every Vienna day final observed equity before null gaps` |
| ADR §6 / class i / deferred byte sizing: UTF-8 bytes including envelope, 80% warning compaction, extrema/endpoints/gap/basis edges, exact 8MiB and +1 failure; explicit size/write alarms | `P2 compaction: UTF-8 envelope warning compacts before 6.4MiB and preserves extrema and gap/basis edges`; `P2 hard cap: exact 8MiB complete envelope writes; +1 byte fails explicitly before persistence`; `P2 storage: data and history write failures are explicit and preserve independent last-good`; `P2 history metadata: compacted history stays fresh across restart and turns snapshot_stale at 60 seconds`; `P2 history cadence: 16 days of 30-second observations remain fresh through repeated compactions` |
| ADR §7 / class g / deferred gateway and not-reported health notes: anonymous exact nested allowlist, actual version/scheme, contract-set version, server clock, four receipt-aged feeds and gateway check confirmation/age/reason | `P2 health: anonymous exact allowlist, never-received null ages and failed-refresh distinctions` |
| ADR §7 / deferred g-expired-sso: auth failures and original independent last-good ages for data, history, results and Fleet Config, anonymous health usable | `P2 auth: all four protected reads retain independent last-good ages on SSO failures`; `P2 Fleet receipt: stored policy constrains first ingress; unchanged reads and restart preserve its age` |
| ADR §3/§9 / JOED-20 dependency: Results v2 not-wired error envelope only; no synthetic executor facts or results producer/write path | `P2 results: only v2 not-wired state; no executor producer fields or write route` |
| ADR §8 / deferred compatibility note: exact v2 allowlist, shared contract/module/schema allowlist and Docker/Nix artifact packaging; retain legacy release identity until P6 | `P2 packaging: offline allowlist serves shared contracts and rejects arbitrary source paths`; `P2 acceptance: 400 malformed, 413 streamed bound, 422 contract failure precede snapshot writes`; `P2 health: anonymous exact allowlist, never-received null ages and failed-refresh distinctions` |
| ADR §9: bounded 256-position/10000-point trace and provisional local CPU regression guard | `P2 performance: 256 positions and 10000 history points fit the local 5s CPU budget` |
| Preserve P5 write ownership: paper-only shared-schema Fleet Config with revision conflict, immutable references and bounded attributed audit | `Fleet Config propagates one atomic paper revision to the shared adapter` |

Re-deferred ownership remains explicit: Amy/OPS supplies safely anonymized real
recordings, independent total-PnL evidence, producer CI and broker/executor
reconciliation. The isolated/coupled null regressions here are synthetic.
P3/Tick owns approved yellow off-hours/class-b grace, dotted display continuity,
range clipping, reference-width rendering and browser smoke. P4/JOED-20 owns
realised results/FX and trade bucketing; the clock primitives alone do not prove
consumer math. P6 owns CalVer3/presentation adoption, immutable artifact pins,
proxy header stripping and anonymous health exception, compatible backups and
v2 migration, deployment/rollback/live smoke. A 5000ms local CPU guard is
provisional; the coordinator/P3 still owns an agreed reference-device CI budget.

The native macOS test runner uses only an empty private mode-0700 temporary root
with injected paths/clock/fixture credentials and loopback listeners, then
trashes its own root. Linux CI retains its empty tmpfs gate and Node22 runner.
No browser, production host, push, deployment, review gate, delegation or other
model CLI is part of this worker. Coordinator review happens after worker exit.

P2 builder validation: native Node 24.20.0, `npm test` **89 contract/fixture/time
+ 27 HTTP/storage tests passed**, `npm run check` passed. The final 256-position
acceptance plus 10000-point compaction/validation trace was 125.4ms against the
provisional 5000ms local CPU guard. Direct unguarded HTTP test invocation was
refused before any storage/listener creation. Docker/Colima were stopped, so no
local Node22 container or artifact build is claimed; CI keeps those checks.
The worker did not run a review gate, other model CLI, push or deployment.

### P2 fix round 1 — JOED-22

The fix1 brief addresses the Opus r1 findings against `f8f55f32e`. The table
below is the durable per-item evidence; earlier P2 validation counts above
describe the original candidate, not this fix round.

| Finding | Result and executable evidence |
| --- | --- |
| H1 | History retention uses server `now`. Ingress rejects producer generation beyond receipt +5000 ms as `clock_ahead`, before snapshot/history writes. `P2 clock ahead: five good observations survive a one-year jump and the next valid sequence` proves byte-identical stores and recovery across restart; `clock-ahead tolerance: exactly five seconds is valid; one more millisecond retains last-good` checks all snapshot contracts; `P2 history retention: server time prunes old points even with a slow producer clock` checks the cutoff. |
| M1 | Rejections keep the last snapshot, money, P&L-source evidence, API readiness and original receipts. Only session/KEEP constraints withhold values; headers/state carry feed rejection. A cold `acceptRead` accepts the validated retained snapshot with its rejection reason. `P2 cold retention: bad and replayed pushes preserve the last snapshot, ownership and original receipts` covers malformed-schema/replay cold loads, restart and independent check expiry. |
| M2 | **Superseded by LEAD's fix2 decision:** malformed, contract-invalid, byte-count-invalid and oversized history stores disable history writes without blocking valid snapshots. History bytes remain untouched, its alarm persists, and the data sequence never restarts at 1. `P2 corrupt history: snapshots advance while malformed, invalid and oversized history stays untouched and broken` proves live money, independent History failure and byte preservation through repeated restarts. |
| M3 | P1 executor behavior and the original `a-gateway-up-but-dead` fixture are restored. `P2 executor: reachability and API readiness remain independent in both directions` covers both boolean directions; the deferred note assigns order/fill/brake disagreement to P5/producer with Amy's sign-off. |
| M4 | `P2 inbox auth: missing and wrong bearer return 401; unconfigured token returns 503 before writes` proves all three cases precede parsing and every store write. |
| L1 | Time reasons are in the closed enum. `time: every market-session reason is closed and accepted by browser selectors` covers open, weekend, holiday, early-close and unavailable-calendar branches; `one closed reason enum is used everywhere, including field errors` exercises selector handling for every code. |
| L2 | Never-received feeds use `feed_not_received`, null age and `not reported`; data/history return 503 rather than route 404. `P2 empty feeds: 503 is not reported with feed_not_received, never route_not_found` and the exact health assertions cover these distinctions. |
| L3 | **Corrected in fix2:** successful compaction is server-owned `compactedThrough` metadata; it never forces a stale state or hides a stopped feed. `P2 history metadata: compacted history stays fresh across restart and turns snapshot_stale at 60 seconds` and the 16-day cadence test prove age-based freshness. Real size/write failures stay broken until an actual successful history write; dedupe cannot clear them. The hard-cap/storage regressions retain failure persistence and recovery. Exact duplicate replays are display no-ops; non-identical replays retain the advisory stale mapping. |
| L4 | Inbox 422 responses include at most 20 safe `path`/`rule` pairs, without rejected values. `P2 inbox diagnostics: schema, field and replay rejections expose only bounded safe path/rule pairs` plus the gateway-check regression test cover schema, field, sequence and timing diagnostics. |
| L5 | A committed snapshot rename followed by directory-sync failure continues through history recording before returning failure. `P2 durability: a post-rename sync failure cannot roll sequence back in memory or after restart` now asserts both original points survive retries/restart; the storage regression also covers history's own post-rename error. |
| L6 | Packaging assertions name exact Docker COPY/Nix install sources; HTTP assertions check `X-Joe-Server-Now`; auth ages come from real data/history/Fleet receipts (only the explicitly unwired Results client cache is synthetic). Time tests use production consumers; `P2 repeated NY hour: distinct UTC receipts and history points survive compaction and restart` proves repeated-hour storage behavior. The executor regression covers both directions, and `P2 history: J backfill is never accepted or copied into observed v2 history` restores the v2 observation-only check. |
| L7 | The previously committed worker status file is removed from the product index and `.gitignore` excludes it. Local coordination status can remain ignored. Verified with an empty `git ls-files -- .agent-status.json` result and a successful `git check-ignore .agent-status.json`. |
| INFO / M5 | LEAD's accepted packaging expansion and `calendar` scheme are recorded above. Closed reasons/selector handling are tested. Integration target is `rebuild/v2`; P6/coordinator owns activation and deployment pins. |

Fix1 validation on native Node 24.20.0: `npm test` passed **91 contract,
fixture and time tests + 36 isolated HTTP/storage tests (127 total), zero
failures**. `npm run check` passed **all 9 check scripts**; `git diff --check`
passed. The 256-position/10000-point trace was **120.0 ms**, below the existing
provisional 5000 ms CPU guard. Paper-only/LIVE rejection and mandatory KEEP
SXR8/TSLA remain covered by the existing contract tests. No Docker/default.nix,
compose, deployment, legacy UI or release-identity changes were made in fix1.
No review gate, other model CLI, delegation, push or deployment was run; the
coordinator owns the cross-family gate after this worker exits.

### P2 fix round 2 — JOED-22

This round addresses all seven adopted items from the Opus r2 review against
`af92602`, preserving the other fix1 safeguards. Exact duplicate ingress keeps
HTTP 422 `sequence_replayed` and its safe diagnostic; it performs no writes,
leaves any existing alarm alone and never refreshes receipt/check progress.
Identity requires the same sequence and SHA-256 of canonical JSON ingress
(object keys sorted, array order preserved, server `receivedAt` excluded).
Non-identical and lower-sequence replays retain the rejection behavior.

| Fix2 item | Result and executable evidence |
| --- | --- |
| 1: compaction is metadata | `P2 history metadata: compacted history stays fresh across restart and turns snapshot_stale at 60 seconds` checks `compactedThrough` on history.json, fresh health/panels, restart, 59.999/60.000/60.001-second and one-day stalls, then metadata expiry with retained raw observations. `P2 history cadence: 16 days of 30-second observations remain fresh through repeated compactions` replays all 46,080 observations in two-hour batches through production append/prune/compaction, checking every resulting receipt and its next 30-second probe; it requires at least three distinct compaction watermarks. The shared-contract test also proves metadata without a reason and age-based handling of legacy compaction reasons. |
| 2: corrupt history does not block ingress | `P2 corrupt history: snapshots advance while malformed, invalid and oversized history stays untouched and broken` covers malformed JSON, invalid schema, wrong byte count and oversize, each across two restarts. Snapshots advance sequence/receipts and fresh money/Gateway; history never writes, stays byte-identical and returns 503 with its independent broken alarm. A sequence-1 push still fails. The fix1 M2 row above records the revised decision. |
| 3: false HALT is retained | `missing feed retains false HALT with its original receipt rather than treating it as absent` exercises the shared selector with a last-good snapshot and `feed_not_received`: false remains visible, retained, with its original 30-second receipt age. |
| 4: exact replay is a display no-op | `P2 exact replay: same sequence and payload digest leave display, receipts and stores unchanged` checks identical and reordered-object payloads, no writes/headers/state/health changes, byte-identical stores, restart and a genuine 60-second stall. A different payload at the same sequence still warns, and an exact retry cannot clear that existing rejection. |
| 5: J-backfill rejection names the rule | `P2 history: J backfill is never accepted or copied into observed v2 history` now requires `contract_invalid` with exactly `$.desks[0]` / `additionalProperties`, in addition to 422, byte-identical history and later observation-only recovery. The path names the closed enclosing object, never the untrusted extra key. |
| 6: complete compatibility inventory | The revision-2 note above lists every shared-package change from P1, including rejected-feed session checks, state mappings, `compactedThrough`, both original P2 reason additions, all five fix1 codes, clock acceptance, health schema/semantics and `acceptRead`. Coordinator compatibility review remains required. |
| 7: clock recovery guidance | §2 records the exact +5000 ms boundary, all-push `clock_ahead` failure for a faster producer, NTP correction and recovery with a higher valid sequence. The existing clock-ahead boundary and five-good-push/restart regressions remain green. |

Fix2 validation on native Node 24.20.0: `npm test` passed **93 contract,
fixture and time tests + 38 isolated HTTP/storage tests (131 total), zero
failures**. `npm run check` passed **all 9 check scripts** and `git diff --check`
passed. The existing 256-position/10000-point CPU trace was **117.8 ms** against
the provisional 5000 ms guard. Four read-only in-memory negative controls loaded
`af92602` implementations via Git, reproduced the false-HALT, compaction-age,
corrupt-history-ingress and exact-replay defects, and verified the fixed behavior;
these probes wrote no store or checkout files. The HTTP runner used only its
guarded private temporary root and trashed that root afterward.

Paper-only, LIVE rejection and KEEP SXR8/TSLA remain covered. P1 failure fixtures,
deployment/compose/packaging files, legacy UI and release identity are unchanged
in fix2. Integration still targets `rebuild/v2` with a coordinator squash merge;
the ignored status file stays out of the product index. No push, deployment,
review gate, delegation or other model CLI ran. The coordinator owns the
cross-family gate after worker exit; the ticket remains QA.

## P3 UI candidate — JOED-23

P3 replaces the legacy GridStack board with plain ES modules under
`public/joe/` that follow the approved freeze (r3.1) and read only the P2
server: `/joe/state.json` every 15 s, `/joe/history.json` every 30 s and
`/joe/fleet-config.json`, each through `acceptRead`, then `panelStates` at the
server's clock anchored to a monotonic timer. No freshness rule is
re-implemented: the health light ranks the shared panel states with today's
`localBoardHealth` order, labels and plain-word copy (A1 renames "Gateway
unsure" to "Broker unsure"). Constants for sign-off: stale at the contract's
60 s; red "board updates stopped" at 3 × 60 s without a receipt, or "stuck"
at 3 × 60 s without generation progress; carried equity stays yellow for
today's five-minute grace, then red. A rejected push or failed read keeps
the last good snapshot with its original receipt and says why.

**Copy sign-off, check already 20 s old at generation** (fresh → broken →
stale): until +40 s money reads normally and the light is "Board OK"; from
+40 s to just before +60 s each money cell keeps its last good value with
"Last good value, {age} ago · broker connection not confirmed" (a dash with
"Unavailable · broker connection not confirmed" on a cold load) and the
light is "Broker unsure · the broker connection has not checked in — reload;
if still old, tell Amy"; from +60 s the values read "As of {age} ago ·
updates are late" and the light is "Stale 1 min". `test/ui-modules.mjs` pins
all three. (Fix round 1: a stale caption no longer keeps the designed caption
in front; it states its own age and reason, as every not-fresh state does.)

History is fetched, parsed and validated in a module worker
(`history-worker.js`) and handed to the page as typed columns by transfer, so
the 8 MiB read never blocks the page (measured figures: fix round 1 below). Continuity (dotted € 5.000 lead-in, gaps, carry), basis breaks,
compare and session closes run on those columns; estimates never enter
compare, sparklines or totals.

Named server changes (minimal): the static allowlist lists the UI modules and
drops the vendored GridStack, Chart.js, Hammer and zoom assets;
`/joe/state.json` omits history points from `feeds.history` and
`panels.history` (they were the whole history every 15 s). Shared module
addition: `time.mjs` gains `zonedInstant`, `sessionBounds` and `nextOpen` for
the session ring and today's chart. Packaging: `index.html` pins every module
to the release version through an import map; no service worker. Workers
ignore import maps, so the history worker starts at
`/joe/v/<release>/history-worker.js` and every module it imports resolves
under that path; the server serves only the current release's path (an old
page's worker gets 404 and the page falls back to its own, versioned modules).

| P3 obligation | Proof |
| --- | --- |
| §3 panel isolation; each panel fresh / stale with age / not reported / broken with reason; one null never blanks a panel or the page | `scripts/browser-p3.mjs` fixture run: 20 P1 fixtures plus two derived cases through the real server, every money cell's UI state equals the panel state, no blank panel, light per case |
| Deferred: `b-incomplete-family` single missing desk; `b-equity-null-gateway-ready` coupled equity/total P&L | `isolation: a single missing desk…`, `isolation: equity and total result unavailable together…` (`test/ui-modules.mjs`) and the `p3-*` browser cases |
| Deferred: `e-layout-storage-unavailable` renderer at three widths | browser fixture run with storage and layout globals throwing at 390/1024/1440 |
| Deferred: copy sign-off fresh → broken → stale | `health: the 20-second-old check reads fresh, then broken, then stale` |
| §6 display continuity, gaps, outage-only range, basis breaks, observed-only compare/sparklines | `history: …` tests (`test/ui-modules.mjs`); browser AC-20/AC-21 |
| §8 host gate on the replacement module | `production host remains inside the current canonical host gate` now imports `public/joe/host.js` |
| §9 render budget | browser `budget` checks on the 8 MiB history and on live 256-position pushes at every width (fix round 1) |
| P1 browser smoke (was BLOCKED) | `npm run test:contracts:browser` passes locally |

Retired with GridStack, as AC-35 asks: `check-joe-layout`, `check-joe-phone`
and `smoke-joe` (CI runs `scripts/browser-p3.mjs` instead), plus
`check-joe-history`, `check-joe-trust`, `check-joe-learning` and
`check-position-display`, which extracted code from the deleted `joe.js`;
their v2 equivalents live in `test/ui-modules.mjs` and the browser gate.
`check-fleet-config` keeps its schema, example and docs half; its flip-plane
UI half returns with P5's Settings. Results shows only its designed not-wired
state (P4); Settings shows its nav entry and a not-wired line (P5), so the
Appearance Light / Dark / System control also waits for P5 (the theme module
already supports system).

### P3 fix round 1 — JOED-23

Codex review r1 (changes) found three High and six Medium issues. All are
fixed; each High has a browser regression at 390/1024/1440 in light and dark.

| Finding | Fix | Proof |
| --- | --- | --- |
| High: a cold failure blanked every panel until `state.json` supplied a clock | The page always renders. The clock is state.json's `serverNow`, else any other read's `X-Joe-Server-Now`, else its HTTP `Date`; before any clock every panel still gets `panelStates` (no feed holds a value, so no state depends on the instant) and says "Time not known". A value can never be shown undated. | `cold start:` (ui-modules); browser `cold` at six combos for 401, and 302, 404, 503, connection refused; History answering while state.json is 404 keeps its own fresh value |
| High: the renderer re-mapped P1 states (`feed_not_received` → broken, retained replay → broken) | Every cell, card line, section line and History shows `cell.state` as given; captions are derived from it (`statePhrase`). NO DATA now reads "Not reported · no data received yet" (spec §9 said "Unavailable · no snapshot"; changed so the words match the state) | `cells: every P1 panel state…` over all fixtures; browser `passthrough` (replayed push stays stale at six combos), NO DATA at six combos |
| High: surfaces omitted their own age/reason | Desk cards list every not-fresh number with its own age and reason (one line per distinct state); Kept says "As of …" with its reason and drops "now"; J's result in History carries its age and reason; positions and kept have their own state line | browser `journey` (Today 1 min, open result 35 s, J's total 35 s, each with its reason) at six combos; fixture run checks every card names every affected reason |
| Medium: History compare used a different window from the chart | `rangeWindow` gives one window ending at the board's time (or the zoom); chart and compare both use it | `history: compare uses exactly the chart window…` (observations end 14 Oct, time 17 Oct → Day compares nothing) |
| Medium: freshness transitions shifted layout | State texts have reserved space: health line two rows, Today's sentence two lines, captions two (phone three), card state lines inside the sparkline's fixed box, a state line per section, History's state inside the chart's fixed box | browser `journey`: fresh → stale → broken → recovered moves nothing (±0.5 px) on Desk and History at six combos |
| Medium: dialog focus, rebuilt sections | Details is a focus-trapping dialog: focus moves in, Tab stays inside, Escape returns focus to Details. A rebuilt section keeps keyboard focus and an open or pinned tip on the same control | browser: keyboard dialog flow at six combos; focus, pinned tip and focus inside the dialog survive data updates |
| Medium: phone Retry 30 px; target scan only on healthy History | Retry is 44 px on phones; the full craft scan (targets, contrast, clipping, scroll) runs on degraded Desk and History states in both themes | browser `auditScreen` on cold, NO DATA, broken and refresh-failed states |
| Medium: performance evidence lacked the workload | Two phases at every width: the 9,000-point (8 MiB) history read cold, and five live pushes of 256 positions plus three History updates over 7,200+ points (the server compacts at its 6.4 MiB warning once pushes arrive). Every update must render and be measured; Desk patch < 16 ms, History < 50 ms, no long task, history only in the worker. Charts now measure before the long sections change (a forced full layout made the 256-row patch 23 ms; now 7–8 ms) | browser `budget`; trace and reference in the QA index |
| Medium: worker imports not version-bound | Release path `/joe/v/<release>/` (named server change below) | `P3 UI: the history worker graph is served only under this release path` |

Named server change (minimal): `server.mjs` serves the UI modules, contracts
and shared modules also under `/joe/v/<release.version>/`, from the same
allowlists; any other version, the index and the data reads are 404 there.

Performance reference: the headless Chromium shell the gate launches on the
local Apple Silicon workstation (exact build, CPU and Node version are written
into the QA index with every trace). The Linux CI run, with its own fonts, is
the merge gate for both the budget and the font-dependent layout checks.

Still open, with owner: the Appearance Light / Dark / System control (P5),
Results numbers and AC-46 (P4), and the Linux CI browser run before merge.

### P3 fix round 2 — JOED-23

Codex review r2 (changes) confirmed seven r1 findings fixed and found two
Medium gaps. Both are fixed with regressions.

| Finding | Fix | Proof |
| --- | --- | --- |
| Medium: a cold start without a clock still blanked Results | Results labels its calendar by this browser's date until the server's clock is known (`resultsToday`, shared by the renderer and its controls); it is not wired, so no state depends on that date. It shows its designed not-wired state | browser `cold`: Results reached from the nav and opened directly at `#results`, for 401 at six combos and 302, 404, 503, connection refused; `results:` (ui-modules) |
| Medium: the zoomed comparison used observations the chart left out | `chartRows` gives each desk's kept rows (up to the board's time, latest comparable bookkeeping basis); the chart, the comparison and the basis notice all read exactly those rows | `history: a zoom compares exactly the points the chart draws…` (ui-modules); browser `basis`: J changes basis at 13:00 on 14 Oct; zoomed before it, nothing about J is compared and the notice names J; the week and a zoom across it compare the chart's own points, at six combos (zoom on desktop) |


### P3 fix round 3 — JOED-23

The first Linux CI run on PR #37 (job 116624253606, 1752/1767) failed in
three groups and left its scratch directories behind. Each cause is fixed,
and the local gate now reproduces what the Linux runner saw.

| CI failure | Root cause | Fix | Proof |
| --- | --- | --- | --- |
| No-shift at 390, light and dark: stale → broken grew the health line from 122.75 to 143 px and Today's sentence by a line, moving the hero and its numbers | Product: the room kept for state texts fitted this Mac's font. In Linux's wider fonts the reason wrapped onto a second line in the free-wrapping health line, and Today's not-fresh sentence needed a third line | Up to 900 px the health line has fixed rows: reason; broker; emergency stop; data age beside Details (whose 44 px on phones hold two lines). The reason's cell and Today's sentence hold hidden twins (`aria-hidden`, `visibility: hidden`) of their longest forms (every health reason; the largest amount with the longest age and reason), so the browser lays out their room in its own font. No clamp, no ellipsis; the full text is always shown. Wider, the line keeps its two reserved rows | The browser `journey` also runs in a wide font (Verdana, else DejaVu Sans) at 390 light and 1024 dark; before the fix it failed exactly as on CI (143 px), now nothing moves. All 17 health reasons with the longest broker and data wordings give one height per width (390 to 1440) in both fonts |
| `basis`, every width and theme: the week and the zoom compared nothing ("Choose two or more desks…") and named no desk | Test race, not time zone: the page marked itself ready once any first read had answered, and the gate read History before its worker delivered (about 650 ms on CI, 80 ms locally). The History model computes only through `time.mjs` in explicit zones; no local-time API is used in `public/joe` or the gate, and the browser follows the runner's zone. Product side-finding: before History arrived, the compare line asked for desks that were already chosen | `ready` waits until every first read (state, history, fleet settings) has answered with a value or a reason. With no history rows, `sharedWindowCompare` gives `insufficient-points` ("Not enough history in this window to compare.") | browser `basis`: History's read held back 1.5 s. The page is not ready before History answers and never asks for desks; once ready it compares the chart's own points. This fails on the previous code with CI's exact output. Empty-history case in `ui-modules`. `npm test` and the full gate pass under TZ=UTC, Europe/Vienna and America/New_York |
| `budget`, every width: Desk patch 22–25 ms, tasks 53–86 ms on the runner | Measurement place, not a regression: 16 ms / 50 ms is a reference-device budget, and CI runners are slower | §9 decision: the budget is measured on the reference device; CI holds the 2.5 × guard on the same workload | Reference run on mbp2607: 22/22, figures in §9. Guard: 22/22 locally; the CI run's figures are within it |
| "trash failed": 41 directories left in `/tmp` | Test: CI runners have no `trash` | Scratch directories come from `scripts/browser/scratch.mjs`. With `CI=true` they are removed with `fs.rm`; elsewhere they go to the Trash. Only directories this run made are ever removed | A run with `CI=true` leaves no `joed-p3-*` directory and prints no "trash failed" |

Visible change for the visual check: up to 900 px the health line keeps a
second line under a short reason. On phones, Today's sentence keeps three
lines. So the phone Desk is about 43 px taller in every state; at 1024 and
1440 nothing changes. The gate now has 1871 checks (1767 plus the
wide-font journeys and the slow-History case). All pass locally
(Europe/Vienna) and under TZ=UTC and America/New_York.

### P3 fix round 4 — JOED-23

Tick's visual check of f3bee55: use the calmer alternative, not blank
reserved lines; empty bands are an anti-pattern (GUI 1316). Round 3's hidden
twins are replaced by clamps. Everything else from round 3 stays: ready after
every first read, the budget split, the CI scratch cleanup.

| Surface | Round 3 | Now | Proof |
| --- | --- | --- | --- |
| Health line reason | Up to 900 px a row as tall as the longest reason, so a short reason had a blank line under it; wider, two reserved rows, a blank band at 1440 | One line at every width, with an ellipsis when it is longer; the full reason is its `title` and the Details heading. No other fact wraps, so the rows are fixed per width: one row from 1181 px (34 px); from 901 to 1180 px the reason beside Details, the other facts on a row below (60.25 px); up to 900 px one row per fact, the data age beside Details. With no data the line keeps its four facts (the broker and the emergency stop say "not reported"), so the first snapshot moves nothing | `lines`: all 17 health reasons with the longest broker, emergency-stop and data wordings at 1440, 1181, 1180, 1024, 901, 900, 701, 700 and 390 px, in this machine's font and the wide one: one box, nothing overflows the line, whole lines with an ellipsis |
| Today's sentence | Hidden twins of its longest forms: three lines on phones in every state | Two lines at every width, a box of twice its line height (45 px). A longer sentence ends in an ellipsis. The sentence is a button: a click, tap or keyboard focus shows it whole in the explanation tip (hover does not, as its words are in view). A pinned tip follows the sentence through a rebuild, and its ages tick | `clamp`: on every Desk audit the two clamps show only whole lines (none cut through), end in an ellipsis and give their full text; a tap shows the sentence whole at six combos and in the journey; `lines`: 32 sentence forms |
| Today's number | Not measured | A missing value's dash had a shorter box than a number, because the € sign's leading adds 9 px (7 to 8 px on phones). So the first snapshot moved Today's sentence. The number now keeps the approved box with or without a value (61 px; 53 px on phones) | `journey` from "not reported" |

The browser `journey` now starts with no snapshot ("not reported") and
asserts that the health line and Today's sentence keep one box (position and
size, ±0.5 px) through not reported, fresh, stale, broken and recovered. It
runs at six combos and in the wide font at 390 light and 1024 dark, so the
Linux CI run asserts the same in its own fonts. AC-36 still scans everything
else; the two clamps are its only exemption, and `clamp` checks them. The
gate now has 2049 checks (1871 plus `lines`, `clamp` and the journey's
not-reported step). All pass locally (Europe/Vienna) and under TZ=UTC with
CI=true.

Visible change for the visual check: no blank line or band remains. At 1440
the health line is one row (34 px instead of 61). At 1024 its height is
unchanged, and Details sits beside the reason. On phones the reason is one
line and Today's sentence two, so the phone Desk is about as tall as before
round 3. From 901 to 1180 px, Details is visually on the reason's row but
stays last in the Tab order, after the facts it details.

Found, not in this round's scope: from 701 to about 860 px (about 910 px in
a wide font) the desktop header (brand, navigation, light, theme button) is
wider than the window and scrolls sideways. It predates this round; the
gate's widths are 390, 1024 and 1440.

### P3 fix round 5 — JOED-23

The horizontal page scroll found in round 4 (AC-28: never a horizontal page
scroll). A sweep of every width in 10 px steps found two more defects of the
same kind between the gate's widths; this round fixes them too.

| Surface | Before | Now | Proof |
| --- | --- | --- | --- |
| Header | From 701 px the desktop header (brand, PAPER, nav, light, theme button) needed 855 px in this machine's font, 937 px in the wide font and up to 1,056 px with the longest light label ("Stale 23 h 59 min · Broker unstable"). The page scrolled sideways from 701 to about 860 px (910 px in the wide font), and in the wide font with that label at 1024 px too | Up to 960 px the approved phone header: brand, PAPER, the light (above 700 px still with its broker word, as §1 asks) and a 44 px theme button; the nav is the bottom bar. Above 960 px the desktop header, unchanged. When it is short of room (the wide font with a long label, 961 to about 1,060 px), the light's broker word moves under its label, inside the 34 px button. Its widest case needs 928 px | `sweep`: page scroll, the header's row, one nav, 44 px targets, centred icons; 6 light labels × 4 broker words at every width |
| Kept holdings | Up to 1180 px a kept row's columns need about 730 px plus gutters: the page scrolled from 701 to about 730 px, and up to about 850 px the holding's name had no room and was cut | Up to 900 px a kept row has two lines: the holding and its worth, then the kept label under the holding. Side and last price are already in the holding's second line, as on phones | `sweep`: page scroll and nothing past the right edge, on every screen |
| Desk card header | The state ("Sitting out since 16:02") never wraps, but the heartbeat line ("Checked in 18 s ago") took its room. With the design data the two overlapped at 710–780 and 1110–1150 px (to 820 and 1200 px in the wide font); with the longest heartbeat ("Checked in 23 h 59 min ago") at 710–870 px (910 px in the wide font) and 1110–1440 px | The state keeps its width. The heartbeat line may take two lines, inside the name and state's height (36 of 41 px, so nothing moves). A card narrower than 340 px puts it under the state, as on phones (710–830 and 1110–1230 px). At 1024 and 1440 the design state looks as approved | `sweep`: no text overlaps other text on any screen; each card header keeps one box with its longest state and heartbeat texts |

The sweep (`sweep`, 121 checks) resizes the live page to every width from
390 to 1440 px in 10 px steps (106), light and dark, in this machine's font
and the wide one, on all four screens. It asserts:

- no horizontal page scroll (`scrollWidth ≤ innerWidth`), and nothing reaches past the page's right edge, where a scrollbar sits;
- the header's items stay in one row and never overlap;
- one nav: the bottom bar up to 960 px, the header's above, with all four screens in view;
- 44 px targets in the compact header and the bottom bar;
- the header's and the bottom bar's icons centred (±0.5 px);
- no text overlaps other text.

On Desk it also puts every light label with every broker word through the
header, and the longest state and heartbeat texts through each desk card. The
same sweep against 44d1532 fails 108 of its 121 checks. The gate now has 2170
checks (2049 plus the sweep). All pass locally (Europe/Vienna) and under
TZ=UTC with CI=true.

Deferred, a copy decision: on phones the light has about 72 to 84 px for its
words. "Stale 23 h 59 min" (an age in hours and minutes) runs 2 px into the
button's padding at 390 px in this machine's font, and up to 30 px over the
theme button from 390 to 410 px in the wide font. Spacing cannot absorb
30 px without dropping something §1 asks for. Proposal: once the age is an
hour or more, the light says "Stale 23 h"; the Desk line keeps the exact age.
The sweep exempts only this label on phones. It must still move nothing, and
index.md lists every exempted width.

Visible change for the visual check: the compact header and bottom bar from
701 to 960 px, two-line kept rows up to 900 px, and the card heartbeat under
the state at 710–830 and 1110–1230 px. At 390, 1024 and 1440 the design state
is unchanged.

## P4 Results candidate — JOED-24

P4 builds Results on the results v2 contract, exactly per the approved freeze
(r3.1) and spec §4 / Part A. The live board still shows the designed not-wired
state: the server answers `/joe/results.json` with 503 `results_not_wired`
until JOED-20 delivers the record; P4 proves everything against v2 fixtures.

**Data path.** The page reads `/joe/results.json` every 30 s in the read worker
(`history-worker.js`, which now serves both large reads) through the shared
`acceptRead`, so SSO redirects, failed refreshes and invalid records keep the
last good record with its original receipt. An accepted record is indexed once
(`results-model.js`, `indexResults`): trades sorted by `closedAt`, and per
(Vienna date, desk) cell the counts and exact sums (net, gross, fees, winners,
losers, best and worst trade), plus each desk's equity close with carry. The
index travels to the page as typed columns by transfer (trade text as one
string with offsets) and exact money columns of BigInt in 10⁻⁸ units, by copy
(fix round 1: a `BigInt64Array` wrapped past € 92 billion). Every Results number is
then a pure selector over the index, the snapshot's current desk equity (today's
E) and, for Day, History's observed intraday rows. `panelStates` gives the
record its own state; a not-fresh record says so inside the hero chart's box
(same pattern as History), so no state moves the page. Ticks only refresh ages:
Results is rebuilt when its inputs change.

**§4.2 exactly.** Vienna dates of `closedAt` (one Intl call per UTC hour, since
Vienna's midnight is always a whole UTC hour). E(d) is the selected desks' last
equity close on or before d, € 5.000 per desk before tracking or before a desk's
first close, null when the record says unknown; today E is the snapshot's
current (non-retained) desk equity and nothing else (fix round 1: a close in
the record never stands in), else unknown, in which case Net, Still open and
the dip are "—" with a sentence, never a zero. Won ≥ € 0,005, lost ≤ −€ 0,005,
flat otherwise; win rate over decided
trades with "small sample" under 30; expectancy over all trades; profit factor
without a loser is "—"; drawdown over [E(S−1), each session close (Day: each
observed intraday point), E now]; best and worst day by realised net per Vienna
date with "only day". Display values are rounded once, half away from zero
(`contracts/decimal.mjs` gains exact `divRound`, `roundUnits`, `mulUnits`,
`divUnits`, `unitsDecimal`, `unitsNumber`); FX arithmetic is proven exact per
trade (`grossFromFx`: quantity × price move × close rate = `grossEur`).

**Daily-close authority.** For a finished past Vienna date, the executor-owned
non-null `equityClose` is authoritative. A board daily-close observation is an
exact point-in-time value, not proof of the later finalized day close, and may
only fill an omitted/null producer cell. For the still-open current Vienna
date, the current exact, non-retained data snapshot is authoritative for
Results calculations; neither a producer daily cell nor the observed fallback
stands in for unavailable current money.

**KEEP.** The contract rejects SXR8/TSLA trades. A record that still trades any
symbol on the accepted Fleet Config KEEP list is held back as a whole
(`source_not_authoritative`), never partially subtracted (§3's rule).

| P4 obligation (deferred notes) | Proof |
| --- | --- |
| Vienna-midnight buckets independent of the NY day; both NY 01:xx occurrences by UTC instant; extended hours after 18:00 NY | `fixtures/results/dst-weeks.json`; `vienna dates: …` (`test/results-model.mjs`); browser `vienna` at a 2027 today (the five-hour week, 1 Nov's two 01:30s, Vienna midnight on 25 Oct, the spring twin) |
| Results v1 → v2 | P4 consumes only `inspr.joe.household.results.v2` through `validateContract`; no v1 path or widening. JOED-20 coordination items below |
| Results paging/retention | The board reads the whole record (≤ 8 MiB) in the worker; the budget trace uses 14,000 trades (7.8 MiB). Paging before the limit stays with JOED-20 |
| §4.2 math, scratches, small sample, no loser, drawdown incl. Day intraday, empty period (AC-12) | `test/results-model.mjs` on hand-checkable fixtures (`scratches`, `no-losers`, `drawdown`, `empty`); browser `AC-12`/`AC-16` show the same numbers |
| §9 budget | Workload: the 14,000-trade record (7.77 MiB) read, validated and indexed in the worker, then 11 period, desk, step and day changes at each width. Reference on mbp2607 (Apple M5 Max, HeadlessChrome 153.0.8010.12, Node v26.11.1), 2026-10-15: Results render worst 7.0 ms, no long task at 390, 1024 or 1440; the P3 workload unchanged (Desk patch 7.7 ms, History draw 9.3 ms). CI guard (2.5 ×): browser `budget` |

**For JOED-20 (producer coordination; board obligations implemented by JOED-27).**
1. Freshness: the shared selector marks a record stale after 60 s. The producer
   re-sends at least every 30 s with a strictly increasing sequence and
   non-regressing generation. Stale Results remains visible with Stale and age.
2. Ingress: JOED-27 adds `POST /joe/inbox/results`, acceptance through
   `acceptSnapshot('results')`, durable persistence and `X-Joe-Received-At`,
   sharing the existing machine token. OPS must add the second exact-path
   token-only edge router without SSO; no prefix exemption. README is the
   producer/edge handoff. Nothing is deployed by this worker.
3. Amy's 2026-10-16 contract decision (LEAD day-level clarification): each full
   Vienna day covers every trade closed on that day, including every desk that
   traded. An omitted trading desk returns a per-day 422 (`dayDeskRequired`);
   count, realised net and fees reconcile exactly. Per-day mismatches retain
   last good. Dates with no `days[]` entry are skipped by reconciliation.
   JOED-28 computes server-owned `missingDays` on acceptance: sorted unique
   past Vienna dates with closed trades and no daily entry. They accept with
   200 and show the existing Stale warning on the affected calendar day and
   day summary, with fixed geometry and unchanged trade amounts. Today's open
   Vienna date is silent; receipt time defines today, including DST. The list
   is omitted when empty and persists with the accepted snapshot across
   restart/rejection, until recomputed by the next accepted push. Optional
   day-level `coverage: "full" | "partial"` defaults to full; only explicit
   partial days skip reconciliation. The board still derives trade P&L from
   trades, never from day summaries (spec §7).
   JOED-30 manifest revision 5 adds optional, nonempty unique `partialReasons`
   in canonical enum order and optional known `unattributedCount` (minimum 1,
   only with `unattributed_activity`). Reasons require `coverage: "partial"`;
   semantic failures use the existing per-day 422 paths. JOED-34 revision 6
   requires reasons on closed partial days (`partialReasonsRequired` at
   `$.days[i].partialReasons`); closure means date before the server receipt's
   Vienna date, using the same DST-safe helper and receipt as `missingDays`.
   The open day may omit reasons unless a real cause exists (e.g. `fx_missing`);
   supplied arrays remain nonempty and canonical, with the enum unchanged.
   `capture_gap` is reserved for a real mid-day tracking start. Served validation
   uses the persisted receipt, keeping then-open records readable after midnight
   and restart. Empty-desk rows remain valid under these rules.
   `avg_cost_mismatch` is reserved for future producer emission. The order and exact sentences are
   recorded in `docs/joe-data-contract.md`; `fx_disabled` suppresses `fx_missing`
   only in presentation. The board keeps the fallback for absent/unknown reasons,
   renders known reasons on separate lines, and uses the first short label plus
   “and N more” for cell aria. Desktop shows every sentence; a phone shows two
   with a 44 px one-way disclosure, named “Show N more reasons” (singular
   “Show 1 more reason”). It removes itself and focuses the first revealed
   sentence in a polite live region; reopening starts collapsed. Sheet height
   reserves the full expanded content, capped at 80vh, with collapsed spare
   room at the bottom; reveal preserves its top, height and prior geometry.
   Filters state that coverage applies to the whole day after the sentence
   qualified. Today has no marker; known amounts say “so far” and an empty
   selected desk says “No trades so far”. Count text keeps U+00A0 between its
   positive number and unit. Empty detail summaries omit the trailing dash; cells
   and amount slots retain it. All closed partial dates, including escalated
   Stale dates, count in the desktop month hint; missing-summary Stale alone
   does not. Empty-desk rows add nothing to sums and show unknown under every
   filter. Today without reasons has no reason note; with `fx_missing` it shows
   “No EUR exchange rate was recorded for this day.” No rendering change is
   needed for revision 6. The revision-6 contract digest, participant requirements
   and runtime closure move together through the offline release checker; no release or
   downstream repository change is implied.
4. Amy's gross decision: exact decimal strings end to end, no contract rounding
   and never rounding before summing. Only board display rounds to cents.
   Fixtures prove exact FX arithmetic and sums whose cents differ when rounded
   before summing.
5. Every configured KEEP symbol stays out of the record (the board holds back a
   record that trades one). SXR8/TSLA are excluded from both trades and day
   totals; `fixtures/results-keep-exclusion.json` proves that exclusion.
6. (Fix round 1.) The record's closes carry no bookkeeping basis, so the board
   can detect a change of basis only inside History's 14 days or against the
   snapshot now. A basis id per desk close in `days[]` (or a restated record
   after a change) would let the board check every period.

**Changed P3 expectations (deliberate).** Results now reads its own record, so
P3's cold-start checks route `results.json` with the other reads and expect
Results to show its own failure reason ("Results are unavailable: sign-in
expired — reload."), and the unit cold-start test expects the record's own
reason. The not-wired 503 now carries `X-Joe-Server-Now` like every other read
(server-contract test updated). The P3 audit moved unchanged to
`scripts/browser/gate.mjs`, shared by both gates. Budget renders exclude every
read's accept/worker timing.

**Tick's P3 follow-up.** At 390 (and in any card narrower than 340 px) the desk
card keeps "Checked in … ago" right-aligned on the name row, the state on the
row below; its term has an invisible 44 px hit area. Browser `P3-follow-up`.

**Decisions for the visual check.** (1) The hero chart is zero-based (AC-46)
and keeps §4.7's minimum span of ±0,5 % of the period-start money (AC-17), so
a small week uses part of the height; the zero line is the period-start
line. (2) The split and the benchmark line sit at the hero's bottom, so a
longer sentence never moves a number. (3) Best and worst trade are named by
symbol and desk, never clipped by a long company name. (4) US market holidays
read "closed"; weeks still ahead show no sum. (5) In a wide font a By-desk
row's facts take a second line inside the row. (6) A day's chart spans the
regular session in Vienna time, widened to any change outside it.

**Verification (this candidate).** `npm run check`; `npm test` (contracts 95,
UI 38 incl. 16 Results, server contract 40); `node scripts/browser-p4.mjs`
1323/1323 under Europe/Vienna and under TZ=UTC; `node scripts/browser-p3.mjs`
2170/2170; reference budget 31/31 on mbp2607. Screenshots and the AC → test
map: `~/.local/share/joedesk-qa/p4/index.md`. No push, deploy or review gate.

### P4 fix round 1 — JOED-24

Codex review r1 (changes) found one High and five Medium issues. All are fixed
at the root; each has a unit test in `test/results-model.mjs` that fails on
7009b62, and a browser regression at 1440 light and 390 dark.

| Finding | Fix | Proof |
| --- | --- | --- |
| High: incompatible bookkeeping bases became losses (intraday observations used without their basis) | No Results number is derived across a change of a desk's bookkeeping basis (History contract: a cutover is not profit). `basisCuts` finds every change between two of a desk's meaningful History observations (all-null rows without metadata are unknown, not a new basis) and one at now when the snapshot's basis differs from History's last row; `basisKey`/`meaningful` are shared with History. `moneyContext` checks, per desk, from the close E(S−1) stands on to the close E(end) stands on (or now); `intraday` itself returns no points across a change. Across one, Net, Still open, the dip and the chart are "—"/empty and the change is said ("No result this week: J’s bookkeeping basis changed on Wed 14 Oct, and a change of basis is not a gain or a loss."); closed-trade numbers and unaffected desks stand. The record carries no basis, so a change older than History's 14 days is not visible to the board (JOED-20 item 6 above) | `basis: …`; browser `r1-basis` (J changes at 13:00 on 14 Oct: every period × desk) |
| Medium: missing current equity was replaced with today's close | E(today) is the snapshot's current desk equity only; a retained or missing value stays unknown. The dip is unknown when any value on its path is (an unknown session close included), never computed over the known part | `today’s money: …`; browser `r1-money-now` (J without money now, the record holding a close for today) |
| Medium: Week/Month used Day's calculations when start = end | Intraday points and Day's chart follow the period kind (`per.p === 'day'`), never `start === end`; `moneyContext` fetches History's points for Day only | `period kind decides: …` (Week on Monday, Month on the 1st, the year on 1 Jan, All on day one); browser `AC-10` on every switch |
| Medium: sparse dates distorted the chart's time scale | The x axis is real time over the period: each close at the end of its Vienna date (`viennaMidnight`, via `time.mjs`), today at now, before tracking zero by definition up to the tracking start; missing dates keep their width and a session without a close breaks the line. Labels at the first and last point and the point nearest the middle | `hero chart: a real time axis …`; browser `r1-time-axis` (drawn x of every point against its time) |
| Medium: accepted money could overflow (`BigInt64Array`) | Money columns and every sum are BigInt (arbitrary precision); History's columns also carry each desk's equity exactly (`equityUnits`, parsed in the worker), so Day's intraday points no longer go through a Number; text is formatted from exact units (`format.js` and `bn`/`pl` accept BigInt units: rounded once, never through a Number), prices included. Found with it: calendar cells clipped any day from about € 100 (desktop) or € 1.000 (phones); a day's amount now always fits its cell (`calAmount`: "4,10", "123", "12k", "1,2M" … "9e15"; phones "4,1", "123", "1,2k", "0,1M", scaled forms a step smaller), exact in the label and the day's trades | `money: exact …` (€ 100.000,12345678, € 100 billion, a 64-bit-overflowing sum, the longest amount the contract allows); `calendar amounts: …`; browser `r1-exact` (tiles, split, calendar and labels, audit clean at 390 and 1440) |
| Medium: equal daily results implied one trading day | "only day" follows the count of trading days (`R.days === 1`, `dayTile`); ties: the first equal day is the best, the last the worst | `best and worst day: …`; browser `r1-days` |

The review listed no Low findings.

**Verification (fix round 1).** `npm run check`; `npm test` (contracts 95,
UI 45 incl. 23 Results, server contract 40) under Europe/Vienna, UTC and
America/New_York; `node scripts/browser-p4.mjs` 1613/1613 under Europe/Vienna
and under TZ=UTC (new section `r1`); `node scripts/browser-p3.mjs` 2170/2170;
reference budget 31/31 on mbp2607 (Apple M5 Max, HeadlessChrome 153.0.8010.12,
Node v26.11.1), 2026-10-15: Results render worst 7.3 ms, no long task at 390,
1024 or 1440; Desk patch 7.4 ms, History draw 8.7 ms. Exact money adds about
1 ms to receiving a record or a History on the page (BigInt columns are
copied, not transferred). No push, deploy or review gate.

## P5 Settings candidate — JOED-25

P5 builds Settings exactly per the approved freeze (r3.1, spec § 8, Part A)
on the P3 shell, theme module, panel states and patterns: Mode first, then
Runtime state, the seven Fleet Config groups, How fleet settings work, Where
this is defined, the change log, Appearance and About. A sticky sub-nav
reaches every section and marks the one in view.

**Modules.** `settings-model.js` is pure (fields, validation, candidate,
diff, the edit flow's states, the change log, the browser draft) and runs
under Node. `settings.js` draws it. `fleet-write.js` is the board's one
write: a single POST of `{ baseRev, config }` to `/joe/fleet-config/propagate`,
refused before any request unless the config is paper and names the version
it was made against. Only Settings imports it. Transport stays in `feed.js`:
the Fleet Config read also keeps `X-Joe-Fleet-Source-Path/-Kind`, and a
read-only `fleet-config/actions.json` poll runs while Settings is open. No
new state logic: Runtime state reads the shared `panelStates` cells,
`brokerState`, `dataAge` and `boardHealthPresentation`; the written
settings are checked with the shared `validateContract('fleet-config')`.

**Write ownership (ADR "Preserve P5 write ownership").** The server is
unchanged: same-origin, proxy-identified actor, revision check, schema,
read-only tools and secret references, atomic write, bounded attributed
audit. The UI edits exactly today's 14 settings; everything else is
read-only with a lock and its reason. Edit → Review changes (the dialog and
its review tick) → Confirm → Send. A draft in progress keeps the version it
was made against until Review changes. When a newer version is read, the
edit bar names it, an earlier review no longer counts, and Send is off.
Review changes then lays only the reader's own changes over the newer
version and marks each setting that version changed as well. A send that
still meets the server's 409 says which version was saved meanwhile and
keeps the draft; the server audits it. Discard takes the newest saved
version. Save draft keeps today's browser key `joe-fleet-config-preview-v1`
with the values the draft was made on and the settings another version
changed too, so its changes are restored for the same version and, by the
same rule, on another one, and stay marked. A draft stored by release 56 or
earlier lacks those values: it is stored again complete when Settings opens
while its version is the saved one. On any other version it cannot be
moved. If every value in it is saved already, the page removes it. Otherwise
it is kept, and the edit bar says it is not shown, beside whatever else the
bar reports, a send's outcome included, until Discard removes it or Save
draft replaces it. Discard takes changes on the page first. While changes
wait for review the edit bar says whether the draft is saved in this
browser; with changes neither saved nor sent, the browser asks before the
page is reloaded or closed.

**Paper and KEEP.** PAPER is fixed: the candidate is always the saved
settings plus validated changes with `mode = "paper"`, and the writer refuses
anything else. The LIVE gate (three fixed-size steps, the typed phrase, a
disabled final switch) has no request and no state: every close route
returns to PAPER with the toast. SXR8 and TSLA are named as always kept
(inert text); only the other symbols are editable, and the candidate always
starts with the floor in its saved order. With the stored settings
unreadable, values are hidden, editing is off, the floor is still named, and
Desk still routes SXR8/TSLA to Kept holdings (`panelStates` floor).

**Leaf keys.** `fleet-config.schema.json` has 36 leaf keys (34 leaves, plus
the two arrays of objects listed beside their item keys). The ticket's "39"
counts the spec's 39 table rows in § 8.3, three of which are not schema keys
(Routine health, File the board reads, Last sent). The tests derive the keys
from the schema file and assert all of them, visible in mono.

| P5 obligation | Proof |
| --- | --- |
| AC-22 Mode, then Runtime state; every leaf key as `data-key` with visible mono text, against the schema | browser `AC-22` (clean, starter file, unavailable; six combos); `schema keys` (`test/settings-model.mjs`) |
| AC-23 today's editable/read-only split; phones read-only with the note, no inputs | browser `AC-23`; `editability` |
| AC-24 edit flow, edit-bar states and toasts; stale version surfaced and audited | browser `AC-24` (edited at six combos incl. the wide font; draft; stale; failures; unavailable); `edit flow`, `stale version`, `review`, `load states`, `browser draft`, `candidate`, `validation`, `diff model` |
| AC-25 seven rows; "Not reported"; no secret, token, full account number or env content | browser `AC-25` (incl. a snapshot without executor and hint; the inbox token never reaches the page) |
| AC-26 sub-nav reaches and marks every section | browser `AC-26` (clicks and scrolling; nothing moves) |
| AC-27 § 8.5 sections and copy | browser `AC-27`; `change log` |
| AC-3/4/37 LIVE gate, asserted at the network layer | browser `AC-3`, `AC-4`, `AC-37` (six combos: no request but the board's GET reads, no stored state, server still paper at the same version); `writer` |
| AC-5 the only write is a paper draft to propagate | browser `AC-5` (every write of the run); `check-joe-ui` (one writer, one route, paper guard, no live mode anywhere) |
| AC-28 no horizontal scroll 390–1440 | browser `AC-28` (audits; sweep in 10 px steps, both fonts and themes, plus the edit bar's longest note) |
| AC-31 Light / Dark / System; System follows the OS live | browser `AC-31` |
| No layout shift on edit, review, toast or section change (±0.5 px) | browser `no-shift` (six combos, both fonts), `AC-26`, `AC-4`, `AC-31` |
| Tick's P4 carry-over: pointer opens the 390 day sheet without a ring | browser `P4-carry-over` (tap: heading, no ring; keyboard: close button with its ring) |

**Changed expectations (deliberate).**
- `check-joe-ui`: "the board only reads" now allows exactly `fleet-write.js`
  (one POST to the propagate route, the paper guard), imported only by
  `settings.js`; the preview key joins the allowed browser storage; no module
  may assign a live mode.
- The shared audit (`gate.mjs`, `audit.js`): the LIVE label may render only
  inside Mode's locked option (AC-2); the locked "Switch to LIVE…" opener and
  controls inside dialogs are exempt from the AC-5 action scan (P5 proves the
  gate sends nothing); the Mode panel is a primary card (AC-44); config
  values (`[data-value]`) count as exempt text for AC-38, as the AC says;
  the sweep treats the edit bar as fixed chrome like the header and the
  bottom bar.
- Dialogs open through one rule (`ui.js openDialog`): by a pointer, focus
  goes to the heading (tabindex -1) without a ring; from the keyboard, to the
  first control with its ring. The browser's own first focus picked the
  heading, so it is chosen explicitly. A tip inside a dialog joins it (shown
  above it); Escape closes the tip before the dialog.
- A disabled button keeps its disabled look under the pointer (found in the
  contrast audit: a disabled primary button under the pointer read 2.4:1).
- `startBoard` (test only) can seed the change log and an unreadable store
  and exposes its store path; the CDP client records request bodies.

**Decisions for the visual check.** (1) The edit bar is one row above
1180 px, two rows (note, buttons) at 961–1180 px, and floats above the bottom
bar up to 960 px; its note keeps two lines' room. (2) The wake windows take
the whole row. (3) The Saved line stays one short line ("Saved: 2 wake
windows · Review changes lists every difference" for the windows). (4) Adding
or removing a wake window is the one edit that changes the page's height;
everything above the list stays put. (5) Read-only values carry a lock icon
and their reason ("Fixed by the settings format", "Read-only · not used").
(6) Long keys and paths break after a dot or slash. (7) As in the approved
design, phones have no sub-nav: Settings is one read-only column there.

**Not in P5.** Deploy, CalVer3 and rollback (P6); the executor-vs-broker
order/fill/brake reconciliation (producer side, Amy's sign-off). Found, not
changed (server, P2 scope): when the stored settings cannot be read, the
audit's changed keys list every key of the candidate, because there is no
current version to compare with.

**Verification (this candidate).** `npm run check`; `npm test` (contracts
95, UI 57 incl. 12 Settings, server contract 40); `node scripts/browser-p5.mjs`
890/890 under TZ=UTC with CI=true and under Europe/Vienna;
`node scripts/browser-p3.mjs` 2170/2170 and `node scripts/browser-p4.mjs`
1613/1613 with the P5 changes. One headless browser at a time, on the local
Apple Silicon workstation (HeadlessChrome 153); the Linux CI run (now with a
P5 step and a 45-minute browser job) is the merge gate for the font-dependent
checks. Screenshots and the AC → test map: `~/.local/share/joedesk-qa/p5/index.md`.
No push, deploy or review gate.


## JOED-26 / P6a repository preparation

This addendum records repository preparation and deployment history; the current
candidate still awaits publication and live adoption. JOED-26 originally reserved `inspr-calver-3` / `261016151218.0.0`
at `2026-10-16T15:12:18Z`, stable sequence 24. That rev 7 candidate was published
on `main` at `dafe7909af04ba5ded3c4b55504ea10970e07e4d` and its release set
verified under JOED-41, but it was never deployed.

JOED-50 superseded it before deployment with the initially rev 8 candidate
`261019102825.0.0`, reserved once at `2026-10-19T10:28:25Z`, stable sequence 25.
The changed artifact set includes paper-account cash, nullable position values
with per-field reasons, and the stable hero; it cannot reuse sequence 24's
immutable coordinate. It was published with contracts revision 9 on `main` at
`d36b5295295a6901e36fdf2dc0d64353ddf88d0e`; JOED-50 records its verified release
set. The 2026-10-21 cut-over aborted in phase 1 (`migrate-v2`) before the swap,
so sequence 25 was never deployed either.

JOED-58 superseded it before deployment with the rev 9 retry candidate
`261021015923.0.0`, reserved once at `2026-10-21T01:59:23Z`, stable sequence 26.
JOED-57 keeps desk values calm when they are not exact yet; JOED-58 normalizes
a v1 Fleet Config during migration with an audited update of required KEEP
symbols. Those changed board bytes require a later coordinate; neither
`261016151218.0.0` nor `261019102825.0.0` may be resealed or republished with
new bytes. Sequence 26 was published on `main` at
`6eacd6c707386cabe8245e1f97df2ef93965b394` and went live at
`2026-10-21T08:15Z` (OPS-354 attempt 3). Its live verification used the documented
smoke variant recorded on JOED-59.

JOED-59 reserved `261021083537.0.0` once at `2026-10-21T08:35:37Z`, stable
sequence 27, for smoke and health semantics on a settled v2 board. A valid,
unrejected stored Fleet Config was encoded as current (`fresh`) with an honest
informational receipt age in that release. That historical encoding explains the
old output; the revision-12 decision in §7 now names it `current`. Release smoke
polls health every 10 seconds for up to 150 seconds
by default, requiring fresh data/history, current config and a gateway confirmation
observed in the window before running the access probes. No contract changes were
needed for sequence 27. Sequence 27 was published on `main` at
`040d6756e92dc7c4e05fcf63b865242819b3d0ce` and has been live on csb0 since
`2026-10-21T11:22:48Z` (JOED-59).

JOED-60 reserved `261021113113.0.0` once at `2026-10-21T11:31:13Z`, stable
sequence 28, for the bounded yellow **Broker unsure** header when money is null
only because the broker check is unconfirmed. The shared gateway panel's check
age must be known and below 180 seconds; unknown or older checks keep missing
equity red. Cell copy and the other red rules stay unchanged.
Sequence 28 was published on `main` at
`a60f4c561b05fa26ee8fa1dd31ab725714399340` and has been live on csb0 since
`2026-10-21T15:22:58Z` (JOED-60).

JOED-70 reserved `261023100632.0.0` once at `2026-10-23T10:06:32Z`, stable
sequence 29, for one calm status line. A neutral Live surface carries a small
green mark; a red problem shows a short label in the header and the full
sentence once on the reserved line. A desk with no heartbeat falls back to
snapshot age, shown only when stale.
Sequence 29 was published on `main` at
`cdf843a587d1066d544beea92f7b8ceef5d103bf` under JOED-74 and has been live on
csb0 since `2026-10-23T14:53:28Z` (JOED-75).

JOED-77 reserved `261023155418.0.0` once at `2026-10-23T15:54:18Z`, stable
sequence 30, for performance at a glance. Today and Since start share the hero,
with exact percentages where a base is known; desk cards rank by since-start
result. Results metrics use info buttons and reserved rows for paired values.
Sequence 30 was published on `main` at
`d4eb662795ff6d0e910aa20797995070b26e5554` under JOED-78 and has been live on
csb0 since `2026-10-24T03:46:42Z` (JOED-78).

JOED-81 reserved `261025144826.0.0` once at `2026-10-25T14:48:26Z`, stable
sequence 31, for Round 2: calmer outage view. Shared broker-outage reasons
appear once per section; distinct field reasons, accessible dash labels and
individual observation ages remain available. Sequence 31 retained contract
revision 9 and its complete set
`000045fb7843a16be95f6a7e42d46d4b4ecb34b0efd39fc987bee444817fc9d5`.
It was published on `main` at `20c37cdd9c99547d79bb69b65764a9706d77905b`
under JOED-84 and has been live on csb0 since `2026-10-25T21:22:26Z` (JOED-84).

JOED-85's later development closure advances the contract set to revision 10
for Amy's exact-money Phase B rules (see README), keeping every valid rev-9
payload accepted. It adds optional desk DAY/OPEN evidence and three null
reasons, reusing existing money FX and position callback timestamps. The
participant digest requirements are candidate requirements; the retained
producer pins/sign-off describe rev 9 only. JOED-85 reserved
`261025221940.0.0` once at `2026-10-25T22:19:40Z`, stable sequence 32, for
Phase B: exact desk money and position values (JOED-55). Its runtime closure
was resealed for that candidate; the revision-10 contract set
`3a9e1ae4ff24e063c38d6b7f77844ec03e03c9602d84421393010efacf244350`,
participant requirements and deployment pins stayed unchanged by that reservation.
Sequence 32 was published on `main` at
`8be38581c6a97200df93a7084cdd05ebf051476c` under JOED-87 and has been live on
csb0 since `2026-10-26T01:13:15Z` (JOED-87).

JOED-90 reserves `261026070713.0.0` once at `2026-10-26T07:07:13Z`, stable
sequence 33, for Results speed fix (JOED-89). A cached prefix sum keeps the
Results period percentage base fast as trade histories grow. Its runtime
closure is resealed; the revision-10 contract set, participant requirements,
deployment pins and shared presentation pin stay unchanged by this reservation.
`release/preparation.json` records sequence 32 as `previous_release`
(`published-candidate`, disposition `deployed`, `deployed: true`, JOED-87) and
`last_deployed_release`; this does not claim sequence-33 publication or adoption.
The explicit sequence-23 → sequence-24 migration anchor and legacy inventory
stay unchanged. Footer/About and `/joe/healthz` derive the current version from
the active build; About lists the current build, deployed sequences 32, 31, 30,
29, 28, 27 and 26, then legacy history. It excludes both superseded,
never-deployed publications. `check-release` enforces a strictly later
reservation, with CLI regressions covering equal/earlier coordinates after
closure verification. No release set is claimed for sequence 33; main-push CI
produces it after publication. The custom legacy scheme is not relabelled as
INSPR-CalVer1. JOED-19's owner decision supersedes JOED-13, whose v2 proposal is
cancelled and consolidated into JOED-26. Published history stays intact.

The shared global-default pin is the merged/live, independently reviewed
consumer bundle record on INSPR-486: source
`01b3080948c21899cbbacbfa3447da6799af1b56`, config
`bf6aa144cd73dc97dc941f0f0914138b04ae0a28fbead5123465b15b1f2a2fd9`, manifest
`d4dcb8c05d0fcad7d60183156166c5a30f21e6abc1ac0c274ee3e0791e5ea912`.
No product-specific template selection exists; JOED-19 chooses the shared
default. The complete unchanged bundle is vendored and verified offline on
normal builds. The one thin product adapter serves footer/current About,
resolves auto tint from product branding and supplies English interaction text.
The source is a candidate until publication, review, producer/OPS compatibility,
Markus's cutover and live behavior gates pass.

| JOED-26 acceptance / P6 deferred scope | Implementation and executable evidence | Remaining owner gate |
| --- | --- | --- |
| Migration inventory, UTC reservation, sequence and legacy anchor | `release/preparation.json`; `release/versioning.mjs`; `P6 version: …` and `P6 reservation: …` in `test/release.mjs` cover dates, aliases, 32-bit overflow, suffixes, scheme rejection, collisions, ordering and anchors | Candidate is not authoritative; immutable publication and live behavior remain coordinator/OPS/Markus work |
| Complete shared presentation bundle, saved pin and thin Pretty adapter | `public/joe/vendor/calver/` pins the recorded source/config/manifest; normal offline build checks enforce exact closure/regular files/sizes/hashes/tracking. `version-display.js` uses the shared renderer/helper; P6 browser asserts six segments, no v/tail, Pretty/SemVer, zero-width seconds, reveal/copy, keyboard/touch, UTC labels, reduced motion and English confirmation at 390/1440 in light/dark | Tick visual approval and coordinator gate; `--require-adoption` stays closed until publication/live evidence |
| Runtime and Nix pins; no new dependencies; release asset graph | Docker/test OCI index digests and immutable nixpkgs revision/NAR hash in preparation; Docker and Nix run `scripts/check-release.mjs` offline; `P6 normal build …` mutates bytes, extras, missing files and manifest; P3 worker closure test; `P6 staged ingress …` rejects stale/duplicate asset versions | OPS records exact built board image/source and its own immutable nixcfg lock; no published artifact was replaced |
| Board/pusher/executor compatibility | `release/contracts.json` records exact IDs, participant requirements and complete sorted path/size/hash contract-set digest; `P6 staged ingress …` proves real HTTP v2 accept, v1/unknown reject and durable sequence; full P1/P2 tests remain required | Amy's actual producer and executor evidence + JOED-20; fixtures do not establish deployed compatibility |
| Data backup, migration and exact compatible rollback (class d, §8) | `release/data-migration.mjs`, explicit offline `scripts/prepare-data.mjs`; `P6 backup and v2 staging …` proves byte-exact restore, private modes, new v2 receipt and restart/replay continuity, no fabricated legacy history, wrong-board rollback rejection; `P6 backup refuses …` proves corruption/extra/missing/symlink/size rejection; server refuses legacy stores | OPS supplies real quiesced backup, compatible pins and rehearsed `just rollback-joedesk`; preserve old artifacts |
| Anonymous health, protected reads, auth redirects (class g, §7/§8) | Existing exact health allowlist remains; the app stamps every response `X-JoeDesk-Origin: app`. `scripts/smoke-release.mjs` checks canonical metadata/feed ages, stamped health and unstamped SSO denials on anonymous and spoofed-identity reads, UI/assets and near-health paths. `P6 staged ingress …` proves the bare app fails and the local proxy/CLI passes with oauth2-proxy-style bare JSON 401s and browser redirects; `P6 SSO smoke …` rejects missing health proof, stamped denials, exposed surfaces, broad exemptions and per-read spoof bypasses. Health 302 remains auth_required; size/privacy checks retained | OPS exact-path SSO exception + preserve app origin stamp + edge identity-header stripping + production-host gate incl. cs0; signed-in spoof check verifies audit actor replacement; Markus/Tick signed-in UI; no production smoke performed |
| Tick: Saved line always one line; count long lists; accessible full string | `settings-model.savedText`, CSS width/height/ellipsis and hover title in Settings; a visually hidden full-text span describes only the primary control (or the named wake-window group) through aria-describedby, with no Saved tab stop. P5 no-shift and P6 accessibility-tree checks cover long strings and one description owner per field | Tick review of local P6a shots; phone remains read-only |
| Tick: phone no-break space before middle dot | `format.joinUnits` with phone option in app text observer; unit regression and direct P6 raw DOM checks; copy-only browser assertions accept NBSP-dot | Tick visual review; no data/accounting semantics change |

The release evidence command requires a clean committed tree and a validation
run identifier, binds source commit/tree, runtime closure and exact contract-set
digests, and explicitly emits `candidate-awaiting-coordinator-gates` with no published
artifacts. The coordinator adds actual artifact coordinates/digests,
SBOM/signatures/provenance and review evidence before any immutable release set
is published. The candidate is never labelled an authoritative live release by these
local build checks.

The exact OPS-354 handoff and CLI forms live in README's P6a section. No nixcfg,
producer, secret, broker, production host or infrastructure was changed. No push,
deployment, cross-family gate or product/taste approval is part of this worker.

Fix round 1 also carries the compatible Fleet Config change log byte-for-byte
into v2 after schema validation. `P6 backup and v2 staging …` checks success,
failure and pending entries, exact v1 rollback and v2 backup/restore;
`P6 migration refuses …` checks invalid audit data fails before staging begins.
`release/preparation.json` records the deployed legacy `db621bf` anchor without
inventing a sequence-23 tag. The evidence CLI uses its own repository root and
names the preparation manifest digest `preparation_sha256`. README records
directory ownership/swap/rollback, the exact token-only `/joe/inbox` and
`/joe/inbox/results` edge exceptions (separate routers, no SSO, never prefix
matches), staging receipt
and pusher-sequence rules, and the public smoke's exact route/outputs/exit codes.

## Release 34 candidate (JOED-97)

Reserve `261026232616.0.0` at `2026-10-26T23:26:16Z` as `inspr-calver-3`, stable sequence 34,
for the JOED-93 follow-up fixes. Sequence 33 (`261026070713.0.0`) is the prior
deployed release, from main `e96ff9a55c8809045c5e5d3491796579669a3531`, live on csb0 since
`2026-10-26T20:06:06Z` (JOED-90). About lists 34, 33, 32 through 26, then legacy history;
aborted publications remain excluded. Reseal only the new candidate's runtime
closure; preserve revision-10 contracts and the approved presentation bundle.
This preparation grants no publication or deployment approval.

## Release 35 candidate (JOED-99)

Reserve `261027124551.0.0` at `2026-10-27T12:45:51Z` as `inspr-calver-3`, stable sequence 35,
for the stopped-pusher outage policy (JOED-96). Prior deployed sequence 34 is
`261026232616.0.0`, main `a3a3683d6bbb05818ae99291b96e983000fb9cd4`, live since
`2026-10-27T03:30:43Z` (JOED-97). About orders 35, 34 through 26, then legacy.
Contracts revision 10 and the approved presentation bundle remain unchanged.
This local preparation grants no publication or deployment approval.

## Release 36 candidate (JOED-106)

Reserve `261028081016.0.0` at `2026-10-28T08:10:16Z` as `inspr-calver-3`, stable sequence 36,
for honest not-exact dashes that keep the board green (JOED-103), Today help
that resolves New York midnight to the correct Vienna time (JOED-104), and
desk reordering that preserves keyboard focus and open tips (JOED-105).
Prior deployed sequence 35 is `261027124551.0.0`, main
`2d36c7b439c679fc37b05940890652aa9414e200`, live since
`2026-10-27T20:18:18Z` (JOED-99). About orders 36, 35 through 26, then legacy.
Reseal only this candidate's runtime closure. Contracts revision 10 and the
approved presentation bundle remain unchanged. This local preparation grants
no publication or deployment approval.

## Release 37 candidate (JOED-122)

Reserve `261028202622.0.0` at `2026-10-28T20:26:22Z` as `inspr-calver-3`, stable sequence 37,
for the JOED-108 sweep fixes (JOED-107 and JOED-114–121): honest last-good
observations, clear header and settings states, history tooltips and keyboard
access, and robust Results handling. Prior deployed sequence 36 is
`261028081016.0.0`, main `b186308269ab9c05247c6b0f0e4b35fac4bc0ce7`, live since
`2026-10-28T20:23:05Z` (JOED-106). About orders 37, 36 through 26, then legacy;
aborted publications remain excluded. Reseal only this candidate's runtime
closure. Contracts revision 10, the approved presentation bundle, legacy anchor
and historical artifacts remain unchanged. This local preparation grants no
publication or deployment approval.

## Release 38 candidate (JOED-143)

Reserve `261029075623.0.0` at `2026-10-29T07:56:23Z` as `inspr-calver-3`, stable sequence 38,
for the sweeps 2 and 3 fixes (JOED-129–134, JOED-140–142): immediate KEEP
enforcement, bounded feed recovery and an accurate board clock, readable and
exact settings, truthful position lists and Results, GitHub-only CI evidence,
accessible Results at 320 px, clickjacking protection, and informational masked
not-exact values with honest capture copy during a halt. Prior deployed sequence
37 is `261028202622.0.0`, main
`aedc666492a6379bf946900ce8521d105a70ede5`, live since
`2026-10-29T07:51:18Z` (JOED-122). About orders 38, 37 through 26, then legacy;
aborted publications remain excluded. Reseal only this candidate's runtime
closure. Contracts revision 10, the approved presentation bundle, legacy anchor
and historical artifacts remain unchanged. This local preparation grants no
publication or deployment approval.

## Release 39 candidate (JOED-159)

Reserve `261029192345.0.0` at `2026-10-29T19:23:45Z` as `inspr-calver-3`, stable sequence 39,
for JOED-144: whole-account value and chart, History Change mode with minimap,
natural pan/zoom and axis modes, session-dated Desk labels and bars, Results
redesign with deep links, the header/Settings gear and phone bottom bar,
one honest reason per dash, a quieter board, account start in Settings, and
recorded account history (JOED-145, 148, 150–157, 160–164).

Previous sequence 38 (`261029075623.0.0`) was published to main at
`9ec65b46709201669d65fcc04f6a21b1bb567e31`; release set verified in run
`40846643125` (JOED-143), never deployed. Its disposition uses the existing
`superseded-before-deployment` value. Markus requested release 39 directly
on 2026-10-29, without settling or waiting. Last deployed remains sequence 37
(`261028202622.0.0`), live since `2026-10-29T07:51:18Z` (JOED-122). About orders
39, 38, 37 through 26, then legacy; release 38 retains its own note.

Reseal the integrated runtime closure once. Contracts revision 10 and contract
set `3a9e1ae4ff24e063c38d6b7f77844ec03e03c9602d84421393010efacf244350`, the approved
shared presentation pin, legacy anchor and published artifacts remain unchanged.
This local candidate grants no publication or deployment approval.

## Release 40 candidate (JOED-171)

Reserve `261030085000.0.0` at `2026-10-30T08:50:00Z` as `inspr-calver-3`, stable sequence 40,
for the board redesign follow-ups: exact extreme dates and trade ordering in
Results (JOED-168), single-reason Cash and honest missing-value wording
(JOED-158), and steadier CI speed checks with serialized browser jobs and
machine-load evidence (JOED-169). Timing budgets remain unchanged.

Previous and last deployed release are sequence 39 (`261029192345.0.0`), main
`95aa934293c4a96b3ad80b64496b53966bc18360` (JOED-159), live on csb0 since
`2026-10-30T08:44:03Z`, adopted at `2026-10-30T08:46:01Z` as recorded in
`adoption/261029192345.0.0.json`. Reuse disposition `deployed` and
`deployed: true`; adoption is evidenced by that existing record. About orders
40, 39, 38, 37 through 26, then legacy; release 39 retains its original entry.
Earlier release-preparation sections describe their reservation-time state.

- Keep Results dates and trade ordering correct, even for records from very distant years.
- Read one clear reason for missing Cash and honest wording for missing desk values.
- Get steadier release speed checks by running browser checks one job at a time and recording machine load.

Reseal the integrated runtime closure. Contracts revision 10 and contract set
`3a9e1ae4ff24e063c38d6b7f77844ec03e03c9602d84421393010efacf244350`, the approved
shared presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`, legacy
anchor and historical artifacts remain unchanged. The saved presentation config
and templates match the local approved source; the offline bundle remains
active in footer/About. This local candidate grants no publication or deployment
approval. The coordinator owns the cross-family gate, publication and live verification.

## Release 41 candidate (JOED-172)

Reserve `261030154842.0.0` at `2026-10-30T15:48:42Z` as `inspr-calver-3`, stable sequence 41,
for faster Results switching on the build machine (JOED-170): measure natural
rows in order, stop at the first overflow, and use the legacy fitter for an
overflowing panel. Timing budgets remain unchanged.

Previous and last deployed release are sequence 40 (`261030085000.0.0`), main
`2ad813216785f7b6fd4b506a26b9a7bc29d72ebc` (JOED-171), live on csb0 since
`2026-10-30T11:34:29Z`, adopted at `2026-10-30T11:35:36Z` as recorded in
`adoption/261030085000.0.0.json`. Reuse disposition `deployed` and
`deployed: true`; adoption is evidenced by that existing record. About orders
41, 40, 39, 38, 37 through 26, then legacy; release 40 retains its original entry.
Earlier release-preparation sections describe their reservation-time state.

- Switch Results views faster while keeping rows readable.

Reseal the integrated runtime closure. Contracts revision 10 and contract set
`3a9e1ae4ff24e063c38d6b7f77844ec03e03c9602d84421393010efacf244350`, the approved
shared presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`, legacy
anchor and historical artifacts remain unchanged. The saved presentation config
and templates match the local approved source; the offline bundle remains
active in footer/About. This local candidate grants no publication or deployment
approval. The coordinator owns the cross-family gate, publication and live verification.

## Release 42 candidate (JOED-174)

Reserve `261031052151.0.0` at `2026-10-31T05:21:51Z` as `inspr-calver-3`, stable sequence 42,
for the signed-out board (JOED-173): retain the last good figures, clearly mark
them frozen, and say to reload and sign in when the browser session expires.

Previous and last deployed release are sequence 41 (`261030154842.0.0`), main
`daa49125c26af7fd4e19855327fd01f5eabf23d5` (JOED-172), live on csb0 since
`2026-10-31T05:04:23Z`, adopted at `2026-10-31T05:06:11Z` as recorded in
`adoption/261030154842.0.0.json`. Reuse disposition `deployed` and
`deployed: true`; adoption is evidenced by that existing record. About orders
42, 41, 40, 39, 38, 37 through 26, then legacy; release 41 retains its original entry.
Earlier release-preparation sections describe their reservation-time state.

- When your sign-in expires, keep clearly frozen figures and reload to sign in again.

Reseal the integrated runtime closure. Contracts revision 10 and contract set
`3a9e1ae4ff24e063c38d6b7f77844ec03e03c9602d84421393010efacf244350`, the approved
shared presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`, legacy
anchor and historical artifacts remain unchanged. The saved presentation config
and templates match the local approved source; the offline bundle remains
active in footer/About. This local candidate grants no publication or deployment
approval. The coordinator owns the cross-family gate, publication and live verification.

### JOED-149: additive revision-11 proof for both Today conversions

Amy's A1 (a) decision permits exact euro Today across different proven IB
start-of-day and current rates. Revision 11 adds only optional desk DAY
`fx = { start: { source, observedAt }, end: { source, observedAt } }`.
The closed source enum is `ib-account-ExchangeRate`; timestamps use the
existing canonical UTC millisecond instant. The containing source is an
available SOD result with a period start. Start is no later than that
boundary, and end is no earlier than start. Rate values remain in their
existing computation/provenance path, outside this field.

The payload ID stays `inspr.joe.household.v2`; valid revision-10 payloads and
revision-11 payloads without proof retain their behaviour. The board applies
its existing exactness and freshness rules and shows each exact desk's two
conversion times in Vienna time in Details, without rate values. Schema and
cross-field validation reject malformed proof using the existing last-good
and explicit rejection path. Tests cover old and new payloads, closed shapes,
ordering, independent desk exactness and Vienna/NY date and DST boundaries.

The complete contract-set digest and participant requirements advance in
`release/contracts.json`. DEVOPS must re-vendor that exact bundle and emit
both proven SOD/current observations before the coordinated flip, using the
JOED-86/87 producer sign-off pattern. The interim text detail is not proof.
No release coordinate, deployment pin, historical artifact or runtime seal
is changed by this implementation. The coordinator owns review and the
later candidate reservation/seal; current sealed-build checks deliberately
reject these changed runtime bytes until that release preparation.

## Release 43 candidate (JOED-177)

Reserve `261101023838.0.0` at `2026-11-01T02:38:38Z` as `inspr-calver-3`, stable sequence 43,
for the honest signed-out board (JOED-173) and the restored-tab authentication
probe fix (JOED-175).

Previous release is sequence 42 (`261031052151.0.0`), published to main at
`a76621e4c36a3ddaa106bfb48f2085333d9fddcd`; its release set was verified in
run `41215247109` (JOED-174). It was never live: the only csb0 switch
(`2026-10-31T16:55Z`) rolled back on `feeds_not_ready` (upstream gateway).
Reuse `superseded-before-deployment`, with no `deployed` field or adoption
record, as release 38 did before 39. Markus's 2026-10-29 instruction is to skip
superseded intermediates; release 43 supersedes release 42 directly.
Last deployed remains sequence 41 (`261030154842.0.0`), live on csb0 since
`2026-10-31T05:04:23Z` (JOED-172), with its existing adoption record preserved.
About orders 43, 42, 41, 40, 39, 38, 37 through 26, then legacy; release 42's
entry stays unchanged. Earlier preparation sections record reservation-time state.

- When your sign-in expires, keep clearly frozen figures, including after returning with Back or Forward, and reload to sign in again.

JOED-149 adds optional structured proof for both Today conversions in contract
revision 11, accepted beside revision 10 under the same data schema ID. The
pusher keeps sending revision 10 until a later, separate DEVOPS flip; this
candidate does not claim dollar desks already show exchange-rate proof.
The complete contract set is `c266b39e33e6e15be491263b0ca3575598dd264da3e1a9f6d5a147fc9f1bd49b`;
participant requirements in `release/contracts.json` are recomputed from the
accepted contract bytes, and this candidate's runtime closure is resealed.
Historical artifacts and the legacy anchor stay intact.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
and saved global config/templates are retained; the offline bundle is active
in footer/About. This local candidate grants no publication or deployment
approval. The coordinator owns the cross-family gate, publication and live verification.

## Release 44 candidate (JOED-183)

Reserve `261104111323.0.0` at `2026-11-04T11:13:23Z` as `inspr-calver-3`, stable sequence 44,
for honest account chart gaps (JOED-185), alongside the Signal Tuesday 3 CI
work (JOED-178, JOED-184, JOED-186).

Previous and last deployed release are sequence 43 (`261101023838.0.0`), main
`36fecfeb7e56400db3076304d150e9eeb2beb05b` (JOED-177), live on csb0 since
`2026-11-01T11:14:45Z`, adopted at `2026-11-01T11:18:26Z` as recorded in
`adoption/261101023838.0.0.json`. The previous release has disposition
`deployed` and `deployed: true`. The supplied adoption record is preserved
byte for byte. About orders 44, 43, 42, 41, 40, 39, 38, 37 through 26, then
legacy; all previous entries retain their original content. Earlier
preparation sections record their reservation-time state.

- History thinned to save space now stays connected; only real outages and unavailable values show as gaps.
- History thinned before this release keeps its old gaps until it ages out within 14 days.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID. The pusher switch (JOED-149) belongs to DEVOPS and is separate; this
candidate makes no claim of dollar-desk exchange-rate proof. The contract set
remains `c266b39e33e6e15be491263b0ca3575598dd264da3e1a9f6d5a147fc9f1bd49b`.
Reseal the integrated runtime closure once; preserve historical artifacts and
the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained: the config, templates and renderer are unchanged in the available
INSPR checkout, and the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 45 candidate (JOED-189)

Reserve `261109023132.0.0` at `2026-11-09T02:31:32Z` as `inspr-calver-3`, stable sequence 45,
for CI timing guards scaled by the calibrated probe slowdown (JOED-187)
and the allowed CPU list evidence label fix. Board behaviour is unchanged.

Previous and last deployed release are sequence 44 (`261104111323.0.0`), main
`fa97f884f925b2251690fcf32825ab8a8672fcae` (JOED-183), live on csb0 since
`2026-11-08T11:31:16Z`, adopted at `2026-11-08T12:25:23Z` as recorded in
`adoption/261104111323.0.0.json`. The previous release has disposition
`deployed` and `deployed: true`. The supplied adoption record is preserved
byte for byte. About orders 45, 44, 43, 42, 41, 40, 39, 38, 37 through 26, then
legacy; all previous entries retain their original content. Earlier
preparation sections record their reservation-time state.

- Release 45 changes only CI checks; board behaviour is unchanged.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID. The pusher switch (JOED-149) belongs to DEVOPS and is separate; this
candidate makes no claim of dollar-desk exchange-rate proof. The contract set
remains `c266b39e33e6e15be491263b0ca3575598dd264da3e1a9f6d5a147fc9f1bd49b`.
Reseal the integrated runtime closure once; preserve historical artifacts and
the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 46 candidate (JOED-193)

Reserve `261111154448.0.0` at `2026-11-11T15:44:48Z` as `inspr-calver-3`, stable sequence 46,
for faster signed-out checks across four parallel shards (JOED-190), the
PR/dispatch Results plan on push and full three-zone Results coverage in a
nightly run with the AGM-303 hold check (JOED-192), and shard-runner test
cleanup (JOED-191). Board behaviour is unchanged.

Previous and last deployed release are sequence 45 (`261109023132.0.0`), main
`6ba8051af1108cd35ee6fb6e3cd51a94474f6d24` (JOED-189), live on csb0 since
`2026-11-09T08:53:35Z`, adopted at `2026-11-09T08:56:44Z` as recorded in
`adoption/261109023132.0.0.json`. The previous release has disposition
`deployed` and `deployed: true`. The supplied adoption record is preserved
byte for byte. About orders 46, 45, 44, 43, 42, 41, 40, 39, 38, 37 through 26,
then legacy; all previous entries retain their original content. Earlier
preparation sections record their reservation-time state.

- Release 46 changes only CI checks: faster signed-out checks and Results coverage split into a nightly run; board behaviour is unchanged.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID. The pusher switch (JOED-149) belongs to DEVOPS and is separate; this
candidate makes no claim of dollar-desk exchange-rate proof. The contract set
remains `c266b39e33e6e15be491263b0ca3575598dd264da3e1a9f6d5a147fc9f1bd49b`.
Reseal the integrated runtime closure once; preserve historical artifacts and
the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 47 candidate (JOED-199)

Reserve `261119221928.0.0` at `2026-11-19T22:19:28Z` as `inspr-calver-3`, stable sequence 47,
for JOED-197: a render-budget timing breach measured after an unsatisfied
quiet wait is inconclusive instead of a failure. Board behaviour is unchanged.

Previous and last deployed release are sequence 46 (`261111154448.0.0`), main
`6d5d25708206abeb0e4cb1e9bade7c11ed6f51b7` (JOED-193), live on csb0 since
`2026-11-12T10:28:41Z`, adopted at `2026-11-12T10:30:54Z` as recorded in
`adoption/261111154448.0.0.json`. The previous release has disposition
`deployed` and `deployed: true`. The supplied adoption record is preserved
byte for byte. About orders 47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37 through 26,
then legacy; all previous entries retain their original content. Earlier
preparation sections record their reservation-time state.

- Release 47 changes only a CI check: a speed check measured while the build machine is still overloaded is reported as inconclusive instead of failing; board behaviour is unchanged.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID. The pusher switch (JOED-149) belongs to DEVOPS and is separate; this
candidate makes no claim of dollar-desk exchange-rate proof. The contract set
remains `c266b39e33e6e15be491263b0ca3575598dd264da3e1a9f6d5a147fc9f1bd49b`.
Reseal the integrated runtime closure once; preserve historical artifacts and
the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 48 candidate (JOED-203)

Reserve `261208140953.0.0` at `2026-12-08T14:09:53Z` as `inspr-calver-3`, stable sequence 48,
for two improvements already merged to `main`: JOED-201 (PR #162, merge
`bdaa6fc`), where the Positions Updated column names its day when an update is
not from today, and JOED-202 (PR #163, merge `0f4f2f9`), which hardens the
Fleet audit key invariant so every changed key is recorded once. JOED-202 is
invariant hardening; no duplicate audit key was reproduced.

Previous and last deployed release are sequence 47 (`261119221928.0.0`), main
`dad48e07f331562164da192106d2d11645b3c074` (JOED-199), live on csb0 since
`2026-11-20T08:34Z` as recorded on JOED-199 (the record names the minute, not
the second). The previous release has disposition `deployed` and
`deployed: true`. Its adoption record `adoption/261119221928.0.0.json` is not
in this repository: JOED-199 records that it was written and validated, but its
bytes were not available to this candidate, so it is not reconstructed here and
follows in its own change, as sequences 36 and 37 did. The sequence-46 record
`adoption/261111154448.0.0.json` is unchanged. About orders 48, 47, 46, 45, 44,
43, 42, 41, 40, 39, 38, 37 through 26, then legacy; all previous entries retain
their original content. Earlier preparation sections record their
reservation-time state.

- Release 48: the Positions Updated column names its day when an update is not from today, and Fleet audit keys stay unique as invariant hardening.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID. The contract set remains
`c266b39e33e6e15be491263b0ca3575598dd264da3e1a9f6d5a147fc9f1bd49b`.
Reseal the integrated runtime closure once; preserve historical artifacts and
the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 49 candidate

Reserve `261209003050.0.0` at `2026-12-09T00:30:50Z` as `inspr-calver-3`, stable sequence 49,
for three improvements already merged to `main` by integration PR #168 (head
`4403a33`, main merge `ed06177`): #165 rejects a persisted desk-History envelope
when `generatedAt` and `receivedAt` do not identify the same trusted server
receipt, leaves that invalid store byte-for-byte unchanged, reports
`history_write_failed`, and lets independent data recording continue; #166
preserves every contract-valid exact account value in the browser model,
including 10^-8 EUR units beyond signed 64-bit, using arbitrary-precision
arrays cloned across the worker boundary; and #167 (JOED-204) names another
day's position update in the holding line at tablet and phone widths where the
Positions Updated column is hidden.

No release ticket is recorded for release 49. `release/preparation.json` keeps
the `ticket` field as `null` instead of borrowing JOED-204, which belongs only
to #167, or inventing a ticket.

Previous and last deployed release are sequence 48 (`261208140953.0.0`), main
`1097160cf8c5722c3859ba97eaab6492ebb24337` (JOED-203), currently live on csb0.
No verified live-since timestamp or adoption record for sequence 48 is
available in this repository, so neither is reconstructed. Sequence 47
(`261119221928.0.0`, JOED-199) was live on csb0 since `2026-11-20T08:34Z`; its
adoption record is also absent. The sequence-46 record
`adoption/261111154448.0.0.json` is unchanged. About orders 49, 48, 47, 46, 45,
44, 43, 42, 41, 40, 39, 38, 37 through 26, then legacy; all previous entries
retain their original content. Earlier preparation sections record their
reservation-time state.

- Release 49: History rejects a persisted envelope when its generatedAt and receivedAt receipt clocks disagree; exact account values beyond signed 64-bit are preserved; on tablet and phone, a position update from another day names that day in the holding line.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID. The contract set remains
`c266b39e33e6e15be491263b0ca3575598dd264da3e1a9f6d5a147fc9f1bd49b`.
Reseal the integrated runtime closure once; preserve historical artifacts and
the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 50 candidate

Reserve `261209142652.0.0` at `2026-12-09T14:26:52Z` as `inspr-calver-3`, stable sequence 50,
for three improvements already merged to `main` by integration PR #175 (head
`f74377f`, main merge `3034ac3`): #171 (JOED-205) puts the collapsed phone Desk
market state on a quiet second line below “New York market” at widths up to
480 px, keeps a separator in text and accessible names, and leaves tablet and
desktop unchanged; #172 makes the Results contract reject two daily summaries
for the same date under its `uniqueDay` rule with HTTP 422, records the
rejection durably, and keeps the last-good Results through restart; and #173
makes the server fail closed instead of accepting inbox posts when the inbox
token secret cannot be read.

No release ticket is recorded for release 50. `release/preparation.json` keeps
the `ticket` field as `null` instead of borrowing JOED-205, which belongs only
to #171, or inventing a ticket.

Previous and last deployed release are sequence 49 (`261209003050.0.0`), main
`8e38f6325e453109eacd1c0b1be5c47b292fca77` (PR #169), currently live on csb0.
No verified live-since timestamp or adoption record for sequence 49 is
available in this repository, so neither is reconstructed. Sequence 48
(`261208140953.0.0`, JOED-203) was previously live on csb0; its adoption record
is also absent. The sequence-47 adoption record remains absent, and the
sequence-46 record `adoption/261111154448.0.0.json` is unchanged. About orders
50, 49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37 through 26, then legacy;
all previous entries retain their original content. Earlier preparation
sections record their reservation-time state.

- Release 50: on phones the collapsed New York market state gets its own quiet line; Results rejects duplicate daily summaries for the same date and keeps the last good payload through restart; inbox posting fails closed when its token secret cannot be read. Contract revision 11 only rejects more, so its contract-set digest changes to `43bb2a6290c57382ad7c73f45325e2e85b87474da0258947e01b8ca227b32f2f`; JOED-149 participants re-vendoring revision 11 target that digest.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID, but the complete contract set changes from
`c266b39e33e6e15be491263b0ca3575598dd264da3e1a9f6d5a147fc9f1bd49b` to
`43bb2a6290c57382ad7c73f45325e2e85b87474da0258947e01b8ca227b32f2f` because
`uniqueDay` tightens Results validation. The revision and schema IDs do not
change, and the new rule only rejects more. Participants re-vendoring revision
11 under JOED-149 target the new digest. This coordinate leaves the integrated
contract bytes unchanged.

Before deployment, verify that the live stored Results on csb0 contains no
duplicate dates: after restart, a stored duplicate would be marked invalid.
Reseal the integrated runtime closure once; preserve historical artifacts and
the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 51 candidate

Reserve `261209215452.0.0` at `2026-12-09T21:54:52Z` as `inspr-calver-3`, stable sequence 51,
for JOED-206, already merged to `main` by integration PR #177 (head `8a161cb`,
main merge `7e6974a`): #174 (head `35a26287`) keeps signed-out labels from
disturbing board grid placement; separates panel and price health from each
row's Today's-result precision in Positions and Kept holdings, so healthy
closed sections stay quiet; shows short quantities without a duplicate minus;
removes producer valuation sentences from History › Desk changes and renders
v2 issue codes in the board's reason words; and preserves the spaces in the
whole-account base-currency chip.

No release ticket is recorded for release 51. `release/preparation.json` keeps
the `ticket` field as `null` instead of borrowing JOED-206, which belongs only
to feature PR #174, or inventing a release ticket.

Previous and last deployed release are sequence 50 (`261209142652.0.0`), main
`31a75e1e880eea4061e47f48260efcbf20d9fcfb` (PR #176), live on csb0 since
19:22 Europe/Vienna on 2026-12-09 with `/joe/healthz` verified. No adoption
record for sequence 50 is available in this repository, so none is
reconstructed. The sequence-49, sequence-48 and sequence-47 adoption records
are also absent, and the sequence-46 record
`adoption/261111154448.0.0.json` is unchanged. About orders 51, 50, 49, 48,
47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37 through 26, then legacy; all
previous entries retain their original content. Earlier preparation sections
record their reservation-time state.

- Release 51: signed-out section labels no longer shift board grids; Positions and Kept holdings separate shared price health from row-level Today's-result precision, keep healthy closed summaries quiet, and show short quantities without a duplicate minus; Desk changes omit producer valuation sentences and render v2 reason codes in the board's words; the whole-account base-currency chip keeps its spaces. The contract set is unchanged.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID, and the complete contract set remains
`43bb2a6290c57382ad7c73f45325e2e85b87474da0258947e01b8ca227b32f2f`.
This coordinate leaves `release/contracts.json`, `contracts/manifest.json` and
all contract bytes unchanged. Reseal the integrated runtime closure once;
preserve historical artifacts and the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 52 candidate

Reserve `261210192410.0.0` at `2026-12-10T19:24:10Z` as `inspr-calver-3`, stable sequence 52,
for three changes already merged to `main` by integration PR #182 (head
`7e74138`, main merge `d896281`): #179 (JOED-207; head `6c560f9`) gives every
phone position row's right-hand Open result figure a visible label and one
complete accessible name while keeping tablet and desktop presentation
unchanged; #180 (head `f51287a`) parses the validated Settings account start
directly into exact 10^-8 EUR units and reuses that basis for both the Since
start comparison and its label; and #181 (head `4dbd16e`) treats authenticated
disconnects and body-read transport errors as ephemeral, preserving last-good
feed health and rejection storage while complete oversized, malformed and
contract-invalid payloads remain durable rejections.

No release ticket is recorded for release 52. `release/preparation.json` keeps
the `ticket` field as `null` instead of borrowing JOED-207, which belongs only
to feature PR #179, or inventing a release ticket.

Previous and last deployed release are sequence 51 (`261209215452.0.0`), main
`bbcc4c01abe95b4431accc02b648a9c517c2251a` (PR #178), live on csb0 since
04:31 Europe/Vienna on 2026-12-10 with `/joe/healthz` verified. No adoption
record for sequence 51 is available in this repository, so none is
reconstructed. The sequence-50, sequence-49, sequence-48 and sequence-47
adoption records are also absent, and the sequence-46 record
`adoption/261111154448.0.0.json` is unchanged. About orders 52, 51, 50, 49,
48, 47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37 through 26, then legacy; all
previous entries retain their original content. Earlier preparation sections
record their reservation-time state.

- Release 52: phone position rows name their Open result figure; Settings account starts keep every safely representable cent exact in the Since start comparison and basis; aborted authenticated inbox uploads leave last-good feed health and rejection storage unchanged, while complete invalid payloads remain durable rejections. The contract set is unchanged.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID, and the complete contract set remains
`43bb2a6290c57382ad7c73f45325e2e85b87474da0258947e01b8ca227b32f2f`.
This coordinate leaves `release/contracts.json`, `contracts/manifest.json` and
all contract bytes unchanged. Reseal the integrated runtime closure once;
preserve historical artifacts and the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 53 candidate

Reserve `261211103635.0.0` at `2026-12-11T10:36:35Z` as `inspr-calver-3`, stable sequence 53,
for three changes already merged to `main` by integration PR #188 (head
`08063d7`, main merge `1af0bcb`): #185 (head `31c4573`) adds a test-only
plain-Node loader that maps the board Settings browser contract URL to the real
repository contract entry point before importing the production Settings
modules and reuses the fresh-page session fixture, without changing production,
browser or server behavior; #186 (head `4b7b656`) treats every declared History
money field, including `openPnl`, as meaningful, so a row whose only number is
Open result starts its bookkeeping basis while an all-null row remains unknown
and Results cuts at the actual boundary; and #187 (#184; head `9df84dc`)
validates completed data and Results inbox bodies as well-formed UTF-8 before
JSON decoding, durably rejects malformed bytes as `400 contract_invalid`, and
preserves the exact last-good snapshots and receipts through restart.

No release ticket is recorded for release 53. `release/preparation.json` keeps
the `ticket` field as `null` instead of borrowing #184, which belongs only to
feature PR #187, or inventing a release ticket.

Previous and last deployed release are sequence 52 (`261210192410.0.0`), main
`eaa009059bd8d42cbcb8e89bfd49f8a55c1df3a2` (PR #183), live on csb0 since
01:23 Europe/Vienna on 2026-12-11 with `/joe/healthz` verified. No adoption
record for sequence 52 is available in this repository, so none is
reconstructed. The sequence-51, sequence-50, sequence-49, sequence-48 and
sequence-47 adoption records are also absent, and the sequence-46 record
`adoption/261111154448.0.0.json` is unchanged. About orders 53, 52, 51, 50,
49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37 through 26, then legacy;
all previous entries retain their original content. Earlier preparation
sections record their reservation-time state.

- Release 53: the real board Settings modules now run under plain Node in the test suite (test-only; board behavior is unchanged); History treats a row whose only number is Open result as the start of its bookkeeping basis, so Results cuts at the actual boundary; malformed UTF-8 bytes on the data and Results inboxes are durably rejected without replacing the exact last-good snapshots. The contract set is unchanged.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID, and the complete contract set remains
`43bb2a6290c57382ad7c73f45325e2e85b87474da0258947e01b8ca227b32f2f`.
This coordinate leaves `release/contracts.json`, `contracts/manifest.json` and
all contract bytes unchanged. Reseal the integrated runtime closure once;
preserve historical artifacts and the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 54 candidate

Reserve `261212040337.0.0` at `2026-12-12T04:03:37Z` as `inspr-calver-3`, stable sequence 54,
for changes merged to `main` by integration PR #193 (head `25ce6c8`, main
merge `fe58882`), whose octopus merge `e3670e7` preserves the approved feature
heads: #190 (head `4b29368`) keeps the six newest Settings About releases in
view and puts the complete older history in a native disclosure with pointer
and keyboard behavior; #191 (head `20a83e4`) requires a contract-valid shared
`valueReceivedAt` instant before deriving the Today starting-money baseline,
so cells without receipt identity produce no percentage; and #192 (head
`a1b8841`) records exact per-desk History observations in an independent daily
close ledger and projects them into Results without carrying or estimating
money for an unobserved Vienna date. Integration also scoped a document stub to
the About-history test and resealed the integrated runtime closure.

PR #193 was merged before its browser check finished and left two browser gates
failing on `main`. Follow-up PR #194 (head `08e40ee`, main merge `327fb68`)
removes closed older-release rows from layout so Chromium text ranges cannot
overlap the About introduction, makes manual `refresh()` wait for its pending
render frame before resolving, and reseals those two runtime assets without
changing a browser tolerance or contract.

No release ticket is recorded for release 54. `release/preparation.json` keeps
the `ticket` field as `null` instead of treating a feature, integration or fix
PR number as a release ticket or inventing one.

Previous and last deployed release are sequence 53 (`261211103635.0.0`), main
`eaabf7e546d7922ddf21f252b9e718a5b95b7a0b` (PR #189), live on csb0 since
15:51 Europe/Vienna on 2026-12-11 with `/joe/healthz` verified. No adoption
record for sequence 53 is available in this repository, so none is
reconstructed. The sequence-52, sequence-51, sequence-50, sequence-49,
sequence-48 and sequence-47 adoption records are also absent, and the
sequence-46 record `adoption/261111154448.0.0.json` is unchanged. About orders
54, 53, 52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37
through 26, then legacy; all previous entries retain their original content.
Earlier preparation sections record their reservation-time state.

- Release 54: Settings keeps the six newest About releases visible and puts older history in a collapsible disclosure; Today percentage now requires a valid shared receipt instant for its starting cells; an exact per-desk close ledger lets Results use observed daily closes when producer summaries omit them without carrying money across unobserved days. Follow-up #194 removes closed older-release rows from layout and makes manual refresh wait for its pending render, preserving the Settings-overlap and period-hint browser gates. The contract set is unchanged.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID, and the complete contract set remains
`43bb2a6290c57382ad7c73f45325e2e85b87474da0258947e01b8ca227b32f2f`.
This coordinate leaves `release/contracts.json`, `contracts/manifest.json` and
all contract bytes unchanged. Reseal the integrated runtime closure once;
preserve historical artifacts and the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 55 candidate

Reserve `261212190328.0.0` at `2026-12-12T19:03:28Z` as `inspr-calver-3`, stable sequence 55,
for changes merged to `main` by integration PR #199 (head `8425b17`, main
merge `e39392d`), whose octopus merge `a88a1b2` preserves the approved feature
heads: #196 (JOED-208; head `4ec91d7`) keeps reasons for refused fleet-setting
changes at their fields and in the edit bar until they are fixed; #197 (head
`4c88b5b`) makes Account tooltips report an instant strictly inside a skipped
or nonconsecutive-day history gap as unrecorded while retaining the exact gap
edges; and #198 (head `e0b7fe7`) keeps every non-null executor close for a
finished Vienna day, using the board's last exact observation only for an
omitted or null close. The open Vienna day remains tied to current snapshot
equity.

Integration restored release 54's historical wording, kept #198's current
source-authority documentation, aligned the History comment and Results test
helper, and added coverage for a supplied zero close and Account gap branches.
It resealed the six changed runtime files once at `8425b17` before PR #199
merged to `main`.

No release ticket is recorded for release 55. `release/preparation.json` keeps
the `ticket` field as `null` instead of treating JOED-208 or a feature or
integration PR number as a release ticket or inventing one.

Previous and last deployed release are sequence 54 (`261212040337.0.0`), main
`3d28755b7229e59a3e47fa980160fc4f4947aa23` (PR #195), live on csb0 since
07:30 Europe/Vienna on 2026-12-12 with `/joe/healthz` verified. No adoption
record for sequence 54 is available in this repository, so none is
reconstructed. The sequence-53, sequence-52, sequence-51, sequence-50,
sequence-49, sequence-48 and sequence-47 adoption records are also absent, and
the sequence-46 record `adoption/261111154448.0.0.json` is unchanged. About
orders 55, 54, 53, 52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39,
38, 37 through 26, then legacy; all previous entries retain their original
content. Earlier preparation sections record their reservation-time state.

- Release 55: Settings (#196) keeps reasons for refused fleet-setting changes at their fields until fixed; Account (#197) tooltips no longer borrow a recorded close from inside a visible history gap; Results (#198) keeps the executor's own daily close for every finished day and uses the board's last exact observation only where none was supplied. This corrects release 54's note: release 54 (#192) also replaced supplied producer daily closes that differed from the board's last exact observation although its note mentioned only omitted ones. The contract set is unchanged.

Contract revision 11 remains accepted beside revision 10 under the same schema
ID, and the complete contract set remains
`43bb2a6290c57382ad7c73f45325e2e85b87474da0258947e01b8ca227b32f2f`.
This coordinate leaves `release/contracts.json`, `contracts/manifest.json` and
all contract bytes unchanged. Reseal the integrated runtime closure once;
preserve historical artifacts and the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 56 candidate

Reserve `261213080134.0.0` at `2026-12-13T08:01:34Z` as `inspr-calver-3`, stable sequence 56,
for changes merged to `main` by integration PR #204 (head `f5b85f1`, main
merge `cb197af`), whose octopus merge `47e6437` preserves the approved feature
heads: #201 (head `d675930`) makes an Account hover strictly after the last
observation report no recorded value when it lies inside the visible trailing
observation-to-now hatch while keeping the exact endpoint readable; #202 (head
`9241117`) reports a valid unrejected static Fleet Config revision as `current`
with its real age rather than `fresh`; and #203 (head `3b9a332`) uses the names
shown on the Settings page in its change log and send messages while retaining
exact keys where needed.

Integration resolved three browser-P5 conflict hunks while retaining both the
Fleet Config state/source-fact assertions and the Settings wording assertions.
It advanced the contract manifest to revision 12 and resealed the nine changed
runtime files once at `f5b85f1` before PR #204 merged to `main`.

No release ticket is recorded for release 56. `release/preparation.json` keeps
the `ticket` field as `null` instead of treating a feature or integration PR
number as a release ticket or inventing one.

Previous and last deployed release are sequence 55 (`261212190328.0.0`), main
`673f12273c5903b146b4f0cbd9d1226dfa9607e6` (PR #200), live on csb0 since
04:44 Europe/Vienna on 2026-12-13 with `/joe/healthz` verified. No adoption
record for sequence 55 is available in this repository, so none is
reconstructed. The sequence-54, sequence-53, sequence-52, sequence-51,
sequence-50, sequence-49, sequence-48 and sequence-47 adoption records are
also absent, and the sequence-46 record
`adoption/261111154448.0.0.json` is unchanged. About orders 56, 55, 54, 53,
52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37 through 26,
then legacy; all previous entries retain their original content. Earlier
preparation sections record their reservation-time state.

- Release 56: Account (#201) tooltips no longer show the last recorded euro value inside a visible trailing no-data interval after recording stops; Fleet Config (#202) reports a valid unrejected static revision as current with its real age instead of calling it fresh; Settings (#203) uses the page's setting names in the change log and send messages. The contract set changes to revision 12: Fleet Config healthz adds the state current, and external smoke checks must accept current.

Contract-set revision 12 keeps the existing healthz v2 schema ID, adds
`current` only for Fleet Config, and retains validator compatibility with older
v2 documents that used `fresh` there. The complete contract set is
`67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.
External smoke checks must accept `current`; this release's smoke requires it
and rejects `fresh` as the live Fleet Config label. The integration already
changed the contract bytes and digest. This coordinate corrects the pusher,
executor and producer status text in `release/contracts.json` to name revision
12 consistently, without changing the required digest or contract bytes, then
reseals the runtime closure once. Preserve historical artifacts and the legacy
anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 57 candidate

Reserve `261213152118.0.0` at `2026-12-13T15:21:18Z` as `inspr-calver-3`, stable sequence 57,
for changes merged to `main` by integration PR #209 (head `10fc691`, main
merge `6dd2008`), whose octopus merge `393602b` preserves the approved feature
heads: #206 (head `ef4425a`) keeps a fleet-settings draft when a newer version
is saved, names that version, marks same-setting conflicts, persists those
marks through Save draft and requires review again; #207 (head `26d304d`)
labels repeated Vienna fallback-hour Results times with CEST or CET so the two
real instants stay distinct; and #208 (head `b2a21e7`) keeps an
already-committed normalized Fleet Config available and enforced while a
stranded audit write remains pending for retry and can finalize after the audit
path recovers.

Integration needed no textual conflict resolution. It retained both Settings
and Fleet recovery documentation, applied #207's descriptive Results gate-plan
name correction without changing a gate, and resealed the six changed runtime
files once at `10fc691` before PR #209 merged to `main`.

No release ticket is recorded for release 57. `release/preparation.json` keeps
the `ticket` field as `null` instead of treating a feature or integration PR
number as a release ticket or inventing one.

Previous and last deployed release are sequence 56 (`261213080134.0.0`), main
`fe130b4f09235cd5dec0c52f57f1b4b20f945022` (PR #205), live on csb0 since
11:28 Europe/Vienna on 2026-12-13 with `/joe/healthz` verified. No adoption
record for sequence 56 is available in this repository, so none is
reconstructed. The sequence-55, sequence-54, sequence-53, sequence-52,
sequence-51, sequence-50, sequence-49, sequence-48 and sequence-47 adoption
records are also absent, and the sequence-46 record
`adoption/261111154448.0.0.json` is unchanged. About orders 57, 56, 55, 54,
53, 52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37 through
26, then legacy; all previous entries retain their original content. Earlier
preparation sections record their reservation-time state.

- Release 57: Settings (#206) keeps a fleet-settings draft when a newer version is saved, names that version, marks same-setting conflicts and requires review again; saved release-56 drafts are migrated when possible or retained with an explanation. Results (#207) labels repeated Vienna fallback-hour times with CEST or CET so the two real instants stay distinct. Fleet Config (#208) keeps an already-committed normalized config available and enforced while a stranded audit write remains pending for retry and can later finalize. The contract set is unchanged.

Contract-set revision 12 and the complete contract-set digest remain
`67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.
This coordinate leaves `release/contracts.json`, `contracts/manifest.json` and
all contract bytes unchanged. Reseal the integrated runtime closure once;
preserve historical artifacts and the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 58 candidate

Reserve `261213220421.0.0` at `2026-12-13T22:04:21Z` as `inspr-calver-3`, stable sequence 58,
for changes merged to `main` by integration PR #214 (head `ef9517c`, main
merge `747c009`), whose octopus merge `dc2ac14` preserves the approved feature
heads: #211 (head `57f15c4`) labels repeated Vienna fallback-hour timestamps
across Account and History with CEST or CET while keeping the longer fallback
axis labels clear; #212 (head `e2d3179`) validates the complete stored Fleet
Config action log before serving or appending, so bounded-ring truncation
cannot silently erase invalid evidence; and #213 (head `64d2343`) says whether
the current Settings draft is saved in this browser and asks before leaving
with changes that are neither saved nor sent.

Integration needed no textual conflict resolution. README was the only
overlapping path and auto-merged while retaining both the Fleet action-log
validation and Settings saved-draft documentation. Integration resealed the
six changed runtime files once at `ef9517c` before PR #214 merged to `main`.

No release ticket is recorded for release 58. `release/preparation.json` keeps
the `ticket` field as `null` instead of treating a feature or integration PR
number as a release ticket or inventing one.

Previous and last deployed release are sequence 57 (`261213152118.0.0`), main
`f3e13b4d7c34a715dd5e5200a73e80f647c9dd35` (PR #210), live on csb0 since
18:45 Europe/Vienna on 2026-12-13 with `/joe/healthz` verified. No adoption
record for sequence 57 is available in this repository, so none is
reconstructed. The sequence-56, sequence-55, sequence-54, sequence-53,
sequence-52, sequence-51, sequence-50, sequence-49, sequence-48 and sequence-47
adoption records are also absent, and the sequence-46 record
`adoption/261111154448.0.0.json` is unchanged. About orders 58, 57, 56, 55,
54, 53, 52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37
through 26, then legacy; all previous entries retain their original content.
Earlier preparation sections record their reservation-time state.

- Release 58: Account and History (#211) label repeated Vienna fallback-hour timestamps with CEST or CET across tooltips, axes, accessibility, comparisons and event text, while fallback-day axis labels stay clear. Fleet audit (#212) rejects an invalid complete stored action log before serving or bounded-ring truncation, so propagation cannot silently erase its evidence. Settings (#213) says whether the current draft is saved in this browser and asks before a reload, close or navigation loses changes that are neither saved nor sent. The contract set is unchanged.

Contract-set revision 12 and the complete contract-set digest remain
`67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.
This coordinate leaves `release/contracts.json`, `contracts/manifest.json` and
all contract bytes unchanged. Reseal the integrated runtime closure once;
preserve historical artifacts and the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 59 candidate

Reserve `261214071025.0.0` at `2026-12-14T07:10:25Z` as `inspr-calver-3`, stable sequence 59,
for changes merged to `main` by integration PR #219 (head `97aeca5`, main
merge `802a493`), whose octopus merge `fa8f9b7` preserves the approved feature
heads: #216 (head `0056d01`) moves keyboard focus to a Settings destination
heading when its section link or Desk's "set in Settings" link opens the section,
so the next Tab continues there; #217 (head `1f8a953`) returns the existing 413
for a declared `Content-Length` above the route limit before waiting for the body,
while the request is drained and chunked writes remain bounded as bytes arrive;
and #218 (head `de87968`) dates snapped observed History values at their
observation instant so the tooltip timestamp, crosshair and values agree, while
all-estimated gaps retain their interpolated pointer time.

Integration needed no textual conflict resolution. README was the only
overlapping path and auto-merged while retaining both the Settings focus
documentation and the declared-length upload rejection. #218 was path-disjoint.
Integration resealed the four changed runtime files once at `97aeca5` before PR
#219 merged to `main`.

No release ticket is recorded for release 59. `release/preparation.json` keeps
the `ticket` field as `null` instead of treating a feature or integration PR
number as a release ticket or inventing one.

Previous and last deployed release are sequence 58 (`261213220421.0.0`), main
`269c18f8425a83c783ed2e2ab289e90ab5ca0ebb` (PR #215), live on csb0 since
03:21 Europe/Vienna on 2026-12-14 with `/joe/healthz` verified. No adoption
record for sequence 58 is available in this repository, so none is
reconstructed. The sequence-57, sequence-56, sequence-55, sequence-54,
sequence-53, sequence-52, sequence-51, sequence-50, sequence-49, sequence-48
and sequence-47 adoption records are also absent, and the sequence-46 record
`adoption/261111154448.0.0.json` is unchanged. About orders 59, 58, 57, 56,
55, 54, 53, 52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42, 41, 40, 39, 38,
37 through 26, then legacy; all previous entries retain their original content.
Earlier preparation sections record their reservation-time state.

- Release 59: Settings (#216) moves keyboard focus to the destination heading when a section link or Desk's "set in Settings" link opens a section, so the next Tab continues there. Inbox writes (#217) reject an over-limit declared Content-Length with 413 before waiting for the body, while chunked writes remain bounded as bytes arrive. History (#218) dates snapped observed values at their observation instant so the tooltip timestamp, crosshair and values agree; all-estimated gaps keep their interpolated pointer time. The contract set is unchanged.

Contract-set revision 12 and the complete contract-set digest remain
`67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.
This coordinate leaves `release/contracts.json`, `contracts/manifest.json` and
all contract bytes unchanged. Reseal the integrated runtime closure once;
preserve historical artifacts and the legacy anchor.

The approved presentation source `01b3080948c21899cbbacbfa3447da6799af1b56`
is retained; the complete offline bundle remains active in footer/About.
This local candidate grants no publication or deployment approval. The
coordinator owns the cross-family gate, publication and live verification.

## Release 60 candidate

Reserved `261215112047.0.0` at `2026-12-15T11:20:47Z` using `inspr-calver-3`, stable sequence 60.
The release ticket is `null`. The base is `ad62662dcb89420c4c4f82cdf8da7831e70c0cd6`.

- #221 Keep Results feed health intact on exact retries after Vienna midnight (`0d4e531e65548392da5692316e3acefbf6d0e1cf`)
- #224 CI: shard browser tests and skip them for server-only changes (`27513626291ec304db75d4b7c107807d2d00bf5a`)
- #225 CI: revert browser sharding, keep server-only skip (`f6f5cea39ac9b805ee463da6b02806225121bef6`)
- #222 Results: end the Day chart at the finished day’s exact close (`44920f4340097963eeb77e117526da74e33a3a47`)
- #223 Settings: keep keyboard focus visible in long change reviews (`f05df7ccb3fcdffaa1170b069009fcb708f8880b`)
- #226 Account: keep the range change and chart on the headline snapshot (`9d53f25fcca6073188f6fb5f585896c704f6f705`)
- #227 Keep History tooltips and crosshairs inside the visible window (`24a8a451fd91c2781184fef4f48e77a281d6e5a9`)
- #228 Desk and Settings: stop showing board receipt ages as broker checks (`b95f9691758c667a56c63b8fa6c7220063dbd631`)
- #229 Withhold account balances observed after snapshot generation (`953e5da7288f4ca8204f91a30e4fa14a86aa1fe9`)

Sequence 59 (`261214071025.0.0`) was published on `main` at `c239d26f1aeba2c77c823d0196af254fa8b156df` by PR #220 and live on csb0 since 2026-12-15 09:59 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 60: Keep Results feed health intact on exact retries after Vienna midnight (#221). CI: shard browser tests and skip them for server-only changes (#224). CI: revert browser sharding, keep server-only skip (#225). Results: end the Day chart at the finished day’s exact close (#222). Settings: keep keyboard focus visible in long change reviews (#223). Account: keep the range change and chart on the headline snapshot (#226). Keep History tooltips and crosshairs inside the visible window (#227). Desk and Settings: stop showing board receipt ages as broker checks (#228). Withhold account balances observed after snapshot generation (#229). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 61 candidate

Reserved `261215163345.0.0` at `2026-12-15T16:33:45Z` using `inspr-calver-3`, stable sequence 61.
The release ticket is `null`. The base is `6c24386740544d3733815965f01c3b0a94e21a4a`.

- #234 JoeDesk UX a: header freshness pill and Desk caveats (`cd1bf1f0d645efb8abeaf5c2208abde8730e79fe`)
- #233 JoeDesk UX b: Settings and System split (`8b8514e29d3e366c0b72e29f3cb2bbddf3473258`)
- #232 JoeDesk UX c: Results tiles and phone collapsed cards (`1a6945322c98e8e61f60ec9f92b1a2e9969fe5b5`)
- #231 JoeDesk UX d: phone first screen: Today and desks first (`f9fd87c7c7a54ffca6b8d34875ca7ba37c80fb54`)

Sequence 60 (`261215112047.0.0`) was published on `main` at `e1d909ffd1021edde76a87b4469d2819785056e6` by PR #235 and live on csb0 since 2026-12-15 15:52 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 61: JoeDesk UX a: header freshness pill and Desk caveats (#234). JoeDesk UX b: Settings and System split (#233). JoeDesk UX c: Results tiles and phone collapsed cards (#232). JoeDesk UX d: phone first screen: Today and desks first (#231). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 62 candidate

Reserved `261216032215.0.0` at `2026-12-16T03:22:15Z` using `inspr-calver-3`, stable sequence 62.
The release ticket is `null`. The base is `db9ec872d98316a8492ef1318ac2ea362c1f7f51`.

- #238 JoeDesk UX r62-b: Results: Trades tile instead of repeated Result (`cc5c0a6e5c7ec04186b1531181868fadc9632a42`)
- #239 JoeDesk UX r62-a: Desk polish: info popover, tap targets, empty space (`bc433285ce9c94ce651e70d721669707a4b2fd24`)
- #240 JoeDesk UX r62-c: Settings: section list follows scroll (`9506da06d21c99f1a5b27f7f4ed4a2138dc23fa7`)

Sequence 61 (`261215163345.0.0`) was published on `main` at `1a03bd43b1dfa66742605f69ad83fc3a392cd85e` by PR #237 and live on csb0 since 2026-12-15 19:15 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 62: JoeDesk UX r62-b: Results: Trades tile instead of repeated Result (#238). JoeDesk UX r62-a: Desk polish: info popover, tap targets, empty space (#239). JoeDesk UX r62-c: Settings: section list follows scroll (#240). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 63 candidate

Reserved `261216102805.0.0` at `2026-12-16T10:28:05Z` using `inspr-calver-3`, stable sequence 63.
The release ticket is `null`. The base is `8d86ea96b1e5d474e0518d82d705c51d3c47d257`.

- #242 JoeDesk UX r63-a: Results absorbs History (Curve), Desk · Results nav (`66c630079f21244ee43a4d3001585d1656c86a24`)
- #244 JoeDesk UX r63-b: Desk home order and scope lines (`a8b4a0ecbb046a81cca763c499d8226d546f2ffc`)

Sequence 62 (`261216032215.0.0`) was published on `main` at `c1656e34516fec74e56bb6a935d97bfc3d2542ea` by PR #243 and live on csb0 since 2026-12-16 07:21 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 63: JoeDesk UX r63-a: Results absorbs History (Curve), Desk · Results nav (#242). JoeDesk UX r63-b: Desk home order and scope lines (#244). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 64 candidate

Reserved `261216172247.0.0` at `2026-12-16T17:22:47Z` using `inspr-calver-3`, stable sequence 64.
The release ticket is `null`. The base is `31d34fbe3203895d7572a905aba8e8063791cab8`.

- #247 r64: UX polish (Tick r63 L1 + remaining P-items) (`84fe408eba0edf64038959f870219bbd03b747b1`)

Sequence 63 (`261216102805.0.0`) was published on `main` at `5b0f5ca9e4a3c982890a8e7b84ae39563b594b8b` by PR #246 and live on csb0 since 2026-12-16 14:23 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 64: r64: UX polish (Tick r63 L1 + remaining P-items) (#247). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 65 candidate

Reserved `261217032824.0.0` at `2026-12-17T03:28:24Z` using `inspr-calver-3`, stable sequence 65.
The release ticket is `null`. The base is `61970d223c917ccb20abf047488d1104863fc596`.

- #249 Withhold incomplete desk totals and correct feed ages and Account History headers (`42f9c4c78a6ce1304ccffbc9d8b87b07c5207396`)

Sequence 64 (`261216172247.0.0`) was published on `main` at `3d5448ce41b933767939da410408754896c93ec3` by PR #248 and live on csb0 since 2026-12-16 20:26 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 65: Withhold incomplete desk totals and correct feed ages and Account History headers (#249). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 66 candidate

Reserved `261217102040.0.0` at `2026-12-17T10:20:40Z` using `inspr-calver-3`, stable sequence 66.
The release ticket is `null`. The base is `ec4d1561f3c9e7ad8fb9910e74a734de99eb5ca7`.

- #251 Explain incomplete desk totals and surface rollback and Account History failures (`a0e08aa3de80194c1c9e236a197818a07ad8a2c5`)
- #253 Speed up browser CI with CPU-limited parallel groups and exact DOM reuse (`438dd5f05c571cead198fa7899ebe986b4c83176`)
- #252 Speed up package tests, OCI builds and release-set verification (`a7216363ef95da9e0d5eafc4385f792b5fd605e5`)

Sequence 65 (`261217032824.0.0`) was published on `main` at `3cb755c6f25e4ffbb6aebd81f80ccff776f76c12` by PR #250 and live on csb0 since 2026-12-17 06:33 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 66: Explain incomplete desk totals and surface rollback and Account History failures (#251). Speed up browser CI with CPU-limited parallel groups and exact DOM reuse (#253). Speed up package tests, OCI builds and release-set verification (#252). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 67 candidate

Reserved `261217135658.0.0` at `2026-12-17T13:56:58Z` using `inspr-calver-3`, stable sequence 67.
The release ticket is `null`. The base is `be3dcaf5ca2bcd8e68723fb5ce1b6e7c9700e032`.

- #254 Show each desk’s latest paper trades and after-fee outcomes (`b81f9eee990a693cbab951e61b83428d966d7e09`)

Sequence 66 (`261217102040.0.0`) was published on `main` at `b1841d3dfe75df4e3d55aa9152c59ec4fd785881` by PR #255 and live on csb0 since 2026-12-17 13:44 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 67: Show each desk’s latest paper trades and after-fee outcomes (#254). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 68 candidate

Reserved `261217172825.0.0` at `2026-12-17T17:28:25Z` using `inspr-calver-3`, stable sequence 68.
The release ticket is `null`. The base is `b1336e97426ed42f960573e94377cb9132bb3f96`.

- #257 Show what happened and what to check next on each paper desk (`047d0ebebe0359cb4b8e03024429f54bedcd5d14`)

Sequence 67 (`261217135658.0.0`) was published on `main` at `1550507c164ca99a440e2cc4e3533e27b1ec9c5b` by PR #256 and live on csb0 since 2026-12-17 17:37 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 68: Show what happened and what to check next on each paper desk (#257). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 69 candidate

Reserved `261217222823.0.0` at `2026-12-17T22:28:23Z` using `inspr-calver-3`, stable sequence 69.
The release ticket is `null`. The base is `02281b09cd868116cb410edb4c77491ec3e74b3a`.

- #259 Show elapsed time and gaps in Desk sparklines (`c11044007492fa531be0ddcc2132f5273692b492`)

Sequence 68 (`261217172825.0.0`) was published on `main` at `33f9cb2764e2f9bd1b99d87631978d1aef41c0a5` by PR #258 and live on csb0 since 2026-12-17 23:26 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 69: Show elapsed time and gaps in Desk sparklines (#259). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 70 candidate

Reserved `261218031828.0.0` at `2026-12-18T03:18:28Z` using `inspr-calver-3`, stable sequence 70.
The release ticket is `null`. The base is `94a86bd3a18dff9ab9423f155439dc211a1fe354`.

- #261 Compare today’s closed paper trades with the week on each desk (`9d561745fec1a2e30b823b295d910edf726116fc`)

Sequence 69 (`261217222823.0.0`) was published on `main` at `6f65926c77f388f6ef50ec1af616190f30a96ea7` by PR #260 and live on csb0 since 2026-12-18 02:30 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 70: Compare today’s closed paper trades with the week on each desk (#261). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 71 candidate

Reserved `261218074104.0.0` at `2026-12-18T07:41:04Z` using `inspr-calver-3`, stable sequence 71.
The release ticket is `null`. The base is `9c81626e6198592433eca6fd275ef577d317e58f`.

- #262 Speed up browser CI with parallel signed-out widths under one lock (`1cb3c52b488e2a65e6edd236133de19e91cf9341`)
- #264 Show gross, fees and net by symbol in paper Results (`8df97258bb71cc27bf2e7a32a4f10e9130b06be1`)

Sequence 70 (`261218031828.0.0`) was published on `main` at `d9ec3f785fa990e9c7c4dc9bb1f46fdce5189412` by PR #263 and live on csb0 since 2026-12-18 06:54 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 71: Speed up browser CI with parallel signed-out widths under one lock (#262). Show gross, fees and net by symbol in paper Results (#264). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 72 candidate

Reserved `261218113405.0.0` at `2026-12-18T11:34:05Z` using `inspr-calver-3`, stable sequence 72.
The release ticket is `null`. The base is `f7bc31d628f271e4708f2cff2b8c30f17e5ab177`.

- #266 Stabilize the History pinch check and speed up functional PNG captures (`c27345d6d04c19aad222aba7af51571c00788ab5`)
- #269 Show highs, lows and the biggest drop in the visible Account window (`5f79a7c70ca655e4e465d142d4fdd1f439c79765`)

Sequence 71 (`261218074104.0.0`) was published on `main` at `7f8cdf166a733c5177bca97eee896cae9dafa0c2` by PR #267 and live on csb0 since 2026-12-18 10:34 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 72: Stabilize the History pinch check and speed up functional PNG captures (#266). Show highs, lows and the biggest drop in the visible Account window (#269). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 73 candidate

Reserved `261218154345.0.0` at `2026-12-18T15:43:45Z` using `inspr-calver-3`, stable sequence 73.
The release ticket is `null`. The base is `d0610c7757e79bd98a69aa018313e98c629704df`.

- #273 Cut signed-out PR browser time by 16.5% with a third browser slot (`9dd727bd56907fc5a4779a855e9ab2c4cf809410`)
- #265 Show maximum drawdown and recovery for the visible History window (`5b7beada9700d92c517501296087b2bc567c5e60`)
- #268 Show a Trade profile for the selected Results period and desks (`692c6cfe9db5bed0625882b595e2a820513a3985`)
- #270 Show open paper exposure and concentration in Desk positions (`d2817cba2a170b38e9d2c040118a4c8183d8ad00`)
- #271 Show feed and broker freshness in Settings (`3042da06e4139d27c6c887fc0d5fe8c607ae2d93`)

Sequence 72 (`261218113405.0.0`) was published on `main` at `5100bbf1c4d9571426eeb9cd9baeb815ee305b0a` by PR #272 and live on csb0 since 2026-12-18 15:10 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 73: Cut signed-out PR browser time by 16.5% with a third browser slot (#273). Show maximum drawdown and recovery for the visible History window (#265). Show a Trade profile for the selected Results period and desks (#268). Show open paper exposure and concentration in Desk positions (#270). Show feed and broker freshness in Settings (#271). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 74 candidate

Reserved `261218211634.0.0` at `2026-12-18T21:16:34Z` using `inspr-calver-3`, stable sequence 74.
The release ticket is `null`. The base is `1a94612e8edfe903203c2fe1e86d1ed0a8a157a2`.

- #275 Cut CI preview time by 39.5% locally with parallel proxy and actor captures (`e589acbe96f3ea253e5206c88033c4663cbdb459`)
- #276 Run signed-in P6 desktop and phone checks in parallel on 4+ CPUs (`844fdb9ee8e56aac764b1947a1df9504fa0469e5`)
- #284 r78-b · Speed up the P5 Settings browser gate (`1e9edb3601d4fd320de885f4ca3485d6b94a992d`)
- #277 Show best and worst days in the visible Account window (`40ec4f982354ee8dcb12009bd963559d5d18fa1c`)
- #278 History: summarize daily moves in the visible window (`160f8080200b43ff88fd0880dbc115a4f92e729f`)
- #279 Results: summarize active trading days in Trade profile (r76-b) (`3cc761e057600cf7d185f8ea8a567758415475c5`)
- #280 r77-b · Show paper desk check-ins and runtime status in Settings (`60a24a88abb3ceade9583f69b862df96ffdb8980`)
- #281 Desk: Show unrealized P&L movers for open paper positions (`532f6b996cffa2540eecd0fbc4adf10685543bed`)

Sequence 73 (`261218154345.0.0`) was published on `main` at `27ed6957b816fae0690416de4497406472453efc` by PR #282 and live on csb0 since 2026-12-18 19:27 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 74: Cut CI preview time by 39.5% locally with parallel proxy and actor captures (#275). Run signed-in P6 desktop and phone checks in parallel on 4+ CPUs (#276). r78-b · Speed up the P5 Settings browser gate (#284). Show best and worst days in the visible Account window (#277). History: summarize daily moves in the visible window (#278). Results: summarize active trading days in Trade profile (r76-b) (#279). r77-b · Show paper desk check-ins and runtime status in Settings (#280). Desk: Show unrealized P&L movers for open paper positions (#281). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 75 candidate

Reserved `261219032050.0.0` at `2026-12-19T03:20:50Z` using `inspr-calver-3`, stable sequence 75.
The release ticket is `null`. The base is `589787c34133056b4cd7aeec8d98315f8b771efc`.

- #285 r78-a · Speed up the P4 Results browser gate (`d98e27b3843028255486c0333bd6a7688c2f2302`)
- #286 r79-b: Speed up the package CI test suites (`6ce42f17638cde30372d05b83f59073c477e1657`)
- #287 Speed up P3 browser checks by balancing groups and reusing sweep settings (`579a075f8c0a7eba67f013fac82309a2f5f0c61d`)
- #288 Results: show top winning and losing symbols (r80-b) (`562c661d6969082706dcc9ced27f6c81ddaa94d4`)
- #290 Show Long, Short and net exposure in Desk open positions (r81-a) (`7016d485057a78b806b7222a46d01588bd180785`)
- #291 r82-b · Show up days and the current streak in the Account window (`a057de8c711e2463591bfabe10b230be4bc14ecb`)

Sequence 74 (`261218211634.0.0`) was published on `main` at `6612282f773400853e06b27904d76d9715bd8dcf` by PR #289 and live on csb0 since 2026-12-19 01:25 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 75: r78-a · Speed up the P4 Results browser gate (#285). r79-b: Speed up the package CI test suites (#286). Speed up P3 browser checks by balancing groups and reusing sweep settings (#287). Results: show top winning and losing symbols (r80-b) (#288). Show Long, Short and net exposure in Desk open positions (r81-a) (#290). r82-b · Show up days and the current streak in the Account window (#291). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 76 candidate

Reserved `261219092917.0.0` at `2026-12-19T09:29:17Z` using `inspr-calver-3`, stable sequence 76.
The release ticket is `null`. The base is `7ab84fd67fe1d9bdd47d4064e1e57eb2c3e4b01a`.

- #295 Speed up P6 browser checks and preserve all 18 screenshots (r82-a) (`d99cfd18851370b308b0835d8207d02a3ca1b37f`)
- #296 r80-a: Reduce repeated work in the signed-out browser gate (`0bdebf9f39243dc3d93721fa863874968e8f3d0e`)
- #299 r83-a: Speed up synthetic preview capture in CI (`52c1496c29ad61145b7fc13d2dabe3dbef78e25f`)
- #292 Rank desks by euro change in the visible History window (r81-b) (`7f2d2bca6cb0d7d9f4cbfd94714b7abdf27232b5`)
- #293 r83-b · Summarize feed and broker readiness in Settings (`4e081a6de7f410efffc94eb8b5cf24d2a02e2e7f`)
- #297 Results: show Long vs Short in Trade profile (r84-a) (`e064b5c032da1d6ffb3983ad5ef80ff56bf7d9c5`)
- #304 r87-a · Speed up the P5 Settings browser gate (`b7a6ffc9e3d4b6699ee5f396e8018f1609de8ed9`)
- #303 r86 · Retain paper history without age pruning, isolate desk faults and import historical observations (`805f71f9064155854e5d4c1c4b29ced410e8bf5f`)
- #300 Account · Show distance from the visible window high (r85-a) (`65daa58b64934d5a60201df2c2f903031ee540ee`)
- #301 Desk: Show the largest symbol’s share and oldest open position (r84-b) (`ab8a0cf11da850aba889e05e8e2896f7ec1762ca`)

Sequence 75 (`261219032050.0.0`) was published on `main` at `6cab98869cd0c9f8b9f272cc89887244c10142ae` by PR #298 and live on csb0 since 2026-12-19 09:35 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 76: Speed up P6 browser checks and preserve all 18 screenshots (r82-a) (#295). r80-a: Reduce repeated work in the signed-out browser gate (#296). r83-a: Speed up synthetic preview capture in CI (#299). Rank desks by euro change in the visible History window (r81-b) (#292). r83-b · Summarize feed and broker readiness in Settings (#293). Results: show Long vs Short in Trade profile (r84-a) (#297). r87-a · Speed up the P5 Settings browser gate (#304). r86 · Retain paper history without age pruning, isolate desk faults and import historical observations (#303). Account · Show distance from the visible window high (r85-a) (#300). Desk: Show the largest symbol’s share and oldest open position (r84-b) (#301). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 77 candidate

Reserved `261219152704.0.0` at `2026-12-19T15:27:04Z` using `inspr-calver-3`, stable sequence 77.
The release ticket is `null`. The base is `870f1ce6eb4d7affe34ccf96d0bc13e1b8a7c52c`.

- #305 Speed up P3 History and Desk browser checks (`f34f820b0a9877386982fcef04c519302fa47804`)
- #308 Speed up static board UI checks by removing redundant scans and copies (`05a755729338a32319d86b0f6bfbd65b1dc48067`)
- #313 r90-b · Speed up P4 Results browser checks (`55906988d7ec07fe2b02949b88f6745850c797f6`)
- #307 Results: show closed paper trades by desk in Trade profile (r88-a) (`ab1ed6123b448c5ce6cd26422fe1634fa7e7e182`)
- #310 History: show the best and worst days without reporting gaps (r89-a) (`193e0c9333fe5f53e80aaf30a6c78312926106c9`)
- #311 r89-b — Show paper history coverage in Settings (`030efdc9f60f231db36a6ed8129d68bfce55554a`)

Sequence 76 (`261219092917.0.0`) was published on `main` at `36b33b17099ed5d8803e9b2f1cce16b1fd6ccfaf` by PR #309 and live on csb0 since 2026-12-19 13:45 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 77: Speed up P3 History and Desk browser checks (#305). Speed up static board UI checks by removing redundant scans and copies (#308). r90-b · Speed up P4 Results browser checks (#313). Results: show closed paper trades by desk in Trade profile (r88-a) (#307). History: show the best and worst days without reporting gaps (r89-a) (#310). r89-b — Show paper history coverage in Settings (#311). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 78 candidate

Reserved `261220084908.0.0` at `2026-12-20T08:49:08Z` using `inspr-calver-3`, stable sequence 78.
The release ticket is `null`. The base is `b745a68cadce186cf4e3bf72e73c4ea5e49b468c`.

- #316 Speed up board fixtures and Account hero browser checks (r91-b) (`bfc8a921c98c8b2b523398ec6ebaab8441ff0e79`)
- #317 Speed up the P5 gate browser checks by 24% locally (r92-b) (`4793a3ef968b25fb32364a2eb49b0fa60dba6c67`)
- #318 Speed up phase-b browser checks by reusing settled Desk views (r92-a) (`a06dba7477e074c8eedec042a880dfb329ec3bd8`)
- #322 r94-b · Speed up P3 Desk browser sessions (`5e62a6473a74474b1aa42f60adb7cace6827fa80`)
- #312 Show average up and down days in the visible Account window (`bff83d73cd28eb9d4882eb3cf402bb8346a97966`)
- #315 Show open paper positions ahead, behind and average size by desk (r91-a) (`5b5e0a553c07624660575c75df09f6c05d93fac8`)
- #319 Show average win, average loss and current streak in Results (r93-a) (`86bd1385755493028879ffbfae58df949416cc12`)
- #320 r93-b · Show up and down days and the current streak in History (`2d8ba4b9e56eda8ac9cfb2aecf24c29cb298387c`)
- #324 r95-a · Speed up P3 header navigation browser checks (`c1ea53c5d51977b5fbe1ebc9b5d8118f5291d6e4`)
- #326 r95-b: Speed up Board and Results browser budget checks (`f22b7b3dbd44e234ef2122a60e582a84abfea9e5`)
- #327 r96-a: Speed up Chrome startup, CDP commands and page setup (`492590e5ef2bf9561d007148f1c6b50781214b04`)
- #328 r96-b: Speed up browser contract smoke and Results gate orchestration (`593a1b546372da89e5af65919556dabf9cd2431d`)
- #329 r97-b · Speed up P5 Settings browser checks (`2dd25e7e2a066c1be117e03079cbe56a9484486c`)
- #330 r97-a · Speed up P6 viewport and signed-out browser checks (`4ed0c0654435da7ab1773162915fa263fcc28829`)
- #331 CI: run release-set and docker on hosted Ubuntu (agm2 runner starvation) (`7478151473dea4c89c6817f42d3ff16426afe429`)
- #321 Settings: show closed paper trade coverage (r94-a) (`a74fca4d8e5829d46aff98fa7c5a374e093e55ec`)

Sequence 77 (`261219152704.0.0`) was published on `main` at `70492ab1b3cc822b8fdb4480ce0afc6da3d076c5` by PR #323 and live on csb0 since 2026-12-19 20:14 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 78: Speed up board fixtures and Account hero browser checks (r91-b) (#316). Speed up the P5 gate browser checks by 24% locally (r92-b) (#317). Speed up phase-b browser checks by reusing settled Desk views (r92-a) (#318). r94-b · Speed up P3 Desk browser sessions (#322). Show average up and down days in the visible Account window (#312). Show open paper positions ahead, behind and average size by desk (r91-a) (#315). Show average win, average loss and current streak in Results (r93-a) (#319). r93-b · Show up and down days and the current streak in History (#320). r95-a · Speed up P3 header navigation browser checks (#324). r95-b: Speed up Board and Results browser budget checks (#326). r96-a: Speed up Chrome startup, CDP commands and page setup (#327). r96-b: Speed up browser contract smoke and Results gate orchestration (#328). r97-b · Speed up P5 Settings browser checks (#329). r97-a · Speed up P6 viewport and signed-out browser checks (#330). CI: run release-set and docker on hosted Ubuntu (agm2 runner starvation) (#331). Settings: show closed paper trade coverage (r94-a) (#321). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 79 candidate

Reserved `261220144810.0.0` at `2026-12-20T14:48:10Z` using `inspr-calver-3`, stable sequence 79.
The release ticket is `null`. The base is `c003fcaddf7acf91d7490ffb3cf3d09fa1ec6816`.

- #333 Desk: per-desk time since last trade (r99-a) (`b1b04c0b0efc4ac7099bbfc8e0d393639b2eae89`)
- #334 Account: max drawdown over selected range (r99-b) (`7fe277a29b4df76ec79ebe20a3d384f698caac94`)

Sequence 78 (`261220084908.0.0`) was published on `main` at `cd4013fdaee8ab64b574f3c3bdd70808fe6f34f5` by PR #332 and live on csb0 since 2026-12-20 10:49 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 79: Desk: per-desk time since last trade (r99-a) (#333). Account: max drawdown over selected range (r99-b) (#334). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 80 candidate

Reserved `261221022505.0.0` at `2026-12-21T02:25:05Z` using `inspr-calver-3`, stable sequence 80.
The release ticket is `null`. The base is `5947c386719bdedba37e9710f0bd395b9629409b`.

- #336 Results: best and worst trade (r101-a) (`fa94387cb589bbb51702b25cae12539ca74d3b72`)
- #337 Desk: open positions count per desk (r101-b) (`054dad412c5afdf3d99cc05dc19114120aec2741`)
- #338 Fix JOED-173 fix3 snapshot timeout under release local checks (r103-a) (`5a39dfaa72d7f8d315e59821cc729cb8627c1726`)

Sequence 79 (`261220144810.0.0`) was published on `main` at `bf8da12d17a69aca6bc693e6330cae3202998ac0` by PR #335 and live on csb0 since 2026-12-20 17:03 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 80: Results: best and worst trade (r101-a) (#336). Desk: open positions count per desk (r101-b) (#337). Fix JOED-173 fix3 snapshot timeout under release local checks (r103-a) (#338). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 81 candidate

Reserved `261221211913.0.0` at `2026-12-21T21:19:13Z` using `inspr-calver-3`, stable sequence 81.
The release ticket is `null`. The base is `47f5f4a9302361b4d4b8cd36d18d754e3140efaf`.

- #343 Fix r78 review findings: USD average size, Results coverage window, and History streak (`d7a370fb0c8f677371a48de96246da2128529fb3`)

Sequence 80 (`261221022505.0.0`) was published on `main` at `a72f2d5b55db16683910d242cf4543e4d4e29389` by PR #339 and live on csb0 since 2026-12-21 08:20 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 81: Fix r78 review findings: USD average size, Results coverage window, and History streak (#343). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 82 candidate

Reserved `261222092530.0.0` at `2026-12-22T09:25:30Z` using `inspr-calver-3`, stable sequence 82.
The release ticket is `null`. The base is `e07cb7a880247289a05e3978a761ae9d383e7175`.

- #346 CI speed: faster ci.yml (r105-a) (`a466fb7d15165b705640461abd7919d32a6de118`)
- #347 Decision timeline in events view (r105-c) (`6c6f9b793933294a9a88cdc3b163267fbf9ff111`)

Sequence 81 (`261221211913.0.0`) was published on `main` at `fbcb306689dba84a1070d37e4cab159474e0510d` by PR #345 and live on csb0 since 2026-12-22 10:25 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 82: CI speed: faster ci.yml (r105-a) (#346). Decision timeline in events view (r105-c) (#347). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 83 candidate

Reserved `261223102446.0.0` at `2026-12-23T10:24:46Z` using `inspr-calver-3`, stable sequence 83.
The release ticket is `null`. The base is `054c38d0b97a3baa7f48d0f7745765ecabe720fc`.

- #350 Events: filter the decision timeline by desk and kind and count matching moments (`77a8377e0d6a1ed27e89c0d6e061ae2f5ea439bf`)
- #351 Speed up signed-out browser snapshots and recovery checks (`f23f81b641df10c5a92b88752c0532df47235a82`)
- #349 Stabilize history controls across state polls and delayed renders (`ea540bd78bdc58eabd434a94a46d92734aa1f8a0`)
- #352 Preserve outage edges and desk provenance across history compaction (`2e934a7c186dece4aef5f92536de1e2ce2c4d10a`)
- #353 Summarize pending settings changes and pinpoint validation errors (`9c90f8b465d68fd8e3f7b5c8df33c3f50d2b03f7`)
- #354 Speed up browser width sweeps and rebalance P3 pull request workers (`174d94eaab24d0441aa4bac7bdc76b09b881961d`)
- #355 Harden Account and History analytics across sparse and long windows (`9b1b1be0b2fe35599cbd7b0e7303c7847d7aab7b`)
- #357 Speed up the P5 Settings width sweep by overlapping resize frames and pointer checks (`ab448719478cccb2ac0095a281596d099c700972`)
- #356 Preserve backfill gap evidence and harden history storage and diagnostics (`de49895558ff3849562cae8504318b66a4b9b470`)
- #359 Overlap CI preview negatives with the full browser captures (`4e7a20a596fe5514844aad27cad7dd771b212a22`)
- #358 Harden fleet normalization, audit diagnostics and board settings validation (`18b1f4bffd9b64f3cc69ab2b2981cb9d8188ca68`)
- #360 Harden Results, performance and formatting for long, sparse histories (`f02c5bff30b2cca0582928053dafc67fdcf67e2c`)
- #362 Protect account history during recovery and harden server request handling (`c85663be1122aa278f7d158433b75226e5e42818`)
- #363 Speed up P6 phone checks and Results zone subsets (`e43db026b1e2aa5a1cf047a96dc15a983202ccc7`)
- #361 Harden client polling, worker recovery and sparse board state (`a8f67f78a1ce563c62a67ff78071a0bbf55d4282`)

Sequence 82 (`261222092530.0.0`) was published on `main` at `7cdc1d7440d6aa2d80e072a93dd3827a9b02bc79` by PR #348 and live on csb0 since 2026-12-23 10:32 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 83: Events: filter the decision timeline by desk and kind and count matching moments (#350). Speed up signed-out browser snapshots and recovery checks (#351). Stabilize history controls across state polls and delayed renders (#349). Preserve outage edges and desk provenance across history compaction (#352). Summarize pending settings changes and pinpoint validation errors (#353). Speed up browser width sweeps and rebalance P3 pull request workers (#354). Harden Account and History analytics across sparse and long windows (#355). Speed up the P5 Settings width sweep by overlapping resize frames and pointer checks (#357). Preserve backfill gap evidence and harden history storage and diagnostics (#356). Overlap CI preview negatives with the full browser captures (#359). Harden fleet normalization, audit diagnostics and board settings validation (#358). Harden Results, performance and formatting for long, sparse histories (#360). Protect account history during recovery and harden server request handling (#362). Speed up P6 phone checks and Results zone subsets (#363). Harden client polling, worker recovery and sparse board state (#361). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 84 candidate

Reserved `261223205457.0.0` at `2026-12-23T20:54:57Z` using `inspr-calver-3`, stable sequence 84.
The release ticket is `null`. The base is `a35d7e245634926c88ba784571a68a4d13c6e511`.

- #364 Harden client routing, theme persistence, CalVer display, and sign-out handling (`8ccc3e1fa9bc1718823b15e60f07f056bdc42e04`)
- #367 Trim redundant frame waits in P4 and interactive browser checks (`f4e24b99639a6cf1747830d922654c1b9379f697`)
- #365 Harden dashboard workers and keep gaps accurate across long histories (`22e96b2759012a89f458c13387805bb9499000c1`)
- #370 Speed up P3 layout checks and stabilize browser orchestration (`3c8548cb4efd633924c2ec0a76c20e38fb789366`)
- #371 Harden long-history recording, recovery and server read consistency (`9c004682186aa8592975b2abd249d37e133d6770`)
- #372 Stabilize Board History timings and speed up P5 and P6 browser checks (`5409b51fab9eae0cb9b3a0bc618561312dbf1679`)
- #376 Trim redundant browser waits and navigations in Results, Settings and Desk (`4e27baa1e49af37d59c2ecec0f2466d002d4f7e8`)
- #379 Speed up Board fixtures, Phase B browser checks and PNG capture (`310e6641ad243fec644c21386a396eea9ef113ac`)
- #378 Speed up signed-out browser reloads, P3 navigation and preview CI (`f88e914346c3f6aa2dbba3249064062e82cfe1b3`)
- #369 Harden Desk and chart rendering for sparse histories and fast filter changes (`43c9d9f098d0d3f8f64247bfaa82439f77b67ded`)
- #368 Preserve retained History through backup and harden release and Results tools (`5e51cdb717dd1e4b0b353d335cb6f6ec488a39d1`)
- #373 Harden Results for long histories and Settings for concurrent saves (`6ddaf4e1fd0e44d67726155353b0ed5fa90c8ab6`)
- #374 Retain decision history and harden client navigation and fleet writes (`c3e5c3efe73f60bbfcfcc6a6bde76933187a8bf2`)
- #375 Harden fleet audits, atomic storage and replayable history backfills (`645e030abdda3c493e72e6a91f7117790f7eb5e8`)
- #377 Harden offline data preparation and speed up release-set verification (`9b921ede29566ed5649c6f783e05b377d922396a`)

Sequence 83 (`261223102446.0.0`) was published on `main` at `d5a9af750d3702a654a05677e43370053c349804` by PR #366 and live on csb0 since 2026-12-23 21:21 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 84: Harden client routing, theme persistence, CalVer display, and sign-out handling (#364). Trim redundant frame waits in P4 and interactive browser checks (#367). Harden dashboard workers and keep gaps accurate across long histories (#365). Speed up P3 layout checks and stabilize browser orchestration (#370). Harden long-history recording, recovery and server read consistency (#371). Stabilize Board History timings and speed up P5 and P6 browser checks (#372). Trim redundant browser waits and navigations in Results, Settings and Desk (#376). Speed up Board fixtures, Phase B browser checks and PNG capture (#379). Speed up signed-out browser reloads, P3 navigation and preview CI (#378). Harden Desk and chart rendering for sparse histories and fast filter changes (#369). Preserve retained History through backup and harden release and Results tools (#368). Harden Results for long histories and Settings for concurrent saves (#373). Retain decision history and harden client navigation and fleet writes (#374). Harden fleet audits, atomic storage and replayable history backfills (#375). Harden offline data preparation and speed up release-set verification (#377). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 85 candidate

Reserved `261224002700.0.0` at `2026-12-24T00:27:00Z` using `inspr-calver-3`, stable sequence 85.
The release ticket is `null`. The base is `d21fd838569a4682a48335f149d78a6a9ce163c2`.

- #381 Batch Chrome screen audits and harden browser CI helpers (`f29f6499da5ebb3104232cef3f17bc9e291251b4`)
- #382 Speed up verification and smoke checks, stop cancelled browser lock waiters (`c01ff3a6190bf18508965e8f5963b1fac0a593bc`)
- #383 Speed up Results, History and P6 CI and tighten browser gate validation (`4e97e12edb09412a19671813676a423ca7445fc1`)
- #385 Speed up preview file checks and harden offline adoption and migration (`4ed74ba70ebaf5572b540baadcc4d71d381d8eee`)

Sequence 84 (`261223205457.0.0`) was published on `main` at `baf669f3c8b53b057792848eec0a6aad47854ccf` by PR #384 and live on csb0 since 2026-12-24 00:30 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 85: Batch Chrome screen audits and harden browser CI helpers (#381). Speed up verification and smoke checks, stop cancelled browser lock waiters (#382). Speed up Results, History and P6 CI and tighten browser gate validation (#383). Speed up preview file checks and harden offline adoption and migration (#385). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 86 candidate

Reserved `261224070413.0.0` at `2026-12-24T07:04:13Z` using `inspr-calver-3`, stable sequence 86.
The release ticket is `null`. The base is `974433a660085e21a753e018aee3c5a6479b89ca`.

- #387 Speed up P3/P5 browser checks and harden board cleanup (`7b92fc295737812b28b4f1b4e5f787f49356445a`)
- #388 Speed up JoeDesk browser checks and harden reloads, fixtures and focus assertions (`9c3b5225b5603be5f09a2c7a1f5f4825887f10ff`)

Sequence 85 (`261224002700.0.0`) was published on `main` at `f1c868ef7693c9e0fd84bcbdf26b8a2ac4720cc6` by PR #386 and live on csb0 since 2026-12-24 04:24 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 86: Speed up P3/P5 browser checks and harden board cleanup (#387). Speed up JoeDesk browser checks and harden reloads, fixtures and focus assertions (#388). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 87 candidate

Reserved `261224111726.0.0` at `2026-12-24T11:17:26Z` using `inspr-calver-3`, stable sequence 87.
The release ticket is `null`. The base is `7394009eec1711748e7b88d6ea0c007ab30625df`.

- #390 Protect retained history, harden offline writes and batch static checks (`90822cbfd0311cd38e245ddf077b401638583e6d`)
- #391 Reduce browser CI round trips and harden CDP sessions and worker reports (`bd979db8234015e63e3f87e5ffc803d53e2e6948`)
- #392 Overlap long UI and history checks and harden test teardown (`7d48481a479bf69f9642e5520f07a1c23b9b102b`)
- #393 Speed up release-set verification and harden smoke checks, browser locks and board sweeps (`8e1ed11577008f0e4b5abfffc046e2daadb0e364`)
- #395 Speed up Settings, P6, header navigation and term-focus browser checks (r121-a) (`0800a354251bf5a7f8de63de8022719395889dd2`)

Sequence 86 (`261224070413.0.0`) was published on `main` at `9310fa65f89de70c253bbf351c30034337492a13` by PR #389 and live on csb0 since 2026-12-24 10:29 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 87: Protect retained history, harden offline writes and batch static checks (#390). Reduce browser CI round trips and harden CDP sessions and worker reports (#391). Overlap long UI and history checks and harden test teardown (#392). Speed up release-set verification and harden smoke checks, browser locks and board sweeps (#393). Speed up Settings, P6, header navigation and term-focus browser checks (r121-a) (#395). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 88 candidate

Reserved `261225011941.0.0` at `2026-12-25T01:19:41Z` using `inspr-calver-3`, stable sequence 88.
The release ticket is `null`. The base is `478ff54e24eae53c7b77f9e517fe296f8f615a3a`.

- #396 Batch History and Phase B browser checks and harden Desk audits (`6c836edb124cd001b34f034790ce325ed0e8cfed`)
- #400 Speed up History and Settings suites and harden fleet and position checks (`05f53d693a0ba9274d8ec384bb8a4f723eb30a4c`)
- #401 Fix P3’s one-second fixture flake and batch Desk browser checks (`447640057f68288de88965b680e5204ee109e050`)
- #402 Speed up P5, History and Settings browser checks and harden teardown (`7f3e9ad8fe55a1fe9ff13340f40b9dbc4459f579`)
- #403 Recover collected CDP promises and harden browser CI (`422bd685bb7ecbe9a4774120676b696030edf37f`)
- #404 Speed up board and account tests and harden UI and feed edge cases (`361c2bc1f3751438f523f52a866549caa4d4e7f2`)
- #405 Speed up server contract and Open result tests and fix stale fixture sockets (`0087b2216c29528855b612514d2bf52160edb866`)
- #406 Speed up account history tests and harden retention, continuity and endpoint contracts (`a88d3201ff8ef2486e95b5cc1f2f98f69529893c`)
- #407 Speed up board settings and feed tests and harden position claims and v1 validation (`433db25a44c908cd2e501d2eb46813da7d82aad5`)
- #410 Speed up history backfill and static checks and harden offline inputs (`b831a3cef012eb414d5bc95ba17b263ef1c3b317`)
- #409 Speed up browser budget tests and harden probe validation and quiet waits (`9f07cad712df8fcbe630af70d8af13aa718c0c35`)
- #411 Speed up account and signed-out tests and cover retention and layout boundaries (`e143fe4153e5123e40e40a39acabbcbc8bfd265a`)
- #408 Speed up signed-out CI tests and harden browser sharding, scans and cleanup (`381990e882e57a046509d865439e41550656b179`)
- #412 Speed up CI fixtures and harden release, preview and browser lock checks (`0e30d49f4f1e6e6e8436d7b24a6ce94e9bd17257`)
- #414 Speed up JoeDesk model and history tests and harden boundary cases (`96c3a65a1dc07ff88c34bf7b1f72bad702b121f1`)
- #415 Speed up Desk feed tests and harden board sweep, P6, and browser cleanup (`78bf3c7d4c1b693ed9a3fbe12a744c33e2a7da90`)
- #416 Speed up History and Settings browser checks and harden preview capture (`f426389b27f0b92720c1606f4e279b275e1830a8`)
- #417 Speed up Results tests and harden fixture and gate validation (`fcbf77b8ce5571632b5b61f7b56f212ad92c4264`)
- #413 Speed up P3/P5 browser fixtures and harden navigation, viewport checks, and cleanup (`b2090555674040d724d1fab4804aa1a55e6f4627`)
- #419 Harden server history recovery and cut contract test runtime (`cb5140214681d188f96e0f7e4f930c00f8695e7d`)
- #418 Harden board settings, fleet validation and gateway health while speeding up CI tests (`b26da1e30325e0bf51e98c5e8cb89626b8bde9cf`)
- #422 Speed up browser runner checks and harden CDP, worker reports and cleanup (`aee90443bb31fd8684926664656d1c6d8fc4987e`)
- #423 Speed up Desk and account tests and harden browser checks (r129-b) (`7827b269873cd13e29d518ed21ccb7f0d3f634a0`)
- #420 Harden JoeDesk contract validation and client feed recovery (`f637bc76a798fabdcf00d25e4a4653b2ee30441f`)
- #428 Fix shared tooltip teardown in CI and speed up feed and navigation checks (`06a2973672d1d2824f554c957c6481dc0db33efa`)
- #429 Speed up board sweeps and harden browser preview capture (`31f0d976f2b915db6d75c6eb181b62307e817b14`)

Sequence 87 (`261224111726.0.0`) was published on `main` at `f96378b7c18f8296c0b5649f9d0b2054999199b3` by PR #399 and live on csb0 since 2026-12-24 22:32 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 88: Batch History and Phase B browser checks and harden Desk audits (#396). Speed up History and Settings suites and harden fleet and position checks (#400). Fix P3’s one-second fixture flake and batch Desk browser checks (#401). Speed up P5, History and Settings browser checks and harden teardown (#402). Recover collected CDP promises and harden browser CI (#403). Speed up board and account tests and harden UI and feed edge cases (#404). Speed up server contract and Open result tests and fix stale fixture sockets (#405). Speed up account history tests and harden retention, continuity and endpoint contracts (#406). Speed up board settings and feed tests and harden position claims and v1 validation (#407). Speed up history backfill and static checks and harden offline inputs (#410). Speed up browser budget tests and harden probe validation and quiet waits (#409). Speed up account and signed-out tests and cover retention and layout boundaries (#411). Speed up signed-out CI tests and harden browser sharding, scans and cleanup (#408). Speed up CI fixtures and harden release, preview and browser lock checks (#412). Speed up JoeDesk model and history tests and harden boundary cases (#414). Speed up Desk feed tests and harden board sweep, P6, and browser cleanup (#415). Speed up History and Settings browser checks and harden preview capture (#416). Speed up Results tests and harden fixture and gate validation (#417). Speed up P3/P5 browser fixtures and harden navigation, viewport checks, and cleanup (#413). Harden server history recovery and cut contract test runtime (#419). Harden board settings, fleet validation and gateway health while speeding up CI tests (#418). Speed up browser runner checks and harden CDP, worker reports and cleanup (#422). Speed up Desk and account tests and harden browser checks (r129-b) (#423). Harden JoeDesk contract validation and client feed recovery (#420). Fix shared tooltip teardown in CI and speed up feed and navigation checks (#428). Speed up board sweeps and harden browser preview capture (#429). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 89 candidate

Reserved `261225052729.0.0` at `2026-12-25T05:27:29Z` using `inspr-calver-3`, stable sequence 89.
The release ticket is `null`. The base is `3450a158b5807b3e8c8e35889ff05516b12de16c`.

- #425 Speed up browser budget attribution and harden CI probe and quiet-host checks (`e8c6d815e2f5f688c9c2784f106e168e0336730e`)
- #426 Speed up Results and static CI tests and harden offline input handling (`5670898b8462d0b19151e18ee2f173ba094eed3d`)
- #427 Speed up P4 and P6 browser checks and harden signed-out runners (`19fea2c400401950dcec708001da4260c13cf3b0`)
- #424 Harden release evidence and browser checks, speed up verification tests (`5d2b867cee8bb7f9ff2d21f3c9a185626d96ad30`)
- #431 Speed up release and workflow checks and harden CI evidence handling (`cd9bf1fc17a65091799b7f0e693f1f8bb310166e`)
- #432 Speed up account and History tests and harden browser cleanup (r132-b) (`2502b1b2722d9e99af7a016cdd1189c44b00e2d9`)

Sequence 88 (`261225011941.0.0`) was published on `main` at `36a7e87f2a1d8ec6fec9e5235a2bf6022ed365f3` by PR #430 and live on csb0 since 2026-12-25 05:24 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 89: Speed up browser budget attribution and harden CI probe and quiet-host checks (#425). Speed up Results and static CI tests and harden offline input handling (#426). Speed up P4 and P6 browser checks and harden signed-out runners (#427). Harden release evidence and browser checks, speed up verification tests (#424). Speed up release and workflow checks and harden CI evidence handling (#431). Speed up account and History tests and harden browser cleanup (r132-b) (#432). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 90 candidate

Reserved `261225074838.0.0` at `2026-12-25T07:48:38Z` using `inspr-calver-3`, stable sequence 90.
The release ticket is `null`. The base is `7451467bdb46b71a3412d088242f9066988fdcaf`.

- #434 Speed up P3, P5 and Results browser checks and harden failure cleanup (`76d65b24977227dc00b715095972c1f5eac762d4`)
- #435 Speed up Desk sessions and Settings tests and harden browser cleanup (`fa723b14d5b1f1cfd4accae8d731cfceca8ff042`)
- #436 Speed up Results and Desk tests and harden browser cleanup (`b48cff27d6647958ff7d34f56ae1af24037f3829`)

Sequence 89 (`261225052729.0.0`) was published on `main` at `d8affb783109a2ffb9fc4dedd7abdc02ff3e8db7` by PR #433 and live on csb0 since 2026-12-25 07:33 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 90: Speed up P3, P5 and Results browser checks and harden failure cleanup (#434). Speed up Desk sessions and Settings tests and harden browser cleanup (#435). Speed up Results and Desk tests and harden browser cleanup (#436). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 91 candidate

Reserved `261225091454.0.0` at `2026-12-25T09:14:54Z` using `inspr-calver-3`, stable sequence 91.
The release ticket is `null`. The base is `26edd7ec13a9051ae11b12c12fc34b8984a773c9`.

- #437 Speed up board fixtures and UI checks and harden browser cleanup and offline writes (`e282c40d5c101ac38db9a7b20d859b6b7057eaef`)
- #438 Speed up History and Header-Nav CI checks and harden browser cleanup (`9857b0d1fae2eb4393b6d6e1f3397d788d564468`)
- #439 Speed up signed-out CI and cancel sibling shards on invalid reports (`50c225959c6045b5fa8073133d207fff41710282`)

Sequence 90 (`261225074838.0.0`) was published on `main` at `f902f2f6d139f38146eb4ed6afee2343219f487a` by PR #440 and live on csb0 since 2026-12-25 10:14 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 91: Speed up board fixtures and UI checks and harden browser cleanup and offline writes (#437). Speed up History and Header-Nav CI checks and harden browser cleanup (#438). Speed up signed-out CI and cancel sibling shards on invalid reports (#439). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 92 candidate

Reserved `261226111241.0.0` at `2026-12-26T11:12:41Z` using `inspr-calver-3`, stable sequence 92.
The release ticket is `null`. The base is `da549df5707e776cd7d0b5b336ce693897e8fd3f`.

- #340 Desk tab: less small print and clearer Today card (Tick F2/F5 follow-ups) (r104-a) (`025aa3bff08fc0f0a02b0a50bea2d8f563d7148b`)
- #341 Charts: one short interaction hint instead of gesture small print (Tick F2) (r104-c) (`4efbcdc236b3744e794b4b63774870ac486a6b60`)
- #342 Results tab: less small print, no duplicated hero figure (Tick F2 + #232 L1) (r104-b) (`44aab5a868ab0bae673d47da15c409eea1f37992`)
- #442 Clarify Settings and System status rows and Events filters (r135-d) (`7202e1b71093929d1aaac41b8fbc07889d4cd502`)

Sequence 91 (`261225091454.0.0`) was published on `main` at `7150d262c8b14f567d2a29ae01ce83921ee7f244` by PR #441 and live on csb0 since 2026-12-25 12:25 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 92: Desk tab: less small print and clearer Today card (Tick F2/F5 follow-ups) (r104-a) (#340). Charts: one short interaction hint instead of gesture small print (Tick F2) (r104-c) (#341). Results tab: less small print, no duplicated hero figure (Tick F2 + #232 L1) (r104-b) (#342). Clarify Settings and System status rows and Events filters (r135-d) (#442). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 93 candidate

Reserved `261228085508.0.0` at `2026-12-28T08:55:08Z` using `inspr-calver-3`, stable sequence 93.
The release ticket is `null`. The base is `e17f5933a736f464c16661ee8dd2aeca0a01192d`.

- #447 Clarify Desk fees and position details on phones and desktop (r136-a) (`70123c02b3e7678417d62b1aeabc735761cd3c49`)
- #446 Results: clarify phone totals after fees and tighten report captions (r136-b) (`0fb0c9ae8738fa08f66f63d09bff6152e190aad4`)
- #445 Clarify Settings and System copy and keep the Events heading stable (r136-c) (`415be686342585c04899b8a95dbb9c4cc17bed25`)
- #448 Clarify History and Account charts and keep comparisons steady (r136-d) (`fd8ee15e5ff8be656579bef02c6dcc083f66836c`)
- #452 Center kept holdings and improve Desk phone summaries (r137-a) (`505ebe1709bfdb796a2fc1177408b588c901bcd3`)
- #450 Clarify read-only Settings and System copy on phones (r137-c) (`15901d4a47ca31c74332ae7b73d199be5c335c4f`)
- #451 Even out History Money spacing and clarify Account notes (r137-d) (`44da32b9f5fba65c1aacc14836f6fc82ad53f4fa`)
- #456 Compact Desk positions and improve phone wrapping (r138-a) (`2d9d04d0fae0e741d3edcefff03036443fafdc2c`)
- #455 Results: fit long tickers and amounts, simplify notes on phones and desktop (r138-b) (`0108f8b7f2c649931cd2e6d19201e9374df4e664`)
- #454 Clarify AI capacity and fix Settings spacing and System path wrapping (r138-c) (`b77d15dc9bc4ab5c05fa747e68597fd2e3f5a4e6`)
- #458 Harden CDP refresh promises and speed up screenshots (r139-c) (`eb414db6cf637666e6aca1cf0f97405b2e810feb`)
- #459 Speed up P3 board visits and harden browser cleanup (r139-a) (`e96faf42df1020ccf326cf00402273326b92be35`)
- #460 Speed up signed-out DOM checks and harden shard cancellation (r139-b) (`6526d9fb5cd2e7b4a95071a75ffabc8d85bdd696`)
- #463 Batch P4 Results browser reads and clean up fallback scripts (r140-a) (`f2c2e4759c74dc163a8faf5203f350187946d1e7`)
- #461 Browse older Desk changes on the paper dashboard (r140-c) (`7a04aea291836218fdf20dc3cc656a6f69c0db86`)
- #462 Reuse stable paper Desk position rows on refresh (r140-b) (`f12fbcb37420a6ed836c1c316ce05fe2db75b65d`)
- #465 Restore plain Node Board Settings tests and catch loader drift in package CI (r141-b) (`d18f8487e3f0a7805d6362ee22caa278408ba04d`)
- #466 Speed up live DOM queries in the Node signed-out preview matrix (r141-a) (`46e93f64534d1288c2ffe29410cb199afb780c89`)
- #471 Speed up shared Chrome screen audits in P3, P4 and P5 (r142-a) (`64ba4b2fb99c9e5312efe247e1b53eb3c1e1bdca`)
- #470 Reject missing or duplicate P5 groups and incomplete Settings sweeps (r142-b) (`6d47d3952daffe7369da37198d1b9ceef63c5437`)
- #467 Give the paper Results calendar one Tab stop and arrow navigation (r141-c) (`608cc886902bf11ab09466e48a939da5f5a1b25b`)
- #468 Filter long System change logs by send outcome (r142-d) (`721a40eae2ba8a2639715ed5fdbc458526d69b33`)
- #469 Show Vienna years in multi-year Account chart readings (r142-c) (`a42fc9240b5255e681648029eb2b2bada7382a58`)
- #473 Explain why each paper Curve value is estimated (r143-c) (`e447f0c0ea5c416589dcf2280d403522af2940a6`)
- #475 Catch missed Board privacy and read-only checks in P3 (r143-b) (`df899a6d0851aa65c15c03deb0a13a98b5e9971a`)
- #476 Reduce attribute work in signed-out Chrome captures (r143-a) (`787b8bd7c3551ba3fefa5286ddd199726a347454`)
- #477 Reject incomplete, misassigned and unexpected P6 browser evidence (r144-b) (`19109cac30c2269ef73cfded115f8c72e3d2e215`)
- #478 Keep open paper dashboard explanations visible on resize (r144-c) (`919e221752665d1d324ebc46a55bef8ce504b742`)
- #480 Overlap strict Chrome worker setup and diagnose CDP timeouts (r144-a) (`410c5f7ae7c64acfd79a4f0293bc2314bab95e79`)
- #481 Check each Results budget click against its render reason (r145-b) (`9ede9a56a6bd194040e6360f598170bffb825bcc`)
- #483 Reuse civil date ordinals in the independent Results reference (r145-a) (`53f01af98daea52088395cd8424bc52e8228dd22`)
- #482 Keep grouped closes inside the Results summary chart (r145-c) (`8b2fa61350c292c19937de92d2ed26c4799a7dfc`)
- #487 Catch invalid P3 Board worker durations and setup fallbacks (r146-b) (`b79f4502f7e80ac57f0a3ad06cd147bede9eaba1`)
- #485 Reuse exact wall-clock conversions in paper Desk rendering (r146-a) (`39f2e4d5cfe682c5c5448ec0f625b9ed28d40995`)
- #486 Show the Vienna data date and distinguish the repeated hour on sign-out (r146-c) (`6220e4ee2694ed735d6eb89ec309a12c10239b18`)
- #489 Reject empty and double-counted browser groups in P3–P5 (r147-b) (`1f33052821e3b76d0a852e411f85195b140707b0`)
- #490 Show both ages when Board numbers stop changing (r147-c) (`9981c946de35309eb8c2dd1961e08c541d36ff16`)
- #491 Speed up seeded Results layout comparisons (r147-a) (`dfebd34d9f57fdaa402b295b63c7675f76a21fa1`)
- #493 Require a busy final host sample for Board and Results CI exceptions (r148-b) (`e203fbaf307bfff6a634b637e1276da0c842cb8e`)
- #494 Keep paper Appearance aligned with the current tab’s theme (r148-c) (`247af35f32cab1a63f9c4bfaf66957e131009a14`)
- #496 Speed up Open matrix fixture setup and exact HTML lookups (r148-a) (`638da5fd9b8d4c8503ea6e1ae7068e10e7bdbda2`)
- #497 Keep invalid probe clocks from scaling Board and Results CI limits (r149-b) (`00474bf1123ca6564428d5e5658e67b9bdeca15f`)
- #499 Speed up shared Results calendar date reads (r149-a) (`242ddbc7a0339393d9adc67b9036cf21ed31b05c`)
- #498 Explain why paper Results uses different trade counts (r149-c) (`0b81f9ccf90923f3ee3c224ccdf8ea26cccb7d17`)
- #501 Reject incomplete P3 Board long-task evidence (r150-b) (`e35db65e3e2c6f719a6e41cb5fefa2571b953d23`)
- #502 Speed up the Today matrix without skipping renders (r150-a) (`afa32ef77a08cf94faae94f00aad78da607effbf`)
- #504 Catch invisible tooltips and headings in P3 keyboard help (r151-b) (`171241dbb5364b97bc29ea5f5f5ff150b6fba3aa`)

Sequence 92 (`261226111241.0.0`) was published on `main` at `c6242532dc9be83f9957fba8420d436906e74a62` by PR #444 and live on csb0 since 2026-12-28 09:00 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `67b6585397ef10022e86ba333d7665a56e344d5d9bc421443e8eff7b94bf4aa8`.

- Release 93: Clarify Desk fees and position details on phones and desktop (r136-a) (#447). Results: clarify phone totals after fees and tighten report captions (r136-b) (#446). Clarify Settings and System copy and keep the Events heading stable (r136-c) (#445). Clarify History and Account charts and keep comparisons steady (r136-d) (#448). Center kept holdings and improve Desk phone summaries (r137-a) (#452). Clarify read-only Settings and System copy on phones (r137-c) (#450). Even out History Money spacing and clarify Account notes (r137-d) (#451). Compact Desk positions and improve phone wrapping (r138-a) (#456). Results: fit long tickers and amounts, simplify notes on phones and desktop (r138-b) (#455). Clarify AI capacity and fix Settings spacing and System path wrapping (r138-c) (#454). Harden CDP refresh promises and speed up screenshots (r139-c) (#458). Speed up P3 board visits and harden browser cleanup (r139-a) (#459). Speed up signed-out DOM checks and harden shard cancellation (r139-b) (#460). Batch P4 Results browser reads and clean up fallback scripts (r140-a) (#463). Browse older Desk changes on the paper dashboard (r140-c) (#461). Reuse stable paper Desk position rows on refresh (r140-b) (#462). Restore plain Node Board Settings tests and catch loader drift in package CI (r141-b) (#465). Speed up live DOM queries in the Node signed-out preview matrix (r141-a) (#466). Speed up shared Chrome screen audits in P3, P4 and P5 (r142-a) (#471). Reject missing or duplicate P5 groups and incomplete Settings sweeps (r142-b) (#470). Give the paper Results calendar one Tab stop and arrow navigation (r141-c) (#467). Filter long System change logs by send outcome (r142-d) (#468). Show Vienna years in multi-year Account chart readings (r142-c) (#469). Explain why each paper Curve value is estimated (r143-c) (#473). Catch missed Board privacy and read-only checks in P3 (r143-b) (#475). Reduce attribute work in signed-out Chrome captures (r143-a) (#476). Reject incomplete, misassigned and unexpected P6 browser evidence (r144-b) (#477). Keep open paper dashboard explanations visible on resize (r144-c) (#478). Overlap strict Chrome worker setup and diagnose CDP timeouts (r144-a) (#480). Check each Results budget click against its render reason (r145-b) (#481). Reuse civil date ordinals in the independent Results reference (r145-a) (#483). Keep grouped closes inside the Results summary chart (r145-c) (#482). Catch invalid P3 Board worker durations and setup fallbacks (r146-b) (#487). Reuse exact wall-clock conversions in paper Desk rendering (r146-a) (#485). Show the Vienna data date and distinguish the repeated hour on sign-out (r146-c) (#486). Reject empty and double-counted browser groups in P3–P5 (r147-b) (#489). Show both ages when Board numbers stop changing (r147-c) (#490). Speed up seeded Results layout comparisons (r147-a) (#491). Require a busy final host sample for Board and Results CI exceptions (r148-b) (#493). Keep paper Appearance aligned with the current tab’s theme (r148-c) (#494). Speed up Open matrix fixture setup and exact HTML lookups (r148-a) (#496). Keep invalid probe clocks from scaling Board and Results CI limits (r149-b) (#497). Speed up shared Results calendar date reads (r149-a) (#499). Explain why paper Results uses different trade counts (r149-c) (#498). Reject incomplete P3 Board long-task evidence (r150-b) (#501). Speed up the Today matrix without skipping renders (r150-a) (#502). Catch invisible tooltips and headings in P3 keyboard help (r151-b) (#504). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 94 candidate

Reserved `261229022543.0.0` at `2026-12-29T02:25:43Z` using `inspr-calver-3`, stable sequence 94.
The release ticket is `null`. The base is `a9d85564bbb939d2a34a643f8c74d6e5f494c5dc`.

- #503 Keep Vienna labels visible when panning five-minute Account charts (r150-c) (`e18e6b215c31d307a01ad4db076c5d59b4db018b`)
- #506 Reuse repeated basis and equity values in History columns (r151-a) (`332c33ac679220660d2759d7ce94979833b5da75`)
- #505 Disclose incomplete paper Results in Settings (r151-c) (`8b0f781362350def808ebaba56c4fc1134ee170c`)
- #510 Show Board and Results timings and applied limits in CI attempt logs (r152-b) (`d413449847ffbd4ea3f85f86a85114e4ecc29535`)
- #512 Speed up the Desk M5 status width test (r152-a) (`f5969fefec23b027402678539a973a5925f08625`)
- #511 Distinguish Vienna’s repeated hour in full paper dashboard timestamps (r152-c) (`6b7398624902bdda76674f41acb5eb7a498c649e`)
- #515 Fail P3 when fitting PAPER hides a required header control (r153-b) (`bb506878994b4c89f9b91d29c01539a9c7a1e921`)
- #514 Keep Curve coverage on failed History re-serves without a worker (r153-c) (`ac711c890e14ca01e3c26546e0977ec92680e9dd`)
- #516 Reduce repeated Vienna date formatting in dense Desk histories (r153-a) (`e900025963e3c332c9cdf27bb2c86312b78a58bc`)
- #518 Reuse validated Account rows across P3 Board widths (r154-a) (`172194f5e83112f0bf907b1f796b3a3d0e71a864`)
- #519 P3 checks every Desk Account date window, including both 1M visits (r154-b) (`c3c37bcc8ce00b29453358ba96112d1f4252d1dc`)
- #520 Keep bookmarked System and Settings headings visible during loading (r154-c) (`5886a50c85c2d90bb4441753d2571a362fff6cb7`)
- #523 Check each Desk session bar against its recorded amount in P3 (r155-b) (`f0376971d7414f639a309c47ecc6cf8c0b4b8408`)
- #527 Verify each desk’s visible zero start on Results → Curve in P3 (r156-b) (`d9d935d156249a18f9cd71a5ae8f9eb047f55f68`)
- #528 Speed up full-store offline History backfill (r156-a) (`4546aa0e1fd70807e65c134e721f6c9defd0dc2e`)
- #522 Speed up exact Account worker keys and skip redundant encoding (r155-a) (`1984059fb9c7c14e59b8c1ea002b6c2913b43ac2`)
- #524 Keep keyboard focus and manual version selection on OS theme changes (r155-c) (`4c0c7744afeec4173cdc12b32f92c49d3acaf598`)
- #526 Keep stalled Results age visible after a failed refresh (r156-c) (`e7ef25e8ddf397e21229aeb523266e6578d80ff9`)
- #529 Keep Curve age unknown when the History clock predates the receipt (r157-c) (`3403adab1e15b43d94c91e85db43744864c1beff`)
- #530 Reuse the encoded paper History body per server (r157-a) (`06f447fffe135d8f05fd56ae3546920d3b8fbe85`)
- #531 Verify all nine paper Desk amounts in Phase B (r157-b) (`651e4d14736d36a7d4ae563c6513201f47da7250`)
- #535 Check collapsed phone warning text and icons in P5 (r158-b) (`c23c9cf0e30b3fbf3bad336ccd69452fe0d28c01`)
- #533 Keep Desk’s “Since start” undated for future accounting days (r158-c) (`a4f25fb7679be8799cf6bd5e719201822814fca7`)
- #534 Reuse proven Vienna dates in Account compaction (r158-a) (`0a57a6e56b9aeb179be49ce73033d0e5b733e006`)
- #539 Verify each desk’s compact and expanded Today estimate in P3 (r159-b) (`b5e934f87a8a9e047bfe6680641eff486c3f2e8c`)
- #537 Speed up cold History opens for paper boards (r159-a) (`a173f9994e648042ae9dd39c5106bcad068b7716`)
- #538 Reject older Board generations on newer state reads (r159-c) (`b329fdb63e7d5bfbaaa8506a0e1b93a7e7b74b4f`)
- #541 Check paper preview PNG headers and viewport dimensions in CI (r160-b) (`e2d3482e0c06a505206b84f03108f650e56eeefa`)
- #542 Reuse parsed schema references for History and Results (r160-a) (`f7b4f9658209ed15ff143ecb5e481c8810645e60`)
- #543 Reject paper Board data more than five seconds ahead of receipt (r160-c) (`bf0367e58eabbb6771e67095bda38e9d6287a4f1`)

Sequence 93 (`261228085508.0.0`) was published on `main` at `1d64507428bb12697167c3248e159d71c4da0acd` by PR #508 and live on csb0 since 2026-12-28 12:13 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `a8494f472a503634eaf58478d3679f62363c34ba18cba3e8c44a286f326981a1`.

- Release 94: Keep Vienna labels visible when panning five-minute Account charts (r150-c) (#503). Reuse repeated basis and equity values in History columns (r151-a) (#506). Disclose incomplete paper Results in Settings (r151-c) (#505). Show Board and Results timings and applied limits in CI attempt logs (r152-b) (#510). Speed up the Desk M5 status width test (r152-a) (#512). Distinguish Vienna’s repeated hour in full paper dashboard timestamps (r152-c) (#511). Fail P3 when fitting PAPER hides a required header control (r153-b) (#515). Keep Curve coverage on failed History re-serves without a worker (r153-c) (#514). Reduce repeated Vienna date formatting in dense Desk histories (r153-a) (#516). Reuse validated Account rows across P3 Board widths (r154-a) (#518). P3 checks every Desk Account date window, including both 1M visits (r154-b) (#519). Keep bookmarked System and Settings headings visible during loading (r154-c) (#520). Check each Desk session bar against its recorded amount in P3 (r155-b) (#523). Verify each desk’s visible zero start on Results → Curve in P3 (r156-b) (#527). Speed up full-store offline History backfill (r156-a) (#528). Speed up exact Account worker keys and skip redundant encoding (r155-a) (#522). Keep keyboard focus and manual version selection on OS theme changes (r155-c) (#524). Keep stalled Results age visible after a failed refresh (r156-c) (#526). Keep Curve age unknown when the History clock predates the receipt (r157-c) (#529). Reuse the encoded paper History body per server (r157-a) (#530). Verify all nine paper Desk amounts in Phase B (r157-b) (#531). Check collapsed phone warning text and icons in P5 (r158-b) (#535). Keep Desk’s “Since start” undated for future accounting days (r158-c) (#533). Reuse proven Vienna dates in Account compaction (r158-a) (#534). Verify each desk’s compact and expanded Today estimate in P3 (r159-b) (#539). Speed up cold History opens for paper boards (r159-a) (#537). Reject older Board generations on newer state reads (r159-c) (#538). Check paper preview PNG headers and viewport dimensions in CI (r160-b) (#541). Reuse parsed schema references for History and Results (r160-a) (#542). Reject paper Board data more than five seconds ahead of receipt (r160-c) (#543). The contract set hash changed at revision 12. Producer payloads are unchanged.

Publication and deployment require separate approval.

## Release 95 candidate

Reserved `261229100556.0.0` at `2026-12-29T10:05:56Z` using `inspr-calver-3`, stable sequence 95.
The release ticket is `null`. The base is `bb21158bac6cf4c6ae6904c9bf38cdfee24052af`.

- #546 Enforce the two-second browser quiet-wait lock deadline (r161-b) (`fabdbaa183edd6b826da1e7a8fe741b38dfc3ee2`)
- #547 Speed up Vienna day keys in the shared Results contract (r161-a) (`9de8dd54a9a4b82e7f5dcbe04e01dcf979e8c00c`)
- #548 Withhold History points beyond the receipt clock tolerance (r161-c) (`ab79940438709be5b7598b89ac934f6a6aaedede`)
- #550 Repair Phase B and run 56 browser harness tests in package CI (r162-b) (`5fe4cb5aa66b16404c6948a22a11a48f6681ff1b`)
- #551 Reuse short Account row sizes on the first append after open (r162-a) (`a8c6c251153b03f68f638c7532cd49c29dbd2dff`)
- #552 Refresh Account start in other visible paper board windows (r162-c) (`cc3ef0671365c67c9c781a02be3117ffa6ee9b1e`)
- #554 Balance full P4 Results across three browsers (r163-a) (`4d02039f208366992d85d1fcaf032d5aaea5646c`)
- #555 Catch lost or duplicated P3 Board widths in full and PR sweeps (r163-b) (`2df1a1821b20ef43921ddd39433adc25c944dc0d`)

Sequence 94 (`261229022543.0.0`) was published on `main` at `11c973deb2e4d83b09f1bde89387af884e3e8496` by PR #545 and live on csb0 since 2026-12-29 06:30 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 95: Enforce the two-second browser quiet-wait lock deadline (r161-b) (#546). Speed up Vienna day keys in the shared Results contract (r161-a) (#547). Withhold History points beyond the receipt clock tolerance (r161-c) (#548). Repair Phase B and run 56 browser harness tests in package CI (r162-b) (#550). Reuse short Account row sizes on the first append after open (r162-a) (#551). Refresh Account start in other visible paper board windows (r162-c) (#552). Balance full P4 Results across three browsers (r163-a) (#554). Catch lost or duplicated P3 Board widths in full and PR sweeps (r163-b) (#555). The contract set hash changed at revision 12. Producer payloads are unchanged.

Publication and deployment require separate approval.

## Release 96 candidate

Reserved `261229204934.0.0` at `2026-12-29T20:49:34Z` using `inspr-calver-3`, stable sequence 96.
The release ticket is `null`. The base is `8decc36a5171c3a441784ea437c72c496b6aa4c0`.

- #560 Resume every request paused by the P3 slow History check (r164-b) (`747c78dd40fdd531ebd381c69a2b954351fa8c2c`)
- #561 Skip the duplicate paint wait in frozen CI previews (r164-a) (`ead8b1a2008c88a6bd7a99a7ac2598084351332b`)
- #556 Reject stored Account starts that lose a cent on read (r163-c) (`435301a42490069de0208206f2d7b67107d2e1f8`)
- #559 Reject duplicate fields in stored History continuity (r164-c) (`81b244144b3fb7d0c87d4fa210834308bf820fd3`)
- #565 Clarify paper Account start review errors on phone and desktop (r165-c) (`97182411bada952fc742449cb8b76735375b3466`)
- #563 P5 reports stalled layout frames at its two-second deadline (r165-a) (`ea5dfdf48725009d170ebcf134cb4592a582401f`)
- #564 Catch hidden and unstyled fleet controls in P5 Settings and System (r165-b) (`5882ab7a6ab956ca296d6e0e6aa484f4da562d96`)
- #568 Reject mismatched synthetic preview evidence (r166-b) (`3fa0df81a1e799ee022f8ef2b1bdec28003fb52d`)
- #571 Run 46 paper Results regressions in package CI (r167-b) (`d3e0a962b242dcac8b43f92dab2a82b0888325ef`)
- #567 Speed up strict History continuity timestamp validation (r166-a) (`c6acdc2f5379d42e669b5814b1eb01944f0dca76`)
- #569 Reject duplicate JSON members in saved paper Results (r166-c) (`f10d4b4e3cd86898716a5a0f34d8ab40ec07af2e`)
- #573 Reuse known schema paths in the Results anonymizer (r167-a) (`af20e0e5bc820ba35436416adcbc0815ef73a9ee`)
- #572 Align public History health with the Settings receipt clock check (r167-c) (`e4bf72827e04c3d4743a97b8b6cb8d9f0b879dca`)
- #577 Reuse the viewport for visible P5 desktop System screenshots (r168-a) (`b1890ea94c715268d63ac40ec9007dc1c9a6462c`)
- #575 Run 13 capture and cleanup regressions in package CI (r168-b) (`908e4635ca265c2664c0dc09907c7407903229d4`)

Sequence 95 (`261229100556.0.0`) was published on `main` at `5d82f7b55a3b3870533a952e20cbdca1f31d28ab` by PR #558 and live on csb0 since 2026-12-29 12:51 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 96: Resume every request paused by the P3 slow History check (r164-b) (#560). Skip the duplicate paint wait in frozen CI previews (r164-a) (#561). Reject stored Account starts that lose a cent on read (r163-c) (#556). Reject duplicate fields in stored History continuity (r164-c) (#559). Clarify paper Account start review errors on phone and desktop (r165-c) (#565). P5 reports stalled layout frames at its two-second deadline (r165-a) (#563). Catch hidden and unstyled fleet controls in P5 Settings and System (r165-b) (#564). Reject mismatched synthetic preview evidence (r166-b) (#568). Run 46 paper Results regressions in package CI (r167-b) (#571). Speed up strict History continuity timestamp validation (r166-a) (#567). Reject duplicate JSON members in saved paper Results (r166-c) (#569). Reuse known schema paths in the Results anonymizer (r167-a) (#573). Align public History health with the Settings receipt clock check (r167-c) (#572). Reuse the viewport for visible P5 desktop System screenshots (r168-a) (#577). Run 13 capture and cleanup regressions in package CI (r168-b) (#575). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 97 candidate

Reserved `261230084158.0.0` at `2026-12-30T08:41:58Z` using `inspr-calver-3`, stable sequence 97.
The release ticket is `null`. The base is `d54605c40b91094c6074d97a120b33f9af653722`.

- #576 Offer the primary HTTPS board first on the privacy card (r168-c) (`856c23f2e09554d8f4be16ea28aecf2e52c16125`)
- #580 Restore 34 paper Desk regressions to package CI (r169-b) (`2f815e6d348bee23683126a33b957143ba10618f`)
- #581 Reject inherited filters and deferred budgets before the browser lock (r169-a) (`ae3e3bb860f966980bc7a6b8596ecc41c6ccca6e`)
- #582 Add offline Vienna date shortcuts for paper Results (r169-c) (`0d84b6d6b8d95e067895228dcda674faba9b7919`)
- #583 Restore 51 paper Results → Curve regressions to package CI (r170-b) (`0db0f6825050de86103e0c3b5d08a6fac006908f`)
- #584 Reject incomplete signed-out subsets before browser workers start (r170-a) (`e7039c458a02ff5ba0d501545fa3373c0ddcbddc`)
- #585 Explain Vienna and New York reporting dates with an offline clock comparison (r170-c) (`65f9bdf441caac336808f384f44b3c0f928b7408`)
- #586 Publish verified JoeDesk release images to GHCR (`e90a7a48ba69f6313bdacef071c5eb994bc81e6a`)

Sequence 96 (`261229204934.0.0`) was published on `main` at `6de15a0fbf8d62e3f9c05f06afa87400844e2192` by PR #578 and live on csb0 since 2026-12-30 00:27 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 97: Offer the primary HTTPS board first on the privacy card (r168-c) (#576). Restore 34 paper Desk regressions to package CI (r169-b) (#580). Reject inherited filters and deferred budgets before the browser lock (r169-a) (#581). Add offline Vienna date shortcuts for paper Results (r169-c) (#582). Restore 51 paper Results → Curve regressions to package CI (r170-b) (#583). Reject incomplete signed-out subsets before browser workers start (r170-a) (#584). Explain Vienna and New York reporting dates with an offline clock comparison (r170-c) (#585). Publish verified JoeDesk release images to GHCR (#586). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 98 candidate

Reserved `261230141016.0.0` at `2026-12-30T14:10:16Z` using `inspr-calver-3`, stable sequence 98.
The release ticket is `null`. The base is `ad48ce488fa3cdee397d42b06f152e7b2b2d3296`.

- #588 Reject invalid P3, P4 and P5 check rows before merging reports (r171-b) (`725fba118eec81141d37ea8c92577364c23a5911`)
- #589 Check Results report destinations before launching P4 zones (r171-a) (`ea02b915ec7c14e206235a70cbee35cf79e28eef`)
- #590 Explain fresh checks and incomplete records in an offline paper guide (r171-c) (`c7b02a5cfa09806289cb8123a689980d67851289`)
- #592 Restore 50 Account chart and daily summary tests to package CI (r172-b) (`3c17bdcc88e6400bf13a8b2011e893fc80635844`)
- #593 Catch syntax errors in CI browser entry points during static checks (r172-a) (`e9bc7c9e1bcb6a561afb4ebda45adf2f20e2d65c`)
- #594 Add a local bookmark finder for the paper dashboard (r172-c) (`816b2a709e1e1bb183bfa356ba1380109aba9ee5`)
- #595 Retry signed-out readiness reads across reloads (r173-a) (`0fa41ab9f3e308b73b1383e75f70644be3bd67a8`)
- #596 Check dashboard IDs and references during UI preflight (r173-b) (`774fd8e3bb9af852b0e1fd74029bb1f315919b39`)
- #597 Explain why Curve can show +€110 and +€10 for the same desk (r173-c) (`0f54f16a0670c11d75bc38aef1f68ce9ee55b338`)

Sequence 97 (`261230084158.0.0`) was published on `main` at `2ef6dbb8a293832cd13cef370fc7de16bc1fe5d0` by PR #591 and live on csb0 since 2026-12-30 14:28 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 98: Reject invalid P3, P4 and P5 check rows before merging reports (r171-b) (#588). Check Results report destinations before launching P4 zones (r171-a) (#589). Explain fresh checks and incomplete records in an offline paper guide (r171-c) (#590). Restore 50 Account chart and daily summary tests to package CI (r172-b) (#592). Catch syntax errors in CI browser entry points during static checks (r172-a) (#593). Add a local bookmark finder for the paper dashboard (r172-c) (#594). Retry signed-out readiness reads across reloads (r173-a) (#595). Check dashboard IDs and references during UI preflight (r173-b) (#596). Explain why Curve can show +€110 and +€10 for the same desk (r173-c) (#597). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 99 candidate

Reserved `261230191424.0.0` at `2026-12-30T19:14:24Z` using `inspr-calver-3`, stable sequence 99.
The release ticket is `null`. The base is `5423fa0064734450c0a4350e180224daa6e1a262`.

- #599 Catch broken paper dashboard startup tags in package CI (r174-a) (`bce9e59e30b53cbf3830bf00641b3ec5a1f2c093`)
- #598 Run 48 paper Settings regressions in package CI (r174-b) (`e365c722e5a24ed621ef923224ab2c74f445de50`)
- #600 Add offline Curve keyboard practice for the paper dashboard (r174-c) (`4e9bf2d26f143f451d226f945adf279e087cadc4`)
- #602 Run 42 offline dashboard reader tests in package CI (r175-b) (`658fa4ef603a02ca6e23770bbb018af72bb7c906`)
- #603 Catch broken browser imports in the package job (r175-a) (`ec6be7cb4e8ef0c09998f121f8e8b1e364797acf`)
- #604 Explain Account’s three drops in an offline example (r175-c) (`4871b39c5777a630e057bcbd4f9664d8cdd858a7`)
- #605 Exercise 12 Desk concentration and position cache regressions in package CI (r176-b) (`ed0d022a03118dae0b945b8c7cd1843e014fe713`)
- #606 Check Appearance palettes and recover five package UI tests (r176-a) (`805cbf416127664d9c938b79f228bf43cfa3fa00`)
- #607 Explain Week totals across months in an offline Results example (r176-c) (`f763ca221b0e478d1390e0143ce1df1c9093ddfe`)

Sequence 98 (`261230141016.0.0`) was published on `main` at `cf50747b65d81f141d7521d9a5adc332f97f836f` by PR #601 and live on csb0 since 2026-12-30 19:28 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 99: Catch broken paper dashboard startup tags in package CI (r174-a) (#599). Run 48 paper Settings regressions in package CI (r174-b) (#598). Add offline Curve keyboard practice for the paper dashboard (r174-c) (#600). Run 42 offline dashboard reader tests in package CI (r175-b) (#602). Catch broken browser imports in the package job (r175-a) (#603). Explain Account’s three drops in an offline example (r175-c) (#604). Exercise 12 Desk concentration and position cache regressions in package CI (r176-b) (#605). Check Appearance palettes and recover five package UI tests (r176-a) (#606). Explain Week totals across months in an offline Results example (r176-c) (#607). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 100 candidate

Reserved `261231013149.0.0` at `2026-12-31T01:31:49Z` using `inspr-calver-3`, stable sequence 100.
The release ticket is `null`. The base is `3ebb080ac1cffca1e22b36772dd902980cdc0e76`.

- #608 Run 102 signed-out feed and recovery tests in Desk package CI (r177-b) (`4f689f35ed6e437dd1630e0a90328f3dd008fd01`)
- #609 Catch silent History and Results worker copies in package CI (r177-a) (`269adc98e7cc3390c6c36fd39620768c885042e3`)
- #610 Explain paper Desk exposure and the one-cent warning offline (r177-c) (`a0cc96e35a2add934a7943fcce0d0dcc263350cc`)
- #612 Guard paper Desk Positions refreshes in package CI (r178-b) (`8fad993df7caf3ae7f03a0ea7016366dd5c9026c`)
- #613 Compare paper desks with offline Results Curve links (r178-c) (`af9b8f41c7f15e05635a1c7b071c96596ade9a55`)
- #614 Catch silent History and Results workers before the page fallback (r178-a) (`5fe904da1dcf3af4dbc6d6c8bb8b00cecbbe3b14`)
- #615 Restore 49 Desk and browser helper tests to package CI (r179-a) (`18b5a578864ad01a197aa70314803be9d411e927`)
- #616 Reject P3 Curve changes that conflict with plotted amounts (r179-b) (`a2fcf3d2ec4d7d9bb39933775e4818fa9481e529`)

Sequence 99 (`261230191424.0.0`) was published on `main` at `7deec7e343b93db1443361bb74159867579388cb` by PR #611 and live on csb0 since 2026-12-30 23:28 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 100: Run 102 signed-out feed and recovery tests in Desk package CI (r177-b) (#608). Catch silent History and Results worker copies in package CI (r177-a) (#609). Explain paper Desk exposure and the one-cent warning offline (r177-c) (#610). Guard paper Desk Positions refreshes in package CI (r178-b) (#612). Compare paper desks with offline Results Curve links (r178-c) (#613). Catch silent History and Results workers before the page fallback (r178-a) (#614). Restore 49 Desk and browser helper tests to package CI (r179-a) (#615). Reject P3 Curve changes that conflict with plotted amounts (r179-b) (#616). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 101 candidate

Reserved `261231095647.0.0` at `2026-12-31T09:56:47Z` using `inspr-calver-3`, stable sequence 101.
The release ticket is `null`. The base is `6caa196d8908eccd4c5c45ca25962b6ef2b6bb72`.

- #617 Explain how ALP can be the best trade and worst symbol in Results (r179-c) (`2001832ec449419f6388bea6bd4fada1ac76820c`)
- #619 Jump from expanded Desk guidance to the matching paper position (r180-a) (`d341c8ac5a971bf99326742065ab229b67578230`)
- #620 Make Curve legend swatches accessible line toggles (r180-b) (`aba25a7c5f68141005ba337eb063a1ca2c3e3b15`)
- #621 Make Settings and System section links usable on phones and short desktops (r180-c) (`6c1a98bd024c1a3666c942f5e804d44df8a2efc5`)
- #622 Search all recorded Desk changes in Results → Curve (r181-c) (`7f64b3084f3586ead349794e502883b251823393`)
- #623 Add Latest to the paper account chart without resetting zoom (r181-b) (`c7ef587d21dc5912304bea0903916609ab0a1127`)
- #624 Jump to a Vienna date from Results → Summary (r181-a) (`7b80db5df02943253e5a80b94c12e9c24aa9c3b7`)

Sequence 100 (`261231013149.0.0`) was published on `main` at `0b51014004a0a99ba70f93c584822961180dcc89` by PR #618 and live on csb0 since 2026-12-31 10:26 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 101: Explain how ALP can be the best trade and worst symbol in Results (r179-c) (#617). Jump from expanded Desk guidance to the matching paper position (r180-a) (#619). Make Curve legend swatches accessible line toggles (r180-b) (#620). Make Settings and System section links usable on phones and short desktops (r180-c) (#621). Search all recorded Desk changes in Results → Curve (r181-c) (#622). Add Latest to the paper account chart without resetting zoom (r181-b) (#623). Jump to a Vienna date from Results → Summary (r181-a) (#624). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 102 candidate

Reserved `261231134439.0.0` at `2026-12-31T13:44:39Z` using `inspr-calver-3`, stable sequence 102.
The release ticket is `null`. The base is `6a5c4407f74f233555768756b92cb72bea00179d`.

- #628 Separate record coverage from update age in Settings (r182-c) (`234d8ed857553d307344e20b00fd398346ce0c36`)
- #629 Put the plot and dates first on Results → Curve (r182-b) (`6ac16ab33716e8b68a27ee57afd19b5f237af5a9`)
- #630 Simplify paper Board status details and add Close (r182-a) (`c0ee3f20b4088c9f8c2af94734f2bf3181934829`)

Sequence 101 (`261231095647.0.0`) was published on `main` at `f5dd04411656c5f1009e76fdd38c06c11742e2fb` by PR #627 and live on csb0 since 2026-12-31 14:28 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 102: Separate record coverage from update age in Settings (r182-c) (#628). Put the plot and dates first on Results → Curve (r182-b) (#629). Simplify paper Board status details and add Close (r182-a) (#630). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 103 candidate

Reserved `261231164327.0.0` at `2026-12-31T16:43:27Z` using `inspr-calver-3`, stable sequence 103.
The release ticket is `null`. The base is `f49ccf3db94cd7edab901ce0f4e752b0bb96377d`.

- #634 Polish wrapping and keyboard focus for paper Desk shortcuts (r183-a) (`dc2788cfea91ad225f94d1c3e8b2452466091f23`)
- #633 Add Today to the paper Results calendar and steady date errors (r183-b) (`df70615c071703e20e373dd57369ecb4a114eef3`)
- #635 Filter the read-only System change log by setting name (r183-c) (`6ef0613ac7b1b71737a6e285bad7fda9a21341e2`)

Sequence 102 (`261231134439.0.0`) was published on `main` at `bb16072f827216114eae73f5ad9180ac8d6083bc` by PR #632 and live on csb0 since 2026-12-31 17:29 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 103: Polish wrapping and keyboard focus for paper Desk shortcuts (r183-a) (#634). Add Today to the paper Results calendar and steady date errors (r183-b) (#633). Filter the read-only System change log by setting name (r183-c) (#635). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 104 candidate

Reserved `261231185646.0.0` at `2026-12-31T18:56:46Z` using `inspr-calver-3`, stable sequence 104.
The release ticket is `null`. The base is `281310aff97b80eaee880b5593f704c02642672a`.

- #640 Show the Vienna window on Results → Curve and lighten hidden desk samples (r184-a) (`62783530ba9918e0c1cafa39029db8b36d86b205`)
- #638 Find a symbol across Results fee pages in the existing order (r184-b) (`706122b00a54f14041428a358bfbd1f9e61468ce`)
- #639 Keep the current System setting visible and cover phone Sections corners (r184-c) (`31d1ecf9619c1b658920efc0d837fc8a5b58dd3d`)

Sequence 103 (`261231164327.0.0`) was published on `main` at `ecbedc0ec3d9026c925f64f97d9f134b31fc40ba` by PR #637 and live on csb0 since 2026-12-31 19:42 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 104: Show the Vienna window on Results → Curve and lighten hidden desk samples (r184-a) (#640). Find a symbol across Results fee pages in the existing order (r184-b) (#638). Keep the current System setting visible and cover phone Sections corners (r184-c) (#639). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 105 candidate

Reserved `261231224818.0.0` at `2026-12-31T22:48:18Z` using `inspr-calver-3`, stable sequence 105.
The release ticket is `null`. The base is `647b88d6dd8a8411fa34c1592a8857188eb2f3e8`.

- #643 Keep fee rows and pager focus visible in Results (r185-a) (`ab7886fac23630b035f302fc6dd8054d3819deb3`)
- #645 Keep Results → Curve Controls readable near the header (r185-b) (`05265af978ff8ed1e6a86862dca82cab13f4646e`)
- #644 Collapse the counted setting reference in System → Where this is defined (r185-c) (`fd54b7b3849cf9a58e6b3fda8f88b39ab8a214ea`)

Sequence 104 (`261231185646.0.0`) was published on `main` at `61411874626d26f19e88d28f6f0848997bbc9c97` by PR #642 and live on csb0 since 2026-12-31 23:28 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 105: Keep fee rows and pager focus visible in Results (r185-a) (#643). Keep Results → Curve Controls readable near the header (r185-b) (#645). Collapse the counted setting reference in System → Where this is defined (r185-c) (#644). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 106 candidate

Reserved `270101075441.0.0` at `2027-01-01T07:54:41Z` using `inspr-calver-3`, stable sequence 106.
The release ticket is `null`. The base is `934d0cc9f6ccc0039f66555bd906051a6d60d5b5`.

- #648 Run 26 existing Summary and Curve checks in package CI (r186-a) (`dd5ef46f20447ec7d1561298cd79b91eaeff9683`)
- #649 Reject stale P5 phone header crops and restore package checks (r186-b) (`39eb3d8dc26839ff3f60f5a91b6ce42dbe30ef02`)
- #650 Explain why the calendar shows +€8 on a −€3 day in Results (r186-c) (`7e6e31f521a2bbe68914c7de3801c9c9381f2ed0`)

Sequence 105 (`261231224818.0.0`) was published on `main` at `4f5b29c64fb2c1158566a3866f1c27e4faf7b11b` by PR #647 and live on csb0 since 2027-01-01 08:20 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 106: Run 26 existing Summary and Curve checks in package CI (r186-a) (#648). Reject stale P5 phone header crops and restore package checks (r186-b) (#649). Explain why the calendar shows +€8 on a −€3 day in Results (r186-c) (#650). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 107 candidate

Reserved `270101134117.0.0` at `2027-01-01T13:41:17Z` using `inspr-calver-3`, stable sequence 107.
The release ticket is `null`. The base is `9a4c0d1e75762df6d6a4eae81e144e65a3914c15`.

- #653 Retry only the P3 signed-out readiness read after navigation (r187-a) (`0660485d73db1e5fc0782dd9b4a4d49d1a399603`)
- #654 Run 16 Desk and Account Node tests in package CI (r187-b) (`1b77305e7da9bb0fcc97c4b9a3e6f7a16ecfd80a`)
- #655 Explain daily gaps in a paper Account companion (r187-c) (`b53258eb11c9f01482c58250e5ed0a8d8bd2259c`)
- #656 Index only the eight retained classes in signed-out Node snapshots (r188-a) (`e6e499099d2cee49a64c4180835cad94d01b9668`)
- #657 Restore 45 signed-out paper display checks in package CI (r188-b) (`87f8df771b30d6c8724dca59a2e3a07221496695`)
- #658 Show Vienna years in multi-year paper trade reports (r188-c) (`6282031be9f1cc4b8adc554480016f5e08cbde63`)

Sequence 106 (`270101075441.0.0`) was published on `main` at `f38c4e2165815f5e32f02955defac3ff58e75c45` by PR #652 and live on csb0 since 2027-01-01 14:23 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 107: Retry only the P3 signed-out readiness read after navigation (r187-a) (#653). Run 16 Desk and Account Node tests in package CI (r187-b) (#654). Explain daily gaps in a paper Account companion (r187-c) (#655). Index only the eight retained classes in signed-out Node snapshots (r188-a) (#656). Restore 45 signed-out paper display checks in package CI (r188-b) (#657). Show Vienna years in multi-year paper trade reports (r188-c) (#658). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 108 candidate

Reserved `270101180929.0.0` at `2027-01-01T18:09:29Z` using `inspr-calver-3`, stable sequence 108.
The release ticket is `null`. The base is `46cb751f441cc57a63ce64c057dcb8a8b064321d`.

- #661 Parse the signed-out Node preview shell once per isolate (r189-a) (`aa8ed58ff41f7cf0e545b357aae13e7f91ef896f`)
- #662 Restore 35 signed-out harness checks to package CI (r189-b) (`1b8920d17da7e1edc6c7f71fe6bbbbec88710504`)
- #663 Filter Desk changes by Vienna date in Results → Curve (r189-c) (`9ded34665f74662340c388edf8cb8971f6450fc8`)
- #665 Run 42 Settings sweep, scheduling and report checks in package CI (r190-b) (`8c80a21486a5af35371c1a8765f4edfd96c094d7`)
- #666 Speed up P4 Results period-hint checks (r190-a) (`6d3c8b0252f4ed29dfaaad9a79496663d2829244`)

Sequence 107 (`270101134117.0.0`) was published on `main` at `30412ddc76439170a1cc84cec1ddb10d5e750f50` by PR #660 and live on csb0 since 2027-01-01 18:25 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 108: Parse the signed-out Node preview shell once per isolate (r189-a) (#661). Restore 35 signed-out harness checks to package CI (r189-b) (#662). Filter Desk changes by Vienna date in Results → Curve (r189-c) (#663). Run 42 Settings sweep, scheduling and report checks in package CI (r190-b) (#665). Speed up P4 Results period-hint checks (r190-a) (#666). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 109 candidate

Reserved `270102064726.0.0` at `2027-01-02T06:47:26Z` using `inspr-calver-3`, stable sequence 109.
The release ticket is `null`. The base is `d6ef9b8ffecbee3b000c32b3614a178a664902ed`.

- #670 Reuse plain attribute pairs in Node preview captures (r191-a) (`a85e919f189299c2206450b3450083ed6b430d50`)
- #671 Run 27 Board, term focus and Results regressions in package CI (r191-b) (`6546c3c8d5c1ec33ec0c1598029ae4c95bf979fa`)
- #667 Show Max drawdown and Biggest drop intervals in Account (r190-c) (`d76889a1407bc44c4b22e5aad7299a7b28944845`)
- #672 Date and validate state starts on expanded Desk cards (r191-c) (`c0009290a61d9c2ab36604848773dddaf1a81d67`)

Sequence 108 (`270101180929.0.0`) was published on `main` at `9bb1ece0cb90ca68575c6f8298926dfc3f1ddc94` by PR #669 and live on csb0 since 2027-01-02 07:24 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 109: Reuse plain attribute pairs in Node preview captures (r191-a) (#670). Run 27 Board, term focus and Results regressions in package CI (r191-b) (#671). Show Max drawdown and Biggest drop intervals in Account (r190-c) (#667). Date and validate state starts on expanded Desk cards (r191-c) (#672). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 110 candidate

Reserved `270102092053.0.0` at `2027-01-02T09:20:53Z` using `inspr-calver-3`, stable sequence 110.
The release ticket is `null`. The base is `9a5a814c7fa42f0e3f0127a74caba6aa8ad3d2a5`.

- #676 Show which paper trade wins stayed profitable after fees (r192-c) (`699d5a14be5af6c68897184faed2f9d2564ff5c4`)
- #674 Run all 22 browser selection checks and catch workflow renames (r192-b) (`d6bf679f00e30633f9d682bbf1776109d33ad4aa`)
- #675 Speed up element construction in the Node preview (r192-a) (`88fa452f38a8e462f5931f5efa6a56e76bd06d1a`)

Sequence 109 (`270102064726.0.0`) was published on `main` at `9da34530ff941ced121b7271e72b008c90270495` by PR #677 and live on csb0 since 2027-01-02 09:31 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 110: Show which paper trade wins stayed profitable after fees (r192-c) (#676). Run all 22 browser selection checks and catch workflow renames (r192-b) (#674). Speed up element construction in the Node preview (r192-a) (#675). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 111 candidate

Reserved `270102122417.0.0` at `2027-01-02T12:24:17Z` using `inspr-calver-3`, stable sequence 111.
The release ticket is `null`. The base is `7ed2467942d126e937f3c3b0f73503bd70c7fa3c`.

- #683 Show last-known board values calmly while the broker is off for nights and weekends (`b9deb6015ed7bbb9238d5aacc7806f33ad91265c`)
- #679 Run History health clock and Results store ambiguity checks in package CI (r193-b) (`0b33b7867105864f9451a011fb6f8ee225bb951e`)
- #681 Reuse exact opening tags in the Node preview DOM (r193-a) (`8450663da04d04259f6166dbeead90139fbc7030`)

Sequence 110 (`270102092053.0.0`) was published on `main` at `36df766b6cc980bd1837c21657ff29c43150b3e9` by PR #680 and live on csb0 since 2027-01-02 11:53 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 111: Show last-known board values calmly while the broker is off for nights and weekends (#683). Run History health clock and Results store ambiguity checks in package CI (r193-b) (#679). Reuse exact opening tags in the Node preview DOM (r193-a) (#681). The contract set is unchanged.

Publication and deployment require separate approval.

## Release 112 candidate

Reserved `270102180049.0.0` at `2027-01-02T18:00:49Z` using `inspr-calver-3`, stable sequence 112.
The release ticket is `null`. The base is `0adcedd8253621d62c1ccba3147c4ed537c05c03`.

- #682 Show observed date ranges for Curve changes across missing dates (r193-c) (`8dfd0067a87762dd3ba11f2a43acd7e05533468f`)
- #686 Reuse retained JSON for unchanged signed-out Node preview trees (r194-a) (`405b96f25a3bedfaf2a19d9c7dece1597d938a2f`)
- #687 Run the 15 missing navigation tests in package CI (r194-b) (`5381b46841952a61efa2987c7022656ad0821dcd`)
- #688 Show which paper trades count toward each desk’s win rate (r194-c) (`2f2169d2c0fc86dddbdc9ee6fcb417d0c7a36d74`)
- #689 Run 15 existing navigation, System and Account start tests in the Settings entry (r195-c) (`90996127b134d442c1b9f037f2ecceeae9e8b8bf`)
- #690 Validate P3–P5 worker checks before compacting passes (r195-b) (`ff69901b41504ee9eef6463583e65c8b7fb8eb5b`)
- #691 Walk mixed preview selector lists once per subtree (r195-a) (`22f4e20f2326e1322d7b96a92cd826b7b815b68f`)

Sequence 111 (`270102122417.0.0`) was published on `main` at `9875185bb0ea2045f8c41dfbc170e4bd8f7ea478` by PR #685 and live on csb0 since 2027-01-02 14:23 Europe/Vienna. /joe/healthz verified. no adoption record in this repository. Both previous and last deployed release refer to that sequence.
The contract set remains at revision 12 with SHA256 `abcfb3ede5712751d18d38b22a26805e05b6eef1d2e6e7f50f643bd792f4f84f`.

- Release 112: Show observed date ranges for Curve changes across missing dates (r193-c) (#682). Reuse retained JSON for unchanged signed-out Node preview trees (r194-a) (#686). Run the 15 missing navigation tests in package CI (r194-b) (#687). Show which paper trades count toward each desk’s win rate (r194-c) (#688). Run 15 existing navigation, System and Account start tests in the Settings entry (r195-c) (#689). Validate P3–P5 worker checks before compacting passes (r195-b) (#690). Walk mixed preview selector lists once per subtree (r195-a) (#691). The contract set is unchanged.

Publication and deployment require separate approval.
