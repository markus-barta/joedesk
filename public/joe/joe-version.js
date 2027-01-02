(function () {
  "use strict";

  window.JoeVersion = Object.freeze({
    APP_VERSION: "270102180049.0.0",
    VERSION_SCHEME: "inspr-calver-3",
    RELEASE_SEQUENCE: 112,
    VERSION_HISTORY: [
      {
        version: "270102180049.0.0",
        versionScheme: "inspr-calver-3",
        date: "2027-01-02",
        title: "Release 112 · #682, #686, #687, #688, #689, #690, #691",
        changes: [
          "Release 112: Show observed date ranges for Curve changes across missing dates (r193-c) (#682). Reuse retained JSON for unchanged signed-out Node preview trees (r194-a) (#686). Run the 15 missing navigation tests in package CI (r194-b) (#687). Show which paper trades count toward each desk’s win rate (r194-c) (#688). Run 15 existing navigation, System and Account start tests in the Settings entry (r195-c) (#689). Validate P3–P5 worker checks before compacting passes (r195-b) (#690). Walk mixed preview selector lists once per subtree (r195-a) (#691). The contract set is unchanged.",
        ],
      },
      {
        version: "270102122417.0.0",
        versionScheme: "inspr-calver-3",
        date: "2027-01-02",
        title: "Release 111 · #683, #679, #681",
        changes: [
          "Release 111: Show last-known board values calmly while the broker is off for nights and weekends (#683). Run History health clock and Results store ambiguity checks in package CI (r193-b) (#679). Reuse exact opening tags in the Node preview DOM (r193-a) (#681). The contract set is unchanged.",
        ],
      },
      {
        version: "270102092053.0.0",
        versionScheme: "inspr-calver-3",
        date: "2027-01-02",
        title: "Release 110 · #676, #674, #675",
        changes: [
          "Release 110: Show which paper trade wins stayed profitable after fees (r192-c) (#676). Run all 22 browser selection checks and catch workflow renames (r192-b) (#674). Speed up element construction in the Node preview (r192-a) (#675). The contract set is unchanged.",
        ],
      },
      {
        version: "270102064726.0.0",
        versionScheme: "inspr-calver-3",
        date: "2027-01-02",
        title: "Release 109 · #670, #671, #667, #672",
        changes: [
          "Release 109: Reuse plain attribute pairs in Node preview captures (r191-a) (#670). Run 27 Board, term focus and Results regressions in package CI (r191-b) (#671). Show Max drawdown and Biggest drop intervals in Account (r190-c) (#667). Date and validate state starts on expanded Desk cards (r191-c) (#672). The contract set is unchanged.",
        ],
      },
      {
        version: "270101180929.0.0",
        versionScheme: "inspr-calver-3",
        date: "2027-01-01",
        title: "Release 108 · #661, #662, #663, #665, #666",
        changes: [
          "Release 108: Parse the signed-out Node preview shell once per isolate (r189-a) (#661). Restore 35 signed-out harness checks to package CI (r189-b) (#662). Filter Desk changes by Vienna date in Results → Curve (r189-c) (#663). Run 42 Settings sweep, scheduling and report checks in package CI (r190-b) (#665). Speed up P4 Results period-hint checks (r190-a) (#666). The contract set is unchanged.",
        ],
      },
      {
        version: "270101134117.0.0",
        versionScheme: "inspr-calver-3",
        date: "2027-01-01",
        title: "Release 107 · #653, #654, #655, #656, #657, #658",
        changes: [
          "Release 107: Retry only the P3 signed-out readiness read after navigation (r187-a) (#653). Run 16 Desk and Account Node tests in package CI (r187-b) (#654). Explain daily gaps in a paper Account companion (r187-c) (#655). Index only the eight retained classes in signed-out Node snapshots (r188-a) (#656). Restore 45 signed-out paper display checks in package CI (r188-b) (#657). Show Vienna years in multi-year paper trade reports (r188-c) (#658). The contract set is unchanged.",
        ],
      },
      {
        version: "270101075441.0.0",
        versionScheme: "inspr-calver-3",
        date: "2027-01-01",
        title: "Release 106 · #648, #649, #650",
        changes: [
          "Release 106: Run 26 existing Summary and Curve checks in package CI (r186-a) (#648). Reject stale P5 phone header crops and restore package checks (r186-b) (#649). Explain why the calendar shows +€8 on a −€3 day in Results (r186-c) (#650). The contract set is unchanged.",
        ],
      },
      {
        version: "261231224818.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-31",
        title: "Release 105 · #643, #645, #644",
        changes: [
          "Release 105: Keep fee rows and pager focus visible in Results (r185-a) (#643). Keep Results → Curve Controls readable near the header (r185-b) (#645). Collapse the counted setting reference in System → Where this is defined (r185-c) (#644). The contract set is unchanged.",
        ],
      },
      {
        version: "261231185646.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-31",
        title: "Release 104 · #640, #638, #639",
        changes: [
          "Release 104: Show the Vienna window on Results → Curve and lighten hidden desk samples (r184-a) (#640). Find a symbol across Results fee pages in the existing order (r184-b) (#638). Keep the current System setting visible and cover phone Sections corners (r184-c) (#639). The contract set is unchanged.",
        ],
      },
      {
        version: "261231164327.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-31",
        title: "Release 103 · #634, #633, #635",
        changes: [
          "Release 103: Polish wrapping and keyboard focus for paper Desk shortcuts (r183-a) (#634). Add Today to the paper Results calendar and steady date errors (r183-b) (#633). Filter the read-only System change log by setting name (r183-c) (#635). The contract set is unchanged.",
        ],
      },
      {
        version: "261231134439.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-31",
        title: "Release 102 · #628, #629, #630",
        changes: [
          "Release 102: Separate record coverage from update age in Settings (r182-c) (#628). Put the plot and dates first on Results → Curve (r182-b) (#629). Simplify paper Board status details and add Close (r182-a) (#630). The contract set is unchanged.",
        ],
      },
      {
        version: "261231095647.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-31",
        title: "Release 101 · #617, #619, #620, #621, #622, #623, #624",
        changes: [
          "Release 101: Explain how ALP can be the best trade and worst symbol in Results (r179-c) (#617). Jump from expanded Desk guidance to the matching paper position (r180-a) (#619). Make Curve legend swatches accessible line toggles (r180-b) (#620). Make Settings and System section links usable on phones and short desktops (r180-c) (#621). Search all recorded Desk changes in Results → Curve (r181-c) (#622). Add Latest to the paper account chart without resetting zoom (r181-b) (#623). Jump to a Vienna date from Results → Summary (r181-a) (#624). The contract set is unchanged.",
        ],
      },
      {
        version: "261231013149.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-31",
        title: "Release 100 · #608, #609, #610, #612, #613, #614, #615, #616",
        changes: [
          "Release 100: Run 102 signed-out feed and recovery tests in Desk package CI (r177-b) (#608). Catch silent History and Results worker copies in package CI (r177-a) (#609). Explain paper Desk exposure and the one-cent warning offline (r177-c) (#610). Guard paper Desk Positions refreshes in package CI (r178-b) (#612). Compare paper desks with offline Results Curve links (r178-c) (#613). Catch silent History and Results workers before the page fallback (r178-a) (#614). Restore 49 Desk and browser helper tests to package CI (r179-a) (#615). Reject P3 Curve changes that conflict with plotted amounts (r179-b) (#616). The contract set is unchanged.",
        ],
      },
      {
        version: "261230191424.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-30",
        title: "Release 99 · #599, #598, #600, #602, #603, #604, #605, #606, #607",
        changes: [
          "Release 99: Catch broken paper dashboard startup tags in package CI (r174-a) (#599). Run 48 paper Settings regressions in package CI (r174-b) (#598). Add offline Curve keyboard practice for the paper dashboard (r174-c) (#600). Run 42 offline dashboard reader tests in package CI (r175-b) (#602). Catch broken browser imports in the package job (r175-a) (#603). Explain Account’s three drops in an offline example (r175-c) (#604). Exercise 12 Desk concentration and position cache regressions in package CI (r176-b) (#605). Check Appearance palettes and recover five package UI tests (r176-a) (#606). Explain Week totals across months in an offline Results example (r176-c) (#607). The contract set is unchanged.",
        ],
      },
      {
        version: "261230141016.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-30",
        title: "Release 98 · #588, #589, #590, #592, #593, #594, #595, #596, #597",
        changes: [
          "Release 98: Reject invalid P3, P4 and P5 check rows before merging reports (r171-b) (#588). Check Results report destinations before launching P4 zones (r171-a) (#589). Explain fresh checks and incomplete records in an offline paper guide (r171-c) (#590). Restore 50 Account chart and daily summary tests to package CI (r172-b) (#592). Catch syntax errors in CI browser entry points during static checks (r172-a) (#593). Add a local bookmark finder for the paper dashboard (r172-c) (#594). Retry signed-out readiness reads across reloads (r173-a) (#595). Check dashboard IDs and references during UI preflight (r173-b) (#596). Explain why Curve can show +€110 and +€10 for the same desk (r173-c) (#597). The contract set is unchanged.",
        ],
      },
      {
        version: "261230084158.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-30",
        title: "Release 97 · #576, #580, #581, #582, #583, #584, #585, #586",
        changes: [
          "Release 97: Offer the primary HTTPS board first on the privacy card (r168-c) (#576). Restore 34 paper Desk regressions to package CI (r169-b) (#580). Reject inherited filters and deferred budgets before the browser lock (r169-a) (#581). Add offline Vienna date shortcuts for paper Results (r169-c) (#582). Restore 51 paper Results → Curve regressions to package CI (r170-b) (#583). Reject incomplete signed-out subsets before browser workers start (r170-a) (#584). Explain Vienna and New York reporting dates with an offline clock comparison (r170-c) (#585). Publish verified JoeDesk release images to GHCR (#586). The contract set is unchanged.",
        ],
      },
      {
        version: "261229204934.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-29",
        title: "Release 96 · #560, #561, #556, #559, #565, #563, #564, #568, #571, #567, #569, #573, #572, #577, #575",
        changes: [
          "Release 96: Resume every request paused by the P3 slow History check (r164-b) (#560). Skip the duplicate paint wait in frozen CI previews (r164-a) (#561). Reject stored Account starts that lose a cent on read (r163-c) (#556). Reject duplicate fields in stored History continuity (r164-c) (#559). Clarify paper Account start review errors on phone and desktop (r165-c) (#565). P5 reports stalled layout frames at its two-second deadline (r165-a) (#563). Catch hidden and unstyled fleet controls in P5 Settings and System (r165-b) (#564). Reject mismatched synthetic preview evidence (r166-b) (#568). Run 46 paper Results regressions in package CI (r167-b) (#571). Speed up strict History continuity timestamp validation (r166-a) (#567). Reject duplicate JSON members in saved paper Results (r166-c) (#569). Reuse known schema paths in the Results anonymizer (r167-a) (#573). Align public History health with the Settings receipt clock check (r167-c) (#572). Reuse the viewport for visible P5 desktop System screenshots (r168-a) (#577). Run 13 capture and cleanup regressions in package CI (r168-b) (#575). The contract set is unchanged.",
        ],
      },
      {
        version: "261229100556.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-29",
        title: "Release 95 · #546, #547, #548, #550, #551, #552, #554, #555",
        changes: [
          "Release 95: Enforce the two-second browser quiet-wait lock deadline (r161-b) (#546). Speed up Vienna day keys in the shared Results contract (r161-a) (#547). Withhold History points beyond the receipt clock tolerance (r161-c) (#548). Repair Phase B and run 56 browser harness tests in package CI (r162-b) (#550). Reuse short Account row sizes on the first append after open (r162-a) (#551). Refresh Account start in other visible paper board windows (r162-c) (#552). Balance full P4 Results across three browsers (r163-a) (#554). Catch lost or duplicated P3 Board widths in full and PR sweeps (r163-b) (#555). The contract set hash changed at revision 12. Producer payloads are unchanged.",
        ],
      },
      {
        version: "261229022543.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-29",
        title: "Release 94 · #503, #506, #505, #510, #512, #511, #515, #514, #516, #518, #519, #520, #523, #527, #528, #522, #524, #526, #529, #530, #531, #535, #533, #534, #539, #537, #538, #541, #542, #543",
        changes: [
          "Release 94: Keep Vienna labels visible when panning five-minute Account charts (r150-c) (#503). Reuse repeated basis and equity values in History columns (r151-a) (#506). Disclose incomplete paper Results in Settings (r151-c) (#505). Show Board and Results timings and applied limits in CI attempt logs (r152-b) (#510). Speed up the Desk M5 status width test (r152-a) (#512). Distinguish Vienna’s repeated hour in full paper dashboard timestamps (r152-c) (#511). Fail P3 when fitting PAPER hides a required header control (r153-b) (#515). Keep Curve coverage on failed History re-serves without a worker (r153-c) (#514). Reduce repeated Vienna date formatting in dense Desk histories (r153-a) (#516). Reuse validated Account rows across P3 Board widths (r154-a) (#518). P3 checks every Desk Account date window, including both 1M visits (r154-b) (#519). Keep bookmarked System and Settings headings visible during loading (r154-c) (#520). Check each Desk session bar against its recorded amount in P3 (r155-b) (#523). Verify each desk’s visible zero start on Results → Curve in P3 (r156-b) (#527). Speed up full-store offline History backfill (r156-a) (#528). Speed up exact Account worker keys and skip redundant encoding (r155-a) (#522). Keep keyboard focus and manual version selection on OS theme changes (r155-c) (#524). Keep stalled Results age visible after a failed refresh (r156-c) (#526). Keep Curve age unknown when the History clock predates the receipt (r157-c) (#529). Reuse the encoded paper History body per server (r157-a) (#530). Verify all nine paper Desk amounts in Phase B (r157-b) (#531). Check collapsed phone warning text and icons in P5 (r158-b) (#535). Keep Desk’s “Since start” undated for future accounting days (r158-c) (#533). Reuse proven Vienna dates in Account compaction (r158-a) (#534). Verify each desk’s compact and expanded Today estimate in P3 (r159-b) (#539). Speed up cold History opens for paper boards (r159-a) (#537). Reject older Board generations on newer state reads (r159-c) (#538). Check paper preview PNG headers and viewport dimensions in CI (r160-b) (#541). Reuse parsed schema references for History and Results (r160-a) (#542). Reject paper Board data more than five seconds ahead of receipt (r160-c) (#543). The contract set hash changed at revision 12. Producer payloads are unchanged.",
        ],
      },
      {
        version: "261228085508.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-28",
        title: "Release 93 · #447, #446, #445, #448, #452, #450, #451, #456, #455, #454, #458, #459, #460, #463, #461, #462, #465, #466, #471, #470, #467, #468, #469, #473, #475, #476, #477, #478, #480, #481, #483, #482, #487, #485, #486, #489, #490, #491, #493, #494, #496, #497, #499, #498, #501, #502, #504",
        changes: [
          "Release 93: Clarify Desk fees and position details on phones and desktop (r136-a) (#447). Results: clarify phone totals after fees and tighten report captions (r136-b) (#446). Clarify Settings and System copy and keep the Events heading stable (r136-c) (#445). Clarify History and Account charts and keep comparisons steady (r136-d) (#448). Center kept holdings and improve Desk phone summaries (r137-a) (#452). Clarify read-only Settings and System copy on phones (r137-c) (#450). Even out History Money spacing and clarify Account notes (r137-d) (#451). Compact Desk positions and improve phone wrapping (r138-a) (#456). Results: fit long tickers and amounts, simplify notes on phones and desktop (r138-b) (#455). Clarify AI capacity and fix Settings spacing and System path wrapping (r138-c) (#454). Harden CDP refresh promises and speed up screenshots (r139-c) (#458). Speed up P3 board visits and harden browser cleanup (r139-a) (#459). Speed up signed-out DOM checks and harden shard cancellation (r139-b) (#460). Batch P4 Results browser reads and clean up fallback scripts (r140-a) (#463). Browse older Desk changes on the paper dashboard (r140-c) (#461). Reuse stable paper Desk position rows on refresh (r140-b) (#462). Restore plain Node Board Settings tests and catch loader drift in package CI (r141-b) (#465). Speed up live DOM queries in the Node signed-out preview matrix (r141-a) (#466). Speed up shared Chrome screen audits in P3, P4 and P5 (r142-a) (#471). Reject missing or duplicate P5 groups and incomplete Settings sweeps (r142-b) (#470). Give the paper Results calendar one Tab stop and arrow navigation (r141-c) (#467). Filter long System change logs by send outcome (r142-d) (#468). Show Vienna years in multi-year Account chart readings (r142-c) (#469). Explain why each paper Curve value is estimated (r143-c) (#473). Catch missed Board privacy and read-only checks in P3 (r143-b) (#475). Reduce attribute work in signed-out Chrome captures (r143-a) (#476). Reject incomplete, misassigned and unexpected P6 browser evidence (r144-b) (#477). Keep open paper dashboard explanations visible on resize (r144-c) (#478). Overlap strict Chrome worker setup and diagnose CDP timeouts (r144-a) (#480). Check each Results budget click against its render reason (r145-b) (#481). Reuse civil date ordinals in the independent Results reference (r145-a) (#483). Keep grouped closes inside the Results summary chart (r145-c) (#482). Catch invalid P3 Board worker durations and setup fallbacks (r146-b) (#487). Reuse exact wall-clock conversions in paper Desk rendering (r146-a) (#485). Show the Vienna data date and distinguish the repeated hour on sign-out (r146-c) (#486). Reject empty and double-counted browser groups in P3–P5 (r147-b) (#489). Show both ages when Board numbers stop changing (r147-c) (#490). Speed up seeded Results layout comparisons (r147-a) (#491). Require a busy final host sample for Board and Results CI exceptions (r148-b) (#493). Keep paper Appearance aligned with the current tab’s theme (r148-c) (#494). Speed up Open matrix fixture setup and exact HTML lookups (r148-a) (#496). Keep invalid probe clocks from scaling Board and Results CI limits (r149-b) (#497). Speed up shared Results calendar date reads (r149-a) (#499). Explain why paper Results uses different trade counts (r149-c) (#498). Reject incomplete P3 Board long-task evidence (r150-b) (#501). Speed up the Today matrix without skipping renders (r150-a) (#502). Catch invisible tooltips and headings in P3 keyboard help (r151-b) (#504). The contract set is unchanged.",
        ],
      },
      {
        version: "261226111241.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-26",
        title: "Release 92 · #340, #341, #342, #442",
        changes: [
          "Release 92: Desk tab: less small print and clearer Today card (Tick F2/F5 follow-ups) (r104-a) (#340). Charts: one short interaction hint instead of gesture small print (Tick F2) (r104-c) (#341). Results tab: less small print, no duplicated hero figure (Tick F2 + #232 L1) (r104-b) (#342). Clarify Settings and System status rows and Events filters (r135-d) (#442). The contract set is unchanged.",
        ],
      },
      {
        version: "261225091454.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-25",
        title: "Release 91 · #437, #438, #439",
        changes: [
          "Release 91: Speed up board fixtures and UI checks and harden browser cleanup and offline writes (#437). Speed up History and Header-Nav CI checks and harden browser cleanup (#438). Speed up signed-out CI and cancel sibling shards on invalid reports (#439). The contract set is unchanged.",
        ],
      },
      {
        version: "261225074838.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-25",
        title: "Release 90 · #434, #435, #436",
        changes: [
          "Release 90: Speed up P3, P5 and Results browser checks and harden failure cleanup (#434). Speed up Desk sessions and Settings tests and harden browser cleanup (#435). Speed up Results and Desk tests and harden browser cleanup (#436). The contract set is unchanged.",
        ],
      },
      {
        version: "261225052729.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-25",
        title: "Release 89 · #425, #426, #427, #424, #431, #432",
        changes: [
          "Release 89: Speed up browser budget attribution and harden CI probe and quiet-host checks (#425). Speed up Results and static CI tests and harden offline input handling (#426). Speed up P4 and P6 browser checks and harden signed-out runners (#427). Harden release evidence and browser checks, speed up verification tests (#424). Speed up release and workflow checks and harden CI evidence handling (#431). Speed up account and History tests and harden browser cleanup (r132-b) (#432). The contract set is unchanged.",
        ],
      },
      {
        version: "261225011941.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-25",
        title: "Release 88 · #396, #400, #401, #402, #403, #404, #405, #406, #407, #410, #409, #411, #408, #412, #414, #415, #416, #417, #413, #419, #418, #422, #423, #420, #428, #429",
        changes: [
          "Release 88: Batch History and Phase B browser checks and harden Desk audits (#396). Speed up History and Settings suites and harden fleet and position checks (#400). Fix P3’s one-second fixture flake and batch Desk browser checks (#401). Speed up P5, History and Settings browser checks and harden teardown (#402). Recover collected CDP promises and harden browser CI (#403). Speed up board and account tests and harden UI and feed edge cases (#404). Speed up server contract and Open result tests and fix stale fixture sockets (#405). Speed up account history tests and harden retention, continuity and endpoint contracts (#406). Speed up board settings and feed tests and harden position claims and v1 validation (#407). Speed up history backfill and static checks and harden offline inputs (#410). Speed up browser budget tests and harden probe validation and quiet waits (#409). Speed up account and signed-out tests and cover retention and layout boundaries (#411). Speed up signed-out CI tests and harden browser sharding, scans and cleanup (#408). Speed up CI fixtures and harden release, preview and browser lock checks (#412). Speed up JoeDesk model and history tests and harden boundary cases (#414). Speed up Desk feed tests and harden board sweep, P6, and browser cleanup (#415). Speed up History and Settings browser checks and harden preview capture (#416). Speed up Results tests and harden fixture and gate validation (#417). Speed up P3/P5 browser fixtures and harden navigation, viewport checks, and cleanup (#413). Harden server history recovery and cut contract test runtime (#419). Harden board settings, fleet validation and gateway health while speeding up CI tests (#418). Speed up browser runner checks and harden CDP, worker reports and cleanup (#422). Speed up Desk and account tests and harden browser checks (r129-b) (#423). Harden JoeDesk contract validation and client feed recovery (#420). Fix shared tooltip teardown in CI and speed up feed and navigation checks (#428). Speed up board sweeps and harden browser preview capture (#429). The contract set is unchanged.",
        ],
      },
      {
        version: "261224111726.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-24",
        title: "Release 87 · #390, #391, #392, #393, #395",
        changes: [
          "Release 87: Protect retained history, harden offline writes and batch static checks (#390). Reduce browser CI round trips and harden CDP sessions and worker reports (#391). Overlap long UI and history checks and harden test teardown (#392). Speed up release-set verification and harden smoke checks, browser locks and board sweeps (#393). Speed up Settings, P6, header navigation and term-focus browser checks (r121-a) (#395). The contract set is unchanged.",
        ],
      },
      {
        version: "261224070413.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-24",
        title: "Release 86 · #387, #388",
        changes: [
          "Release 86: Speed up P3/P5 browser checks and harden board cleanup (#387). Speed up JoeDesk browser checks and harden reloads, fixtures and focus assertions (#388). The contract set is unchanged.",
        ],
      },
      {
        version: "261224002700.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-24",
        title: "Release 85 · #381, #382, #383, #385",
        changes: [
          "Release 85: Batch Chrome screen audits and harden browser CI helpers (#381). Speed up verification and smoke checks, stop cancelled browser lock waiters (#382). Speed up Results, History and P6 CI and tighten browser gate validation (#383). Speed up preview file checks and harden offline adoption and migration (#385). The contract set is unchanged.",
        ],
      },
      {
        version: "261223205457.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-23",
        title: "Release 84 · #364, #367, #365, #370, #371, #372, #376, #379, #378, #369, #368, #373, #374, #375, #377",
        changes: [
          "Release 84: Harden client routing, theme persistence, CalVer display, and sign-out handling (#364). Trim redundant frame waits in P4 and interactive browser checks (#367). Harden dashboard workers and keep gaps accurate across long histories (#365). Speed up P3 layout checks and stabilize browser orchestration (#370). Harden long-history recording, recovery and server read consistency (#371). Stabilize Board History timings and speed up P5 and P6 browser checks (#372). Trim redundant browser waits and navigations in Results, Settings and Desk (#376). Speed up Board fixtures, Phase B browser checks and PNG capture (#379). Speed up signed-out browser reloads, P3 navigation and preview CI (#378). Harden Desk and chart rendering for sparse histories and fast filter changes (#369). Preserve retained History through backup and harden release and Results tools (#368). Harden Results for long histories and Settings for concurrent saves (#373). Retain decision history and harden client navigation and fleet writes (#374). Harden fleet audits, atomic storage and replayable history backfills (#375). Harden offline data preparation and speed up release-set verification (#377). The contract set is unchanged.",
        ],
      },
      {
        version: "261223102446.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-23",
        title: "Release 83 · #350, #351, #349, #352, #353, #354, #355, #357, #356, #359, #358, #360, #362, #363, #361",
        changes: [
          "Release 83: Events: filter the decision timeline by desk and kind and count matching moments (#350). Speed up signed-out browser snapshots and recovery checks (#351). Stabilize history controls across state polls and delayed renders (#349). Preserve outage edges and desk provenance across history compaction (#352). Summarize pending settings changes and pinpoint validation errors (#353). Speed up browser width sweeps and rebalance P3 pull request workers (#354). Harden Account and History analytics across sparse and long windows (#355). Speed up the P5 Settings width sweep by overlapping resize frames and pointer checks (#357). Preserve backfill gap evidence and harden history storage and diagnostics (#356). Overlap CI preview negatives with the full browser captures (#359). Harden fleet normalization, audit diagnostics and board settings validation (#358). Harden Results, performance and formatting for long, sparse histories (#360). Protect account history during recovery and harden server request handling (#362). Speed up P6 phone checks and Results zone subsets (#363). Harden client polling, worker recovery and sparse board state (#361). The contract set is unchanged.",
        ],
      },
      {
        version: "261222092530.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-22",
        title: "Release 82 · #346, #347",
        changes: [
          "Release 82: CI speed: faster ci.yml (r105-a) (#346). Decision timeline in events view (r105-c) (#347). The contract set is unchanged.",
        ],
      },
      {
        version: "261221211913.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-21",
        title: "Fix r78 review findings: USD average size, Results coverage window, and History streak",
        changes: [
          "Release 81: Fix r78 review findings: USD average size, Results coverage window, and History streak (#343). The contract set is unchanged.",
        ],
      },
      {
        version: "261221022505.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-21",
        title: "Release 80 · #336, #337, #338",
        changes: [
          "Release 80: Results: best and worst trade (r101-a) (#336). Desk: open positions count per desk (r101-b) (#337). Fix JOED-173 fix3 snapshot timeout under release local checks (r103-a) (#338). The contract set is unchanged.",
        ],
      },
      {
        version: "261220144810.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-20",
        title: "Release 79 · #333, #334",
        changes: [
          "Release 79: Desk: per-desk time since last trade (r99-a) (#333). Account: max drawdown over selected range (r99-b) (#334). The contract set is unchanged.",
        ],
      },
      {
        version: "261220084908.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-20",
        title: "Release 78 · #316, #317, #318, #322, #312, #315, #319, #320, #324, #326, #327, #328, #329, #330, #331, #321",
        changes: [
          "Release 78: Speed up board fixtures and Account hero browser checks (r91-b) (#316). Speed up the P5 gate browser checks by 24% locally (r92-b) (#317). Speed up phase-b browser checks by reusing settled Desk views (r92-a) (#318). r94-b · Speed up P3 Desk browser sessions (#322). Show average up and down days in the visible Account window (#312). Show open paper positions ahead, behind and average size by desk (r91-a) (#315). Show average win, average loss and current streak in Results (r93-a) (#319). r93-b · Show up and down days and the current streak in History (#320). r95-a · Speed up P3 header navigation browser checks (#324). r95-b: Speed up Board and Results browser budget checks (#326). r96-a: Speed up Chrome startup, CDP commands and page setup (#327). r96-b: Speed up browser contract smoke and Results gate orchestration (#328). r97-b · Speed up P5 Settings browser checks (#329). r97-a · Speed up P6 viewport and signed-out browser checks (#330). CI: run release-set and docker on hosted Ubuntu (agm2 runner starvation) (#331). Settings: show closed paper trade coverage (r94-a) (#321). The contract set is unchanged.",
        ],
      },
      {
        version: "261219152704.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-19",
        title: "Release 77 · #305, #308, #313, #307, #310, #311",
        changes: [
          "Release 77: Speed up P3 History and Desk browser checks (#305). Speed up static board UI checks by removing redundant scans and copies (#308). r90-b · Speed up P4 Results browser checks (#313). Results: show closed paper trades by desk in Trade profile (r88-a) (#307). History: show the best and worst days without reporting gaps (r89-a) (#310). r89-b — Show paper history coverage in Settings (#311). The contract set is unchanged.",
        ],
      },
      {
        version: "261219092917.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-19",
        title: "Release 76 · #295, #296, #299, #292, #293, #297, #304, #303, #300, #301",
        changes: [
          "Release 76: Speed up P6 browser checks and preserve all 18 screenshots (r82-a) (#295). r80-a: Reduce repeated work in the signed-out browser gate (#296). r83-a: Speed up synthetic preview capture in CI (#299). Rank desks by euro change in the visible History window (r81-b) (#292). r83-b · Summarize feed and broker readiness in Settings (#293). Results: show Long vs Short in Trade profile (r84-a) (#297). r87-a · Speed up the P5 Settings browser gate (#304). r86 · Retain paper history without age pruning, isolate desk faults and import historical observations (#303). Account · Show distance from the visible window high (r85-a) (#300). Desk: Show the largest symbol’s share and oldest open position (r84-b) (#301). The contract set is unchanged.",
        ],
      },
      {
        version: "261219032050.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-19",
        title: "Release 75 · #285, #286, #287, #288, #290, #291",
        changes: [
          "Release 75: r78-a · Speed up the P4 Results browser gate (#285). r79-b: Speed up the package CI test suites (#286). Speed up P3 browser checks by balancing groups and reusing sweep settings (#287). Results: show top winning and losing symbols (r80-b) (#288). Show Long, Short and net exposure in Desk open positions (r81-a) (#290). r82-b · Show up days and the current streak in the Account window (#291). The contract set is unchanged.",
        ],
      },
      {
        version: "261218211634.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-18",
        title: "Release 74 · #275, #276, #284, #277, #278, #279, #280, #281",
        changes: [
          "Release 74: Cut CI preview time by 39.5% locally with parallel proxy and actor captures (#275). Run signed-in P6 desktop and phone checks in parallel on 4+ CPUs (#276). r78-b · Speed up the P5 Settings browser gate (#284). Show best and worst days in the visible Account window (#277). History: summarize daily moves in the visible window (#278). Results: summarize active trading days in Trade profile (r76-b) (#279). r77-b · Show paper desk check-ins and runtime status in Settings (#280). Desk: Show unrealized P&L movers for open paper positions (#281). The contract set is unchanged.",
        ],
      },
      {
        version: "261218154345.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-18",
        title: "Release 73 · #273, #265, #268, #270, #271",
        changes: [
          "Release 73: Cut signed-out PR browser time by 16.5% with a third browser slot (#273). Show maximum drawdown and recovery for the visible History window (#265). Show a Trade profile for the selected Results period and desks (#268). Show open paper exposure and concentration in Desk positions (#270). Show feed and broker freshness in Settings (#271). The contract set is unchanged.",
        ],
      },
      {
        version: "261218113405.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-18",
        title: "Release 72 · #266, #269",
        changes: [
          "Release 72: Stabilize the History pinch check and speed up functional PNG captures (#266). Show highs, lows and the biggest drop in the visible Account window (#269). The contract set is unchanged.",
        ],
      },
      {
        version: "261218074104.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-18",
        title: "Release 71 · #262, #264",
        changes: [
          "Release 71: Speed up browser CI with parallel signed-out widths under one lock (#262). Show gross, fees and net by symbol in paper Results (#264). The contract set is unchanged.",
        ],
      },
      {
        version: "261218031828.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-18",
        title: "Compare today’s closed paper trades with the week on each desk",
        changes: [
          "Release 70: Compare today’s closed paper trades with the week on each desk (#261). The contract set is unchanged.",
        ],
      },
      {
        version: "261217222823.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-17",
        title: "Show elapsed time and gaps in Desk sparklines",
        changes: [
          "Release 69: Show elapsed time and gaps in Desk sparklines (#259). The contract set is unchanged.",
        ],
      },
      {
        version: "261217172825.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-17",
        title: "Show what happened and what to check next on each paper desk",
        changes: [
          "Release 68: Show what happened and what to check next on each paper desk (#257). The contract set is unchanged.",
        ],
      },
      {
        version: "261217135658.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-17",
        title: "Show each desk’s latest paper trades and after-fee outcomes",
        changes: [
          "Release 67: Show each desk’s latest paper trades and after-fee outcomes (#254). The contract set is unchanged.",
        ],
      },
      {
        version: "261217102040.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-17",
        title: "Release 66 · #251, #253, #252",
        changes: [
          "Release 66: Explain incomplete desk totals and surface rollback and Account History failures (#251). Speed up browser CI with CPU-limited parallel groups and exact DOM reuse (#253). Speed up package tests, OCI builds and release-set verification (#252). The contract set is unchanged.",
        ],
      },
      {
        version: "261217032824.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-17",
        title: "Withhold incomplete desk totals and correct feed ages and Account History headers",
        changes: [
          "Release 65: Withhold incomplete desk totals and correct feed ages and Account History headers (#249). The contract set is unchanged.",
        ],
      },
      {
        version: "261216172247.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-16",
        title: "r64: UX polish (Tick r63 L1 + remaining P-items)",
        changes: [
          "Release 64: r64: UX polish (Tick r63 L1 + remaining P-items) (#247). The contract set is unchanged.",
        ],
      },
      {
        version: "261216102805.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-16",
        title: "Release 63 · #242, #244",
        changes: [
          "Release 63: JoeDesk UX r63-a: Results absorbs History (Curve), Desk · Results nav (#242). JoeDesk UX r63-b: Desk home order and scope lines (#244). The contract set is unchanged.",
        ],
      },
      {
        version: "261216032215.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-16",
        title: "Release 62 · #238, #239, #240",
        changes: [
          "Release 62: JoeDesk UX r62-b: Results: Trades tile instead of repeated Result (#238). JoeDesk UX r62-a: Desk polish: info popover, tap targets, empty space (#239). JoeDesk UX r62-c: Settings: section list follows scroll (#240). The contract set is unchanged.",
        ],
      },
      {
        version: "261215163345.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-15",
        title: "Release 61 · #234, #233, #232, #231",
        changes: [
          "Release 61: JoeDesk UX a: header freshness pill and Desk caveats (#234). JoeDesk UX b: Settings and System split (#233). JoeDesk UX c: Results tiles and phone collapsed cards (#232). JoeDesk UX d: phone first screen: Today and desks first (#231). The contract set is unchanged.",
        ],
      },
      {
        version: "261215112047.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-15",
        title: "Release 60 · #221, #224, #225, #222, #223, #226, #227, #228, #229",
        changes: [
          "Release 60: Keep Results feed health intact on exact retries after Vienna midnight (#221). CI: shard browser tests and skip them for server-only changes (#224). CI: revert browser sharding, keep server-only skip (#225). Results: end the Day chart at the finished day’s exact close (#222). Settings: keep keyboard focus visible in long change reviews (#223). Account: keep the range change and chart on the headline snapshot (#226). Keep History tooltips and crosshairs inside the visible window (#227). Desk and Settings: stop showing board receipt ages as broker checks (#228). Withhold account balances observed after snapshot generation (#229). The contract set is unchanged.",
        ],
      },
      {
        version: "261214071025.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-14",
        title: "Focused Settings sections, early upload rejection, accurate History dates",
        changes: [
          "Release 59: Settings (#216) moves keyboard focus to the destination heading when a section link or Desk's \"set in Settings\" link opens a section, so the next Tab continues there. Inbox writes (#217) reject an over-limit declared Content-Length with 413 before waiting for the body, while chunked writes remain bounded as bytes arrive. History (#218) dates snapped observed values at their observation instant so the tooltip timestamp, crosshair and values agree; all-estimated gaps keep their interpolated pointer time. The contract set is unchanged.",
        ],
      },
      {
        version: "261213220421.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-13",
        title: "Clear fallback times, protected Fleet evidence, visible saved drafts",
        changes: [
          "Release 58: Account and History (#211) label repeated Vienna fallback-hour timestamps with CEST or CET across tooltips, axes, accessibility, comparisons and event text, while fallback-day axis labels stay clear. Fleet audit (#212) rejects an invalid complete stored action log before serving or bounded-ring truncation, so propagation cannot silently erase its evidence. Settings (#213) says whether the current draft is saved in this browser and asks before a reload, close or navigation loses changes that are neither saved nor sent. The contract set is unchanged.",
        ],
      },
      {
        version: "261213152118.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-13",
        title: "Durable drafts, distinct fallback times, resilient Fleet recovery",
        changes: [
          "Release 57: Settings (#206) keeps a fleet-settings draft when a newer version is saved, names that version, marks same-setting conflicts and requires review again; saved release-56 drafts are migrated when possible or retained with an explanation. Results (#207) labels repeated Vienna fallback-hour times with CEST or CET so the two real instants stay distinct. Fleet Config (#208) keeps an already-committed normalized config available and enforced while a stranded audit write remains pending for retry and can later finalize. The contract set is unchanged.",
        ],
      },
      {
        version: "261213080134.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-13",
        title: "Honest trailing gaps, current config, named settings",
        changes: [
          "Release 56: Account (#201) tooltips no longer show the last recorded euro value inside a visible trailing no-data interval after recording stops; Fleet Config (#202) reports a valid unrejected static revision as current with its real age instead of calling it fresh; Settings (#203) uses the page's setting names in the change log and send messages. The contract set changes to revision 12: Fleet Config healthz adds the state current, and external smoke checks must accept current.",
        ],
      },
      {
        version: "261212190328.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-12",
        title: "Actionable Settings, honest gaps, executor closes",
        changes: [
          "Release 55: Settings (#196) keeps reasons for refused fleet-setting changes at their fields until fixed; Account (#197) tooltips no longer borrow a recorded close from inside a visible history gap; Results (#198) keeps the executor's own daily close for every finished day and uses the board's last exact observation only where none was supplied. This corrects release 54's note: release 54 (#192) also replaced supplied producer daily closes that differed from the board's last exact observation although its note mentioned only omitted ones. The contract set is unchanged.",
        ],
      },
      {
        version: "261212040337.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-12",
        title: "Scannable releases, proven Today bases, exact closes",
        changes: [
          "Release 54: Settings keeps the six newest About releases visible and puts older history in a collapsible disclosure; Today percentage now requires a valid shared receipt instant for its starting cells; an exact per-desk close ledger lets Results use observed daily closes when producer summaries omit them without carrying money across unobserved days. Follow-up #194 removes closed older-release rows from layout and makes manual refresh wait for its pending render, preserving the Settings-overlap and period-hint browser gates. The contract set is unchanged.",
        ],
      },
      {
        version: "261211103635.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-11",
        title: "Stronger Settings tests, correct bases and strict inbox bytes",
        changes: [
          "Release 53: the real board Settings modules now run under plain Node in the test suite (test-only; board behavior is unchanged); History treats a row whose only number is Open result as the start of its bookkeeping basis, so Results cuts at the actual boundary; malformed UTF-8 bytes on the data and Results inboxes are durably rejected without replacing the exact last-good snapshots. The contract set is unchanged.",
        ],
      },
      {
        version: "261210192410.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-10",
        title: "Named phone results, exact starts, resilient feeds",
        changes: [
          "Release 52: phone position rows name their Open result figure; Settings account starts keep every safely representable cent exact in the Since start comparison and basis; aborted authenticated inbox uploads leave last-good feed health and rejection storage unchanged, while complete invalid payloads remain durable rejections. The contract set is unchanged.",
        ],
      },
      {
        version: "261209215452.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-09",
        title: "Aligned signed-out grids and clearer holdings",
        changes: [
          "Release 51: signed-out section labels no longer shift board grids; Positions and Kept holdings separate shared price health from row-level Today's-result precision, keep healthy closed summaries quiet, and show short quantities without a duplicate minus; Desk changes omit producer valuation sentences and render v2 reason codes in the board's words; the whole-account base-currency chip keeps its spaces. The contract set is unchanged.",
        ],
      },
      {
        version: "261209142652.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-09",
        title: "Clearer phone market, stricter Results and inbox",
        changes: [
          "Release 50: on phones the collapsed New York market state gets its own quiet line; Results rejects duplicate daily summaries for the same date and keeps the last good payload through restart; inbox posting fails closed when its token secret cannot be read. Contract revision 11 only rejects more, so its contract-set digest changes to 43bb2a6290c57382ad7c73f45325e2e85b87474da0258947e01b8ca227b32f2f; JOED-149 participants re-vendoring revision 11 target that digest.",
        ],
      },
      {
        version: "261209003050.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-09",
        title: "Safer History, exact large values, clearer dates",
        changes: [
          "Release 49: History rejects a persisted envelope when its generatedAt and receivedAt receipt clocks disagree; exact account values beyond signed 64-bit are preserved; on tablet and phone, a position update from another day names that day in the holding line.",
        ],
      },
      {
        version: "261208140953.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-12-08",
        title: "Positions updates name their day",
        changes: [
          "Release 48: the Positions Updated column names its day when an update is not from today, and Fleet audit keys stay unique as invariant hardening.",
        ],
      },
      {
        version: "261119221928.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-11-19",
        title: "Inconclusive CI speed checks on an overloaded machine",
        changes: [
          "Release 47 changes only a CI check: a speed check measured while the build machine is still overloaded is reported as inconclusive instead of failing; board behaviour is unchanged.",
        ],
      },
      {
        version: "261111154448.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-11-11",
        title: "Faster signed-out CI checks and nightly Results coverage",
        changes: [
          "Release 46 changes only CI checks: faster signed-out checks and Results coverage split into a nightly run; board behaviour is unchanged.",
        ],
      },
      {
        version: "261109023132.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-11-09",
        title: "Steadier CI timing checks",
        changes: [
          "Release 45 changes only CI checks; board behaviour is unchanged.",
        ],
      },
      {
        version: "261104111323.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-11-04",
        title: "Honest account chart gaps",
        changes: [
          "History thinned to save space now stays connected; only real outages and unavailable values show as gaps.",
          "History thinned before this release keeps its old gaps until it ages out within 14 days.",
        ],
      },
      {
        version: "261101023838.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-11-01",
        title: "Clear signed-out figures after returning",
        changes: [
          "When your sign-in expires, keep clearly frozen figures, including after returning with Back or Forward, and reload to sign in again.",
        ],
      },
      {
        version: "261031052151.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-31",
        title: "Clear signed-out notice",
        changes: [
          "When your sign-in expires, keep clearly frozen figures and reload to sign in again.",
        ],
      },
      {
        version: "261030154842.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-30",
        title: "Faster Results switching",
        changes: [
          "Switch Results views faster while keeping rows readable.",
        ],
      },
      {
        version: "261030085000.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-30",
        title: "Exact Results dates and clearer missing values",
        changes: [
          "Keep Results dates and trade ordering correct, even for records from very distant years.",
          "Read one clear reason for missing Cash and honest wording for missing desk values.",
          "Get steadier release speed checks by running browser checks one job at a time and recording machine load.",
        ],
      },
      {
        version: "261029192345.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-29",
        title: "A clearer board and natural charts",
        changes: [
          "See the whole account’s value at the top, with a stock-app chart from 1D to All and an overview strip.",
          "Explore History in Change mode with a minimap, natural pan and zoom, and Auto, Max or Custom axes.",
          "Read dated Desk results with Last session, one market-day bar and labelled session bars for each desk.",
          "Explore redesigned Results by period, desk, calendar day and trade, with links back to the same view.",
          "Use the quieter header, the Settings gear and the phone bottom bar to move around the board.",
          "Get one honest reason for each missing number, with fewer repeated warnings and no empty chart box.",
          "Set the account’s starting amount and date in Settings to give Since start a known basis.",
          "Build account history from newly recorded values, with daily closes for longer chart ranges.",
        ],
      },
      {
        version: "261029075623.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-29",
        title: "Reliable settings and accessible Results",
        changes: [
          "Enforce saved KEEP changes at once, including after save failures and on retained data.",
          "Recover from stalled downloads and keep the board clock accurate.",
          "Keep settings readable when the saved file’s key order changes.",
          "Show position lists and Results that accurately describe holdings.",
          "Keep settings fields visible, money and percentages exact, and help text consistent with the board.",
          "Accept release verification evidence only from GitHub itself.",
          "Make Results usable with a keyboard and screen reader, including at 320 px.",
          "Prevent other sites from framing the board.",
          "Keep masked not-exact values from turning the board red and describe capture honestly during a halt.",
        ],
      },
      {
        version: "261028202622.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-28",
        title: "Clearer states and easier history",
        changes: [
          "Keep last-good values tied to their original observations, even when the feed repeats old data.",
          "Warn in the header when a desk's own numbers are stale or frozen, and describe not-exact values consistently.",
          "Show settings outages honestly, preserve drafts, show exact capital caps, and keep saved limits if the settings file goes missing.",
          "Show complete history tooltips and let keyboard users inspect chart points and reopen explanations.",
          "Open trade details for every accepted company name and show very small prices instead of zero.",
        ],
      },
      {
        version: "261028081016.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-28",
        title: "Honest dashes and steadier desk cards",
        changes: ["Keep deliberately withheld desk values informational and show the correct Vienna time for Today.", "Keep keyboard focus and open tips when desk rankings change."],
      },
      {
        version: "261027124551.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-27",
        title: "Old data stops counting",
        changes: ["Keep late or frozen feed values visibly marked and out of totals and percentages.", "Show a dash after an hour; explain unavailable current money on Results."],
      },
      {
        version: "261026232616.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-26",
        title: "Honest desk values",
        changes: ["Keep uncertain values out of last-good history and Today within its New York day.", "Mark estimated desk Today values wherever they appear."],
      },
      {
        version: "261026070713.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-26",
        title: "Faster Results",
        changes: ["Keep switching Results periods fast as the trade history grows.", "Show a dash for values that are not exact; keep outage values out of totals and hide them after an hour."],
      },
      {
        version: "261025221940.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-25",
        title: "Exact desk and position values",
        changes: ["Show exact desk money and position values, with percentages when their base is known.", "Explain unavailable values and retain each position's own observation age."],
      },
      {
        version: "261025144826.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-25",
        title: "Calmer outage view",
        changes: ["Explain a shared broker outage once per section, with labelled dashes and distinct reasons beside their fields.", "Keep each retained observation’s age and the icon and short reason in collapsed phone summaries."],
      },
      {
        version: "261023155418.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-23",
        title: "Performance at a glance",
        changes: ["Show Today and Since start side by side, in euros and percent, with desks ranked by result.", "Keep shared data status in one board caption, and explain Results metrics through small info buttons.", "Keep paired Results values inside their cards, chart tips opaque, and term underlines faint."],
      },
      {
        version: "261023100632.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-23",
        title: "Calm status line",
        changes: ["Show one calm status line: neutral Live, a short red label, and the problem sentence once.", "Fall back to snapshot age when a desk has no heartbeat, and show it only when stale."],
      },
      {
        version: "261021113113.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-21",
        title: "Calmer broker check-ins",
        changes: ["Show Broker unsure during a brief gap in the broker check-in.", "Keep missing money red when the broker check age is unknown or reaches three minutes."],
      },
      {
        version: "261021083537.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-21",
        title: "Reliable checks for a settled board",
        changes: ["Keep valid Fleet Config current between changes.", "Wait for fresh data and history and an observed broker confirmation before release checks."],
      },
      {
        version: "261021015923.0.0",
        versionScheme: "inspr-calver-3",
        date: "2026-10-21",
        title: "Calmer desk values and a safer cut-over",
        changes: ["Keep desk values calm while exact values are not available yet.", "Migrate the existing Fleet Config with an audited update of required KEEP symbols."],
      },
      {
        version: "26.09.21.12.00",
        date: "2026-09-21",
        title: "Decision pulse makes the household legible",
        changes: [
          "Add a compact household strip for virtual busy count, KEEP scope, and the J + Joe + Joel rollup.",
          "Surface each desk's short happened/next learning line before the detailed card timeline.",
        ],
      },
      {
        version: "26.09.14.17.40",
        date: "2026-09-14",
        title: "Clear reasons and steadier accounting status",
        changes: [
          "Explain each status light in one short line; read more expands diagnostics in place.",
          "Keep carried balances and pending DAY data yellow when equity remains usable.",
        ],
      },
      {
        version: "26.09.14.17.08",
        date: "2026-09-14",
        title: "Keep the board available when OPEN marks recover",
        changes: ["Accept the existing producer method for execution-owned OPEN values in the browser.", "Keep traffic lights and session DAY estimates available as current marks recover."]
      },
      {
        version: "26.09.14.16.32",
        date: "2026-09-14",
        title: "One accounting light, details when needed",
        changes: [
          "Show one compact accounting traffic light; open the information control for diagnostics.",
          "Keep stale and unavailable data distinct as snapshots age, including during the trading session.",
          "Label fallback DAY values as session estimates with their actual reference time.",
        ],
      },
      {
        version: "26.09.12.20.36",
        date: "2026-09-12",
        title: "Valuation age stays visible",
        changes: [
          "Show the age of retained valuation inputs separately from a healthy Gateway or a fresh producer heartbeat.",
          "Keep Gateway and accounting warnings visible; missing DAY and OPEN values remain explicitly unavailable.",
        ],
      },
      {
        version: "26.09.12.12.54",
        date: "2026-09-12",
        title: "Carried balances stay distinct from observations",
        changes: [
          "Keep the last verified desk balances visible while current valuation inputs are unavailable.",
          "History leaves carried spans to the gray dotted gap display instead of recording them as fresh observations.",
        ],
      },
      {
        version: "26.09.12.12.03",
        date: "2026-09-12",
        title: "OPEN follows the owned trading lots",
        changes: [
          "Accept verified OPEN values calculated from execution-owned lots, current broker marks, and explicit EUR conversion.",
          "KEEP holdings and unproved ownership remain excluded; incomplete data stays clearly unavailable.",
        ],
      },
      {
        version: "26.09.12",
        date: "2026-09-12",
        title: "DAY and OPEN say what they know",
        changes: [
          "DAY appears only with explicit EUR source evidence from IB DailyPnL or a durable start-of-day virtual-equity baseline.",
          "OPEN uses complete desk-level IB unrealized P&L and a matching household rollup when the producer supplies it.",
          "Healthy-Gateway gaps are labelled as not wired or baseline-pending; Gateway outages remain visibly distinct.",
        ],
      },
      {
        version: "26.09.11",
        date: "2026-09-11",
        title: "Fleet Config reaches the paper fleet safely",
        changes: [
          "Diff and Confirm now guard every Fleet Config propagation from the back plane.",
          "Each propagation writes a new shared revision for Amy and desks plus a durable, SSO-attributed outcome containing changed-key names only.",
          "The plane shows success and failure toasts and the latest propagation records without logging config values.",
          "Secret slots show redacted agenix and Janus capability/path references only; credential values and rotation stay outside JoeDesk.",
        ],
      },
      {
        version: "0.8.0",
        date: "2026-09-11",
        title: "Fleet Config, explained on the back",
        changes: [
          "The whole JoeDesk board flips as one card between the trading view and Fleet Config.",
          "Technical controls and plain-language explanations stay side by side, with selection-bound preview fields.",
          "Diff, Confirm and Save Preview are browser-local; Propagate clearly points to HOSTD-49/50 until delivery is connected.",
        ],
      },
      {
        version: "0.7.7",
        date: "2026-09-11",
        title: "Phone layouts remember their order",
        changes: [
          "Keep a separate tile order on your phone while preserving your desktop arrangement.",
          "Save and restore phone order with named layouts, including after reloads or screen-size changes.",
          "Automatic resizing stays separate from manual edits, so it does not create unsaved-change prompts.",
        ],
      },
      {
        version: "0.7.6",
        date: "2026-09-11",
        title: "Continuous History, clear evidence",
        changes: [
          "Gray dotted lines connect missing History spans and carry the last value; an assumed €5,000 start is explicitly marked.",
          "Observed desk values stay solid green, blue and brown. Estimates never change stored history, P&L or comparisons.",
          "The same gap policy applies to every desk and time range, with readable calendar labels and a line-meaning legend.",
        ],
      },
      {
        version: "0.7.5",
        date: "2026-09-11",
        title: "Layouts that remember your work",
        changes: [
          "Return to your last layout, save changes in place, or save a separate named arrangement.",
          "Switching, resetting, deleting and overwriting layouts protect unsaved work with clear confirmations.",
          "Layout and Settings use compact SVG controls with accessible labels and keyboard focus.",
        ],
      },
      {
        version: "0.7.4",
        date: "2026-09-11",
        title: "Readable History at every size",
        changes: [
          "History labels adapt from weekday and time to days, weeks, months and years in Europe/Vienna.",
          "Subtle calendar boundaries replace unexplained trading-session shading.",
          "Chart sizing stays stable across phone, desktop and saved tile layouts, keeping labels clear of the frame.",
        ],
      },
      {
        version: "0.7.3",
        date: "2026-09-11",
        title: "Desk equity and accessible J history",
        changes: [
          "Virtual desk equity is primary; whole paper-account NAV, including KEEP holdings, is shown separately.",
          "Captured J-family results appear in History with shared desk and time filters, on their own native-currency scale.",
          "Supplied Open P&L is accepted, and restored desk accounting no longer carries an unavailable warning just because captured history remains available.",
        ],
      },
      {
        version: "0.7.2",
        date: "2026-09-11",
        title: "Account equity and captured J history",
        changes: [
          "Paper account equity remains visible when a desk has incomplete accounting, with KEEP holdings clearly included.",
          "J shows captured results and an actual-timestamp history curve, calculated from family-owned fills using FIFO and recorded fees.",
          "Partial coverage, native currency and unavailable complete totals stay explicit; existing desk history is preserved.",
        ],
      },
      {
        version: "0.7.1",
        date: "2026-09-11",
        title: "Comparable desk history",
        changes: [
          "History separates changed calculations so older Joel values cannot distort the current chart.",
          "Earlier observations remain stored, with a clear explanation when they are excluded from comparisons.",
          "J reporting periods and gaps remain intact while other desks keep updating.",
        ],
      },
      {
        version: "0.7.0",
        date: "2026-09-10",
        title: "Verified reporting periods",
        changes: [
          "Desk figures show the verified reporting start date and supplied fee and currency basis.",
          "J-family reporting identifies J + J2–J5 while keeping Joe and Joel separate.",
          "History and comparisons keep earlier unverified results separate from the new reporting period.",
          "Unavailable desk figures remain gaps in history while other desks continue updating.",
        ],
      },
      {
        version: "0.6.1",
        date: "2026-09-10",
        title: "One canonical board address",
        changes: [
          "Opening /joe now permanently redirects to /joe/ while keeping the query string.",
          "The board declares /joe/ as its document base so relative assets and data load consistently.",
        ],
      },
      {
        version: "0.6.0",
        date: "2026-09-10",
        title: "Clearer supplied positions",
        changes: [
          "Position values use their supplied currency; missing values remain unavailable.",
          "Explicit legacy holdings are labeled as excluded from Stage-0 accounting.",
          "Incoming position rows are validated, with distinct incomplete and empty coverage.",
        ],
      },
      {
        version: "0.5.0",
        date: "2026-09-10",
        title: "History that holds up and clearer desk activity",
        changes: [
          "History survives failed refreshes with a Retry control; sparklines follow the selected time range.",
          "Desk cards explain supplied actions and learning state, with a timeline of changes observed by this browser.",
          "Compare desks over shared timestamps, with explicit missing data and taller default desktop tiles.",
        ],
      },
      {
        version: "0.4.1",
        date: "2026-09-10",
        title: "Clearer values and a readable phone layout",
        changes: [
          "Paper capital is labeled clearly; unavailable Day P&L and position data are no longer mistaken for zero or none.",
          "The last valid snapshot stays visible through refresh failures, with advancing age and distinct heartbeat status.",
          "Narrow screens stack tiles automatically while preserving desktop layouts and readable controls.",
        ],
      },
      {
        version: "0.4.0",
        date: "2026-09-10",
        title: "JoeDesk becomes independent",
        changes: [
          "JoeDesk now owns its application, data contracts, tests and releases in a dedicated repository.",
          "Existing board address, sign-in protection, inbox and saved layouts remain compatible.",
        ],
      },
      {
        version: "0.3.0",
        date: "2026-09-10",
        title: "Compact board and personal layouts",
        changes: [
          "Grid columns, row height, tile padding and gaps saved with each named layout.",
          "Compact SVG header and Layout menu replace the introductory strip and toolbar.",
          "Bright, Dark and System themes apply across widgets and history charts.",
        ],
      },
      {
        version: "0.2.0",
        date: "2026-09-10",
        title: "Board UX polish",
        changes: [
          "All three desks can show in history at once, with an All bots toggle and clearer Desks vs Range controls.",
          "Named layout save, load, rename, and delete; default layout stays available.",
          "Footer version history, US RTH shading, today marker, and more comfortable grid spacing.",
        ],
      },
      {
        version: "unversioned milestone",
        date: "2026-09-09",
        title: "Configurable GridStack household board",
        changes: [
          "Draggable and resizable widget grid with automatic layout persistence across reloads.",
          "Canonical host gate extended for cs0, Tailscale mesh, and localhost.",
        ],
      },
      {
        version: "unversioned milestone",
        date: "2026-09-09",
        title: "History time axis and zoom",
        changes: [
          "Chart.js history with real timestamps, wheel or pinch zoom, and shift-drag pan.",
        ],
      },
      {
        version: "unversioned milestone",
        date: "2026-09-08",
        title: "Household history chart",
        changes: [
          "Inbox-backed equity history from /joe/history.json with desk series and sparklines.",
          "Private split-flap household board replacing the public drill card.",
        ],
      },
      {
        version: "unversioned milestone",
        date: "2026-09-02",
        title: "Household money page",
        changes: [
          "English household money view with Tabler layout for the three desks.",
        ],
      },
      {
        version: "unversioned milestone",
        date: "2026-08-27",
        title: "Joe board at /joe/",
        changes: [
          "First static Joe paper-trading board shipped on hostdash.",
        ],
      },
    ],
  });
}());
