# JoeDesk

Standalone Joe household paper-trading desk: static `/joe/` UI plus a small Node inbox server. Paper projection only — no broker access, no order placement.

**Candidate version:** `270102180049.0.0` (`inspr-calver-3`, stable sequence 112), reserved once at `2027-01-02T18:00:49Z`. Show observed date ranges for Curve changes across missing dates (r193-c) (#682). Reuse retained JSON for unchanged signed-out Node preview trees (r194-a) (#686). Run the 15 missing navigation tests in package CI (r194-b) (#687). Show which paper trades count toward each desk’s win rate (r194-c) (#688). Run 15 existing navigation, System and Account start tests in the Settings entry (r195-c) (#689). Validate P3–P5 worker checks before compacting passes (r195-b) (#690). Walk mixed preview selector lists once per subtree (r195-a) (#691). No release-112 ticket is recorded. `release.json` is authoritative for this candidate.

**Last deployed release:** `inspr-calver-3` / `270102122417.0.0` / sequence 111,
published on `main` at `9875185bb0ea2045f8c41dfbc170e4bd8f7ea478` by PR #685 and
live on csb0 since 2027-01-02 14:23 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Both `previous_release` and `last_deployed_release` record sequence 111, with disposition `deployed` and
`deployed: true` on `previous_release`.
Sequence 110 (`270102092053.0.0`) was published on `main` at `36df766b6cc980bd1837c21657ff29c43150b3e9` by PR #680 and
live on csb0 since 2027-01-02 11:53 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 109 (`270102064726.0.0`) was published on `main` at `9da34530ff941ced121b7271e72b008c90270495` by PR #677 and
live on csb0 since 2027-01-02 09:31 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 108 (`270101180929.0.0`) was published on `main` at `9bb1ece0cb90ca68575c6f8298926dfc3f1ddc94` by PR #669 and
live on csb0 since 2027-01-02 07:24 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 107 (`270101134117.0.0`) was published on `main` at `30412ddc76439170a1cc84cec1ddb10d5e750f50` by PR #660 and
live on csb0 since 2027-01-01 18:25 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 106 (`270101075441.0.0`) was published on `main` at `f38c4e2165815f5e32f02955defac3ff58e75c45` by PR #652 and
live on csb0 since 2027-01-01 14:23 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 105 (`261231224818.0.0`) was published on `main` at `4f5b29c64fb2c1158566a3866f1c27e4faf7b11b` by PR #647 and
live on csb0 since 2027-01-01 08:20 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 104 (`261231185646.0.0`) was published on `main` at `61411874626d26f19e88d28f6f0848997bbc9c97` by PR #642 and
live on csb0 since 2026-12-31 23:28 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 103 (`261231164327.0.0`) was published on `main` at `ecbedc0ec3d9026c925f64f97d9f134b31fc40ba` by PR #637 and
live on csb0 since 2026-12-31 19:42 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 102 (`261231134439.0.0`) was published on `main` at `bb16072f827216114eae73f5ad9180ac8d6083bc` by PR #632 and
live on csb0 since 2026-12-31 17:29 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 101 (`261231095647.0.0`) was published on `main` at `f5dd04411656c5f1009e76fdd38c06c11742e2fb` by PR #627 and
live on csb0 since 2026-12-31 14:28 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 100 (`261231013149.0.0`) was published on `main` at `0b51014004a0a99ba70f93c584822961180dcc89` by PR #618 and
live on csb0 since 2026-12-31 10:26 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 99 (`261230191424.0.0`) was published on `main` at `7deec7e343b93db1443361bb74159867579388cb` by PR #611 and
live on csb0 since 2026-12-30 23:28 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 98 (`261230141016.0.0`) was published on `main` at `cf50747b65d81f141d7521d9a5adc332f97f836f` by PR #601 and
live on csb0 since 2026-12-30 19:28 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 97 (`261230084158.0.0`) was published on `main` at `2ef6dbb8a293832cd13cef370fc7de16bc1fe5d0` by PR #591 and
live on csb0 since 2026-12-30 14:28 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 96 (`261229204934.0.0`) was published on `main` at `6de15a0fbf8d62e3f9c05f06afa87400844e2192` by PR #578 and
live on csb0 since 2026-12-30 00:27 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 95 (`261229100556.0.0`) was published on `main` at `5d82f7b55a3b3870533a952e20cbdca1f31d28ab` by PR #558 and
live on csb0 since 2026-12-29 12:51 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 94 (`261229022543.0.0`) was published on `main` at `11c973deb2e4d83b09f1bde89387af884e3e8496` by PR #545 and
live on csb0 since 2026-12-29 06:30 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 93 (`261228085508.0.0`) was published on `main` at `1d64507428bb12697167c3248e159d71c4da0acd` by PR #508 and
live on csb0 since 2026-12-28 12:13 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 92 (`261226111241.0.0`) was published on `main` at `c6242532dc9be83f9957fba8420d436906e74a62` by PR #444 and
live on csb0 since 2026-12-28 09:00 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 91 (`261225091454.0.0`) was published on `main` at `7150d262c8b14f567d2a29ae01ce83921ee7f244` by PR #441 and
live on csb0 since 2026-12-25 12:25 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 90 (`261225074838.0.0`) was published on `main` at `f902f2f6d139f38146eb4ed6afee2343219f487a` by PR #440 and
live on csb0 since 2026-12-25 10:14 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 89 (`261225052729.0.0`) was published on `main` at `d8affb783109a2ffb9fc4dedd7abdc02ff3e8db7` by PR #433 and
live on csb0 since 2026-12-25 07:33 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 88 (`261225011941.0.0`) was published on `main` at `36a7e87f2a1d8ec6fec9e5235a2bf6022ed365f3` by PR #430 and
live on csb0 since 2026-12-25 05:24 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 87 (`261224111726.0.0`) was published on `main` at `f96378b7c18f8296c0b5649f9d0b2054999199b3` by PR #399 and
live on csb0 since 2026-12-24 22:32 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 86 (`261224070413.0.0`) was published on `main` at `9310fa65f89de70c253bbf351c30034337492a13` by PR #389 and
live on csb0 since 2026-12-24 10:29 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 85 (`261224002700.0.0`) was published on `main` at `f1c868ef7693c9e0fd84bcbdf26b8a2ac4720cc6` by PR #386 and
live on csb0 since 2026-12-24 04:24 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 84 (`261223205457.0.0`) was published on `main` at `baf669f3c8b53b057792848eec0a6aad47854ccf` by PR #384 and
live on csb0 since 2026-12-24 00:30 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 83 (`261223102446.0.0`) was published on `main` at `d5a9af750d3702a654a05677e43370053c349804` by PR #366 and
live on csb0 since 2026-12-23 21:21 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 82 (`261222092530.0.0`) was published on `main` at `7cdc1d7440d6aa2d80e072a93dd3827a9b02bc79` by PR #348 and
live on csb0 since 2026-12-23 10:32 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 81 (`261221211913.0.0`) was published on `main` at `fbcb306689dba84a1070d37e4cab159474e0510d` by PR #345 and
live on csb0 since 2026-12-22 10:25 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 80 (`261221022505.0.0`) was published on `main` at `a72f2d5b55db16683910d242cf4543e4d4e29389` by PR #339 and
live on csb0 since 2026-12-21 08:20 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 79 (`261220144810.0.0`) was published on `main` at `bf8da12d17a69aca6bc693e6330cae3202998ac0` by PR #335 and
live on csb0 since 2026-12-20 17:03 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 78 (`261220084908.0.0`) was published on `main` at `cd4013fdaee8ab64b574f3c3bdd70808fe6f34f5` by PR #332 and
live on csb0 since 2026-12-20 10:49 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 77 (`261219152704.0.0`) was published on `main` at `70492ab1b3cc822b8fdb4480ce0afc6da3d076c5` by PR #323 and
live on csb0 since 2026-12-19 20:14 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 76 (`261219092917.0.0`) was published on `main` at `36b33b17099ed5d8803e9b2f1cce16b1fd6ccfaf` by PR #309 and
live on csb0 since 2026-12-19 13:45 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 75 (`261219032050.0.0`) was published on `main` at `6cab98869cd0c9f8b9f272cc89887244c10142ae` by PR #298 and
live on csb0 since 2026-12-19 09:35 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 74 (`261218211634.0.0`) was published on `main` at `6612282f773400853e06b27904d76d9715bd8dcf` by PR #289 and
live on csb0 since 2026-12-19 01:25 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 73 (`261218154345.0.0`) was published on `main` at `27ed6957b816fae0690416de4497406472453efc` by PR #282 and
live on csb0 since 2026-12-18 19:27 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 72 (`261218113405.0.0`) was published on `main` at `5100bbf1c4d9571426eeb9cd9baeb815ee305b0a` by PR #272 and
live on csb0 since 2026-12-18 15:10 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 71 (`261218074104.0.0`) was published on `main` at `7f8cdf166a733c5177bca97eee896cae9dafa0c2` by PR #267 and
live on csb0 since 2026-12-18 10:34 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 70 (`261218031828.0.0`) was published on `main` at `d9ec3f785fa990e9c7c4dc9bb1f46fdce5189412` by PR #263 and
live on csb0 since 2026-12-18 06:54 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 69 (`261217222823.0.0`) was published on `main` at `6f65926c77f388f6ef50ec1af616190f30a96ea7` by PR #260 and
live on csb0 since 2026-12-18 02:30 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 68 (`261217172825.0.0`) was published on `main` at `33f9cb2764e2f9bd1b99d87631978d1aef41c0a5` by PR #258 and
live on csb0 since 2026-12-17 23:26 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 67 (`261217135658.0.0`) was published on `main` at `1550507c164ca99a440e2cc4e3533e27b1ec9c5b` by PR #256 and
live on csb0 since 2026-12-17 17:37 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 66 (`261217102040.0.0`) was published on `main` at `b1841d3dfe75df4e3d55aa9152c59ec4fd785881` by PR #255 and
live on csb0 since 2026-12-17 13:44 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 65 (`261217032824.0.0`) was published on `main` at `3cb755c6f25e4ffbb6aebd81f80ccff776f76c12` by PR #250 and
live on csb0 since 2026-12-17 06:33 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 64 (`261216172247.0.0`) was published on `main` at `3d5448ce41b933767939da410408754896c93ec3` by PR #248 and
live on csb0 since 2026-12-16 20:26 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 63 (`261216102805.0.0`) was published on `main` at `5b0f5ca9e4a3c982890a8e7b84ae39563b594b8b` by PR #246 and
live on csb0 since 2026-12-16 14:23 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 62 (`261216032215.0.0`) was published on `main` at `c1656e34516fec74e56bb6a935d97bfc3d2542ea` by PR #243 and
live on csb0 since 2026-12-16 07:21 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 61 (`261215163345.0.0`) was published on `main` at `1a03bd43b1dfa66742605f69ad83fc3a392cd85e` by PR #237 and
live on csb0 since 2026-12-15 19:15 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 60 (`261215112047.0.0`) was published on `main` at `e1d909ffd1021edde76a87b4469d2819785056e6` by PR #235 and
live on csb0 since 2026-12-15 15:52 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 59 (`261214071025.0.0`) was published on `main` at `c239d26f1aeba2c77c823d0196af254fa8b156df` by PR #220 and
live on csb0 since 2026-12-15 09:59 Europe/Vienna; /joe/healthz verified; no adoption record in this repository.
Sequence 58 (`261213220421.0.0`) was published on `main` at `269c18f8425a83c783ed2e2ab289e90ab5ca0ebb` by PR #215 and
live on csb0 since 03:21 Europe/Vienna on 2026-12-14; `/joe/healthz` was
verified. No adoption record for sequence 58 is available in this repository.
Sequence 57 (`261213152118.0.0`) was published on `main` at
`f3e13b4d7c34a715dd5e5200a73e80f647c9dd35` by PR #210 and previously live on
csb0 since 18:45 Europe/Vienna on 2026-12-13; `/joe/healthz` was verified. No
adoption record for sequence 57 is available in this repository.
Sequence 56 (`261213080134.0.0`) was published on `main` at
`fe130b4f09235cd5dec0c52f57f1b4b20f945022` by PR #205 and previously live on
csb0 since 11:28 Europe/Vienna on 2026-12-13; `/joe/healthz` was verified. No
adoption record for sequence 56 is available in this repository.
Sequence 55 (`261212190328.0.0`) was published on `main` at
`673f12273c5903b146b4f0cbd9d1226dfa9607e6` by PR #200 and previously live on
csb0 since 04:44 Europe/Vienna on 2026-12-13; `/joe/healthz` was verified. No
adoption record for sequence 55 is available in this repository.
Sequence 54 (`261212040337.0.0`) was published on `main` at
`3d28755b7229e59a3e47fa980160fc4f4947aa23` by PR #195 and previously live on
csb0 since 07:30 Europe/Vienna on 2026-12-12; `/joe/healthz` was verified. No
adoption record for sequence 54 is available in this repository.
Sequence 53 (`261211103635.0.0`) was published on `main` at
`eaabf7e546d7922ddf21f252b9e718a5b95b7a0b` by PR #189 and previously live on
csb0 since 15:51 Europe/Vienna on 2026-12-11; `/joe/healthz` was verified. No
adoption record for sequence 53 is available in this repository.
Sequence 52 (`261210192410.0.0`) was published on `main` at
`eaa009059bd8d42cbcb8e89bfd49f8a55c1df3a2` by PR #183 and previously live on
csb0 since 01:23 Europe/Vienna on 2026-12-11; `/joe/healthz` was verified. No
adoption record for sequence 52 is available in this repository.
Sequence 51 (`261209215452.0.0`) was published on `main` at
`bbcc4c01abe95b4431accc02b648a9c517c2251a` by PR #178 and previously live on
csb0 since 04:31 Europe/Vienna on 2026-12-10; `/joe/healthz` was verified. No
adoption record for sequence 51 is available in this repository.
Sequence 50 (`261209142652.0.0`) was published on `main` at
`31a75e1e880eea4061e47f48260efcbf20d9fcfb` by PR #176 and previously live on
csb0 since 19:22 Europe/Vienna on 2026-12-09; `/joe/healthz` was verified. No
adoption record for sequence 50 is available in this repository.
Sequence 49 (`261209003050.0.0`) was published on `main` at
`8e38f6325e453109eacd1c0b1be5c47b292fca77` by PR #169 and previously live on
csb0. No verified live-since timestamp or adoption record for sequence 49 is
available in this repository.
Sequence 48 (`261208140953.0.0`, JOED-203) was published on `main` at
`1097160cf8c5722c3859ba97eaab6492ebb24337` and previously live on csb0. No
verified live-since timestamp or adoption record for sequence 48 is available
in this repository.
Sequence 47 (`261119221928.0.0`, JOED-199) was published on `main` at
`dad48e07f331562164da192106d2d11645b3c074` and previously live on csb0 since
`2026-11-20T08:34Z` (JOED-199). Its adoption record
`adoption/261119221928.0.0.json` is not yet in this repository.
Sequence 46 (`261111154448.0.0`, JOED-193) was previously live on csb0 since
`2026-11-12T10:28:41Z` and adopted at `2026-11-12T10:30:54Z`
(`adoption/261111154448.0.0.json`).
Sequence 45 (`261109023132.0.0`, JOED-189) was previously live on csb0 since
`2026-11-09T08:53:35Z` and adopted at `2026-11-09T08:56:44Z`
(`adoption/261109023132.0.0.json`).
Sequence 44 (`261104111323.0.0`, JOED-183) was previously live on csb0 since
`2026-11-08T11:31:16Z` and adopted at `2026-11-08T12:25:23Z`
(`adoption/261104111323.0.0.json`).
Sequence 43 (`261101023838.0.0`, JOED-177) was previously live on csb0 since
`2026-11-01T11:14:45Z` and adopted at `2026-11-01T11:18:26Z`
(`adoption/261101023838.0.0.json`).
Sequence 42 (`261031052151.0.0`, JOED-174) was verified in run `41215247109`
but never live: its only csb0 switch at `2026-10-31T16:55Z` rolled back on
`feeds_not_ready` (upstream gateway). It retains its historical
`superseded-before-deployment` disposition, without an adoption record;
release 43 superseded it directly. Sequence 41 (`261030154842.0.0`, JOED-172)
was previously deployed at `2026-10-31T05:04:23Z` and adopted at `2026-10-31T05:06:11Z`.
Sequence 40 (`261030085000.0.0`) was previously deployed at
`2026-10-30T11:34:29Z` and adopted at `2026-10-30T11:35:36Z` (JOED-171).
Sequence 39 (`261029192345.0.0`) was previously deployed at
`2026-10-30T08:44:03Z` and adopted at `2026-10-30T08:46:01Z` (JOED-159).
Sequence 38 (`261029075623.0.0`) was published but never
deployed, retaining its historical `superseded-before-deployment` disposition.
Sequence 37 (`261028202622.0.0`) was previously deployed at
`2026-10-29T07:51:18Z` (JOED-122). Sequence 36 (`261028081016.0.0`) was previously deployed
at `2026-10-28T20:23:05Z` (JOED-106). Sequence 35 (`261027124551.0.0`) was previously deployed
at `2026-10-27T20:18:18Z` (JOED-99). Sequence 34 (`261026232616.0.0`) was previously deployed
at `2026-10-27T03:30:43Z` (JOED-97). Sequence 33 (`261026070713.0.0`) was previously deployed
at `2026-10-26T20:06:06Z` (JOED-90). Sequence 32 (`261025221940.0.0`) was previously deployed
at `2026-10-26T01:13:15Z` (JOED-87). Sequence 31 (`261025144826.0.0`) was previously deployed
at `2026-10-25T21:22:26Z` (JOED-84). Sequence 30 (`261023155418.0.0`) was previously deployed
at `2026-10-24T03:46:42Z` (JOED-78). Sequence 29 (`261023100632.0.0`) was previously deployed
at `2026-10-23T14:53:28Z` (JOED-75). Sequence 28 (`261021113113.0.0`) was previously deployed
at `2026-10-21T15:22:58Z` (JOED-60). Sequence 27 (`261021083537.0.0`) was previously deployed
and has been live on csb0 since `2026-10-21T11:22:48Z` (JOED-59). Sequence 26
(`261021015923.0.0`) was previously deployed at `2026-10-21T08:15Z` (OPS-354
attempt 3), with the documented smoke variant on JOED-59.

The previous coordinate `261019102825.0.0` (stable sequence 25, rev 9) was
published on `main` at `d36b5295295a6901e36fdf2dc0d64353ddf88d0e`; JOED-50
records its verified release set. It was **never deployed**: the 2026-10-21
cut-over aborted in phase 1 (`migrate-v2`) before the swap. It is superseded
before deployment.

The earlier coordinate `261016151218.0.0` (stable sequence 24, rev 7) was
published on `main` at `dafe7909af04ba5ded3c4b55504ea10970e07e4d`; JOED-41
records its verified release set. It was also **never deployed**. Both
publications' immutable artifacts and the legacy-to-calendar migration
anchor remain history. `release/preparation.json` distinguishes the
`previous_release` from `last_deployed_release`. About lists the current build, deployed sequences 111, 110, 109, 108, 107, 106, 105, 104, 103, 102, 101, 100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89, 88, 87, 86, 85, 84, 83, 82, 81, 80, 79, 78, 77, 76, 75, 74, 73, 72, 71, 70, 69, 68, 67, 66, 65, 64, 63, 62, 61, 60, 59, 58, 57, 56, 55, 54, 53, 52, 51, 50, 49, 48 and 47, deployed and adopted sequences 46, 45, 44 and 43, superseded published sequence 42, deployed and adopted sequences 41, 40 and 39, published sequence 38,
deployed sequences 37, 36, 35, 34, 33, 32, 31, 30, 29, 28, 27 and 26, then legacy history; neither aborted publication is a deployed entry.
Never reseal or republish `261016151218.0.0` or `261019102825.0.0` with new bytes.

## P6a release preparation (JOED-26)

This branch carries paper-only preparation from `rebuild/v2`. It is **not ready for
cutover**. The sequence-112 candidate has not been published. The candidate
reservation and unchanged legacy anchor live in `release/preparation.json`;
published artifacts, historical tags and legacy history are preserved. The old CalVer2 proposal JOED-13 is
superseded by JOED-19's approved CalVer3 decision and consolidated into JOED-26.

The shared presentation uses INSPR-486's merged and reviewed **bundle pin for
consumers**, under JOED-19's choice of the global defaults (no named template):
source `01b3080948c21899cbbacbfa3447da6799af1b56`, config SHA256
`bf6aa144cd73dc97dc941f0f0914138b04ae0a28fbead5123465b15b1f2a2fd9`, manifest SHA256
`d4dcb8c05d0fcad7d60183156166c5a30f21e6abc1ac0c274ee3e0791e5ea912`.
The complete bundle lives under `public/joe/vendor/calver/`; its manifest is
byte-identical to that saved record. `version-display.js` is the only product
adapter. The shared renderer owns six-segment Pretty geometry, reduced SemVer,
reveal/reduced motion and canonical copy. The footer and current About entry
use it; legacy history remains plain. The SemVer/Pretty switch is session-only;
auto colors follow the actual product accent. Tooltip and accessible name
carry the complete coordinate and UTC timestamp; English copy feedback uses
the shared interaction helper. No runtime settings are fetched.
`node scripts/check-release.mjs --require-adoption` fails until a matching
adoption record captures the coordinator's immutable-publication and live gates.

Every `npm run check`, Docker build and Nix package build verifies the committed
runtime closure offline: exact file set, regular files, byte counts and SHA256.
Working-tree checks also reject untracked payloads. `release/contracts.json`
binds the complete shared validator/schema set and exact compatibility IDs for
board, pusher and executor; fixture compatibility is a rehearsal, not Amy's
producer approval. Health readers now accept the deprecated `inspr-calendar-v2`
identifier as well as CalVer3 and the published legacy `calendar` declaration.
The Docker base and disposable test runner use immutable OCI index digests;
the default Nix input uses a full revision and NAR hash. A caller injecting
`pkgs` must retain its own immutable deployment lock. No JS dependency was added.
Stale `?v=` asset coordinates return 404 instead of another release's bytes;
the worker already uses the matching release path. No service worker is used.

`npm run release:evidence -- VALIDATION_RUN_ID` emits source commit/tree,
runtime-closure and contract-set digests, dependency pins, candidate metadata
and pending gates from a clean committed source. It emits candidate evidence;
CI supplies image/SBOM/provenance digests through the release set below. The
coordinator still owns publication approval, signatures and reviewed downstream
compatibility.

### Publication (v2)

Publish the final candidate by merging `rebuild/v2` into `main` through a
reviewed PR **as a merge commit**, preserving history; do not squash. The CI run
of that exact `main` commit is the validation run. Its `joedesk-release-set`
artifact contains `release-set.json` (`joedesk.release-set.v1`) and
`release-set.json.sha256`. Hand both to OPS for OPS-354 and record them, with the
validation run URL/attempt, in the cutover commit. Retain the **full source
SHA** with the image digest. Never pin the moving `rebuild/v2` tip.
An SSH-signed tag `v270102180049.0.0` is optional; only Markus can create it.
The version reservation remains unchanged and does not imply cutover approval.

Every PR and `main` push builds two uncached `linux/amd64` OCI outputs from the
Dockerfile, with `SOURCE_DATE_EPOCH` set to the source commit time and layer
timestamps rewritten. The release-set job runs only after `package`, `browser`
and `docker` succeed. It records the platform image,
image index and config digests, and the **in-toto statement blob** digests for
the SPDX SBOM and SLSA v0.2/v1 provenance. These blobs are inside the first OCI
archive in `joedesk-oci-image`. Both artifacts are retained for 90 days; OPS
must preserve them in its durable cutover evidence before expiry.
`reproducible.identical` compares the two platform image manifest digests
(including config/layers), excluding time-varying attestation/index bytes;
a mismatch is recorded without failing CI. The JSON key order is stable;
`generated_at` is informational and never supplies the release version.

On a non-forced push to the existing `main` branch, CI compares `release.json`
with the commit's first parent. A later version and the next release sequence
trigger OCI version and revision labels on both builds. After `release-set`
verifies the reservation and evidence, `publish` uses Skopeo to copy the first
archive's `linux/amd64` image to
`ghcr.io/markus-barta/joedesk:<version>`. It checks the pushed digest against
`image.digest` and writes `container-version put joe-board <version>@sha256:<digest>`
to the job summary. Deployment remains a separate operator decision.

Before enabling publication, check that any existing GHCR package is private.
New packages [default to private](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).
Confirm visibility after the first publish. CI never changes package visibility.

Verify a downloaded record from a local checkout containing its source commit:

```sh
shasum -a 256 -c release-set.json.sha256
node scripts/verify-release-set.mjs release-set.json --commit FULL_SOURCE_SHA
```

The verifier reads Git objects at that commit, checking the tree, reservation,
contract revision and complete contract file set, exact `release/contracts.json`
bytes, runtime base and closure pin. It rejects unknown keys and malformed
digests. It does not establish CI authenticity or re-download/verify the OCI
archive. Retain the matching run artifacts for artifact inspection. Only
`publish` adds `packages: write` to `contents: read`, using `GITHUB_TOKEN`.
CI omits GitHub artifact signing (`actions/attest-build-provenance`). The BuildKit
provenance is unsigned evidence. Coordinator signature/review and all
producer/OPS/live gates remain separate.

### Recording adoption

JOED writes `adoption/<active-version>.json` only after OPS's live checks and
the UI look by Markus or his recorded delegate. Use a normal reviewed PR to
`rebuild/v2`. The record is outside the runtime closure and Docker COPY set: recording adoption requires no image
change, rebuild, new release coordinate or change to published artifacts. Keep
the original main merge, immutable release set and image digest. Run this from
a checkout containing that merge and its descendants, not inside the image.

The strict `joedesk.adoption.v1` validator in `scripts/check-adoption.mjs` requires
these fields (unknown keys at any level fail):

- `schema`, `version`, `version_scheme`, `release_channel`, `release_sequence`;
  the four coordinates must match `release.json` and the reservation.
- `source: { commit, tree }` with full main-merge Git SHAs;
  `release_set_sha256`, `image_digest`, `contract_set_sha256`, and
  `validation_run_id` (a positive decimal string). Digests are lowercase SHA256;
  `image_digest` includes `sha256:`. The contract digest matches `release/contracts.json`.
- `decisions`: at least one distinct Desk question UUID.
- `deployment: { deployed_at, operator_ticket, rollback_reference }`: UTC time,
  an operator ticket key (such as `OPS-354`), and a value-free procedure/evidence reference identifying
  the retained immutable artifact and compatible backup for rollback.
- `live_checks`: exactly `joed_live_check`, `ops_t76_live`, `smoke_release`, and
  `spoof_check`, each `{ status: "pass", checked_at }`.
- `markus_ui_look`: exactly one of `{ status: "confirmed", checked_at }` for
  Markus's own look, or `{ status: "delegated", checked_at, performed_by, delegation }`
  for a completed delegated look. `performed_by` must match `/^[A-Z][A-Z0-9-]{1,31}$/`
  (such as `"JOED"`); `delegation` is a non-empty string of at most 500 characters
  naming where Markus's delegation is recorded (such as `"JOED-42 comment 2026-10-20:
  Markus delegated the post-switch look to JOED"`). Use `delegated` only when
  Markus's delegation is recorded on the ticket. Keep the field name and
  `joedesk.adoption.v1` schema; existing confirmed records stay valid.
- `adopted_at`.

All times must be real UTC instants (`YYYY-MM-DDThh:mm:ss[.sss]Z`). Keep records
value-free: no secrets, credential-bearing hostnames, IPs, account data or money.
Verify the retained release-set bytes and committed source metadata as well:

```sh
node scripts/check-release.mjs --require-adoption --release-set /path/to/release-set.json
```

Without `--release-set`, the same command verifies the record, active coordinates,
contracts and local Git source/tree/ancestry. With it, the shared release-set
verifier also binds the exact manifest SHA256, commit, image and validation run.
Success reports `adopted` and `authoritative: true`; normal checks retain their
candidate output. Record the AGENTS-VERSIONING adoption outcome on the owning
ticket: the presentation pin was reviewed and unchanged. Preserve previous
records and releases; rollback selects the recorded prior immutable artifact
and matching backup, recording a new deployment event.

### Offline data preparation and rollback

Mutating commands in `scripts/prepare-data.mjs` require explicit `--offline`,
source and **new** destination paths. OPS must stop writers first. Backups copy only the known
board data/config/audit files, retain exact bytes, use directory mode 0700 and
file mode 0600, and record sizes/SHA256 in `backup-manifest.json`. Unknown files,
symlinks, oversized input, incomplete backups and existing destinations fail
closed; nothing is deleted or overwritten.
V2 backups also preserve recognized damaged copies and exact `<known v2 store>.next`
retry files verbatim, including partial non-JSON bytes. These evidence files share
one limit of 64 copies; the 65th blocks backup until an operator retains the
needed evidence elsewhere and trashes old copies. Each file remains limited to
16 MiB and the complete backup to 32 MiB. Retry evidence never replaces the
validated primary store; verification and restore enforce the same limits.

The command forms are:

```sh
node scripts/prepare-data.mjs check-fleet V1_STORE_OR_BACKUP
node scripts/prepare-data.mjs backup --offline SOURCE NEW_BACKUP v1
node scripts/prepare-data.mjs verify --offline BACKUP
node scripts/prepare-data.mjs migrate-v2 --offline V1_BACKUP NEW_V2_STORE V2_SNAPSHOT UTC_RECEIPT
node scripts/prepare-data.mjs restore --offline BACKUP NEW_RESTORE v1
```

Before stopping writers, OPS can run the read-only `check-fleet` preflight on
the live v1 store or a verified v1 backup. It reports `fleet ok`,
`fleet normalizable (keep: +SXR8 +TSLA)` (only missing symbols are listed), or
`fleet invalid: <path/rule list>`. A second line reports `actions ok` or
`actions invalid`, checking the action log's JSON, schema and ability to accept
the normalization row under the same ring rule as migration. These are codes
only, never log values. It writes nothing and needs no `--offline`; either
invalid result exits 1, while valid/normalizable configurations with valid
action logs exit 0. An absent action log is valid and stays absent.
A backup must also pass its manifest/digest checks. This is a Fleet Config
preflight; the stopped-writer backup and full migration checks still apply.

Migration accepts a real, validated v2 producer snapshot and an explicit UTC
receipt (ISO form with milliseconds). It creates a separate v2 store. A v1
Fleet Config with a valid symbol array can lack the v2 policy KEEP symbols:
migration appends missing `SXR8`, then `TSLA`, keeping existing entries and
their order. No duplicates or other invalid fields are repaired. The normalized
config must pass the unchanged contract (contract set revision 9); any remaining
violation fails closed as `migration_fleet_invalid`, with value-free path/rule
detail. The CLI prints specific error codes, never payload values or paths.

Only a changed config advances `rev` using the board's `withNextFleetRevision`
rule (`fc-NNNNNN` plus one, refusing exhaustion) and sets `updatedAt` to the
migration receipt. It appends exactly one valid action to
`fleet-config-actions.json`: actor `migration`, `changedKeys: ["desks.keep"]`,
the old/new revisions, receipt time, outcome `success`, reason `propagated`.
The audit schema has no free-text summary field. Normalization follows the
board's bounded ring of the last 200 actions, dropping only the oldest entries
needed to fit the new row; retained entries, including pending/failed actions,
stay in order. The verified v1 backup keeps the original log bytes unchanged,
so migration loses no history. A full valid log never blocks normalization;
bad JSON, schema or entries still fail closed as `migration_fleet_actions_invalid`.
An absent audit is created only when normalization changes the config. Already
compliant config and audit files retain their exact bytes.
The board applies the same normalization when loading a stored v1 config in an
otherwise v2 store, with an audit-first pending entry finalized after the config
write. Before appending, it searches from the end for the latest `migration`
row for the stored revision with outcome `pending` or `failure`, reusing that
row's ID when found. A config write failure records `failure`/`store_failed`
with the unchanged revision, best effort, then fails the read. Repeated failing
reads do not grow the log. Recovery finalizes the same row as
`success`/`propagated`, with the new revision and this attempt's `updatedAt` as
its receipt. If the config replacement committed but that final audit write
failed, the next load recognizes the exact target revision and receipt and
finalizes the pending row. If that retry cannot write the audit, the valid
config is still served and enforced while the durable row stays pending for a
later read. Subsequent loads/restarts add no actions or revisions; submitted
settings still require the strict contract.

Migration establishes durable sequence/receipt state through the real server
acceptance path. Legacy money/history cannot prove the v2
decimal/evidence/basis contract: their original bytes remain in the v1 backup;
they are never relabelled or used to fabricate historical observations. The v2
board refuses to start in a directory containing legacy data/history. A v2
backup can be restored only with `v2`; a v1 board rollback selects its previous
producer **and v1 backup**, never the current v2 data directory. The CLI does not
stop services, select deployment pins or switch a host.

`V2_SNAPSHOT` is Amy's JOED-20 approved staged **ingress** snapshot (no
`receivedAt`), not a copied v1 file or a served response. `UTC_RECEIPT` is the
actual UTC time that this snapshot was received for staging, recorded as
`YYYY-MM-DDTHH:mm:ss.sssZ`; never substitute cutover time to make old evidence
look fresh. The next pusher sequence must exceed the snapshot's `seq`, with
non-regressing generation/evidence times. If staging has aged before cutover,
require a new accepted producer observation before the fresh-feed smoke passes.

### Private preview captures for OPS (JOED-53, JOED-54)

Run from the source checkout against the board on an authorized **private
host**, through its trusted authenticated proxy or an operator SSH tunnel to
the board container's port. The CLI sends `x-auth-request-user` only with an
explicit `--actor` and a loopback `--base-url` (`127.0.0.1`, `::1` or
`localhost`), and only to that base origin, including dedicated workers.
Use `--actor joedesk-qa` for the tunnel so the Fleet Config audit never names
a human. Actor names must match `/^[a-z][a-z0-9-]{2,39}$/`; other hosts are
refused before browser launch or output writes. Keep the producer stopped for
the staged snapshot check. Chrome/Chromium and Node 22+ must be available;
`BROWSER_PATH` can select the browser. Do not launch a browser on the Mac
during the daytime restriction.

```sh
capture_dir=$(mktemp -d)
chmod 0700 "$capture_dir"
node scripts/preview-capture.mjs --base-url http://127.0.0.1:PORT/joe/ --out "$capture_dir" --actor joedesk-qa
```

Replace `PORT` with the operator tunnel's local port. Omit `--actor` when using
the trusted authenticated proxy. With `--actor`, capture is **read-only by
construction**: every method except GET/HEAD is failed by CDP Fetch before it
reaches the server, counted as `writeBlocked`, and fails the run (exit 1).
Without `--actor`, identity and method handling stay unchanged. Defaults are
`--widths 1440,390 --themes light,dark --screens desk,positions,settings,results`.
Widths are unique integers from 320 to 3840; screens also accept `history`.
Positions is a crop of Desk's `#positions`. Each selected combination writes
`<screen>-<width>-<theme>.png` and a shared `summary.json`, all mode 0600.
The directory must already exist, belong to the caller and have no group/other
permission bits; existing output filenames and symlinks are refused. Use a new
directory for each staged snapshot. Chrome's temporary private profile is
created inside that directory and cleaned up by the shared browser helper.

The selector table is `SECTIONS` in `scripts/preview-capture.mjs`: Desk hero,
each desk card, position rows, kept rows, History chart/bookkeeping/events,
Results hero/tiles/calendar/breakdown, and Settings mode/runtime, every field
group, source/log, appearance and About. Desk captures also visit History to
check it, then return to Desk. Only Results with the health feed's exact
`not reported` / `feed_not_received` pair may be empty; its unavailable UI
currently emits no panel `data-state` line, so the summary reports no observed
state names there. Missing sections still fail. A received Results section
counts as content when it has a real value, or every dash tile has its own
explanation (for example, profit factor needs a losing trade).

The summary uses an allow-list serializer: fixed section/screen/state names,
widths, themes, the validated `actor` (or null), booleans, counts (including
`writeBlocked`), and only `/joe/healthz`'s `version` and
`schemaVersion`. It contains no page text, money, quantities, symbols, account
hints, URLs or error messages. Requests outside the base origin are blocked
with CDP Fetch interception, including worker requests; any block fails the run.
Exit 0 means all checks passed; exit 1 means capture/content/errors failed;
exit 2 means invalid arguments or output permissions. Terminal lines are also
value-free: check exceptions print a fixed step id and exception class, with
the message added only when `CI=true` for synthetic diagnostics. Exception
messages never enter the summary. Dedicated-worker requests pause on their
owning page/frame's Fetch session; workers resume after their runtime and
nested-worker tracking are enabled. CI alone uploads **synthetic** fixture
images and the checked summary as `joedesk-preview-capture`.

**Real screenshots go only to JOED/Amy: never commit or upload them. Trash the
captures afterwards** (`trash "$capture_dir"`). Only the value-free summary
belongs on tickets. This script is outside the shipped runtime closure and
does not change contracts, release metadata or deployment approval.

### OPS-354 / P6b handoff

OPS owns these exact nixcfg items through its existing review path:

1. An exact `/joe/healthz` anonymous GET/HEAD SSO exception, tested without a
   cookie; keep UI/assets and all six protected reads behind SSO. Strip incoming
   identity headers (including `X-Auth-Request-User`, the app's actual identity,
   and `X-Forwarded-User`) before SSO, and inject `X-Auth-Request-User` only from
   the authenticated SSO result over the private app connection. Keep the app
   port unreachable from the public network. Neither inbox credentials nor auth policy change here.
   Do not add, strip or rewrite `X-JoeDesk-Origin` at the edge. Protected requests
   with spoofed identity must hit SSO before reaching the app. The exact health router
   must not match `/joe/healthz/` or `/joe/healthz-extra`.
2. Board/pusher/executor immutable deployment pins, the contract-set SHA256 and
   exact IDs in `release/contracts.json`, with Amy's JOED-20 staging and
   reconciliation approval. Retain previous compatible pins/image/generation.
   The previous board source pin is `db621bf` (legacy `calendar` version
   `26.09.21.12.00`, sequence 23); it was deployed without a corresponding tag.
   Existing tags end at `v26.09.14.17.40` (sequence 22); preserve that history.
   Do not pin `rebuild/v2` before the separate approved cutover.
3. A private verified v1 backup, a separately staged v2 directory, and one
   `just rollback-joedesk` command selecting the previous compatible pins **and
   v1 data backup** through the normal human-controlled switch, followed by
   health smoke. Rehearse on a workstation/CI lab, never on a production host.
   A rollback to the original v1 board uses its retained private `/healthz` /
   `/readyz` probe and original authenticated version/data checks; it has no v2
   `/joe/healthz` contract. Do not broaden the public SSO exception or treat a
   404 from the new smoke as success. OPS must bind that legacy smoke to the
   exact previous image and its matching v1 backup in the rollback rehearsal.
   The board's fixed store is `/var/lib/joe-board`, uid 1000. While the board
   and all writers are stopped, prepare the new directory on the same filesystem,
   chown the staged directory and every staged file to uid 1000 and the board's
   configured gid, and preserve 0700/0600 modes. Rename the current store to a
   retained, unique sibling, then rename the staged directory to the fixed path;
   never overwrite a directory. Restore the retained directory if the second
   rename fails. For rollback, restore the verified v1 backup into a new sibling,
   apply the same ownership/modes and stopped-service swap, then start the
   compatible v1 pins. Chown is required even when no NixOS activation occurs.
4. The production host gate including `cs0.barta.cm`; only the two exact paths
   `/joe/inbox` and `/joe/inbox/results` use token-only routers without SSO.
   Never use a prefix match; preserve the documented SSO and exact health policy
   on other routes.
5. After the gates and Markus's cutover decision, run
   `node scripts/smoke-release.mjs BASE_JOE_URL VERSION_SCHEME CANONICAL_VERSION`.
   After a rollback, run the smoke script from the restored release's checkout
   so its validator matches that release's health contract.
   `BASE_JOE_URL` is the public SSO route ending **exactly** in `/joe/`, with no
   credentials, query or fragment (for example `https://board.example.invalid/joe/`).
   It sends no cookies or authorization, follows no redirect, validates the exact health
   allowlist and expected version/schema on every health poll. By default it polls
   every 10 seconds for up to 150 seconds: data and history must be fresh with
   snapshot/feed ages below 60 seconds, Fleet Config must be current, and gateway
   confirmation must have been observed in at least one poll. Set
   `--max-wait-seconds N` (integer 0–600) to change the bound; 0 checks once.
   Fleet Config is `current` while a valid stored revision has no rejection;
   its age is informational time since that revision was received/changed, not a
   freshness timer. It need not change every minute. Missing/rejected config,
   stale data/history, or a gateway never confirmed within the window fail with
   `feeds_not_ready`. These semantics
   accommodate unchanged config and the gateway check cadence ([JOED-59](https://aeon.barta.cm/p/JOED/JOED-59)).
   After readiness, it probes all six reads once anonymously and once with spoofed
   identity, together with `/joe/`,
   `/joe/app.js?v=CANONICAL_VERSION`, and both near-health paths, first anonymously
   and again with well-formed synthetic `X-Auth-Request-User` and `X-Forwarded-User`.
   Every protected probe must lack `X-JoeDesk-Origin` and receive a 30x with a
   nonempty `Location`, or 401/403. The app stamps every response with
   `X-JoeDesk-Origin: app`, including its own 401; a bare app, an exposed UI/asset,
   a broad exemption or a spoof bypass fails. Health must return 200 with that
   app stamp. Health 302 is `auth_required`.
   Exit 0 emits one JSON record with `ok: true`, canonical version/schema, feed
   ages/states, `protectedReads`, `protectedUI` and `spoofedIdentity` all
   `sso-rejected`, `healthException: exact-path`, and Results state. Exit 1 emits
   one value-free stderr reason: `auth_required`, `release_mismatch`,
   `feeds_not_ready`, `protected_read_exposed`, `protected_ui_exposed`,
   `spoofed_identity_exposed`, `sso_not_proven`, `app_origin_not_proven`, or
   `release_smoke_failed` for malformed input/health, transport or other errors.
   Bodies, identities and credentials are never printed. Unwired Results remains explicitly reported;
   this smoke does not substitute for Amy's results sign-off or Tick/Markus's
   signed-in UI verification.
6. Post-deploy, send one signed-in request with a spoofed identity header and
   verify that its Fleet Config audit actor is the authenticated SSO identity.
   cs0's `authResponseHeaders` must replace the client-supplied
   `X-Auth-Request-User` with the SSO result. Use a paper-only edit through the
   trusted proxy, verify the attributed audit entry, and restore the setting.
   This complements the anonymous spoof probes; no live check ran during P6a.

Tests and acceptance mapping: ADR's JOED-26 addendum, `test/release.mjs` and
`scripts/browser-p6.mjs`. Local Tick evidence goes to
`~/.local/share/joedesk-qa/p6a/index.md`. The version shots cover the
Pretty rest/reveal, canonical copy/UTC accessibility, reduced SemVer, keyboard,
touch and reduced motion. Tick/coordinator approval remains outstanding.

## Provenance

| Piece | Source |
|-------|--------|
| UI (`public/joe/`) | Extracted from [hostdash PR #21](https://github.com/markus-barta/hostdash/pull/21), `7ffdae42951170b84af6ae713421d6263d344a6d` |
| Server (`server.mjs`, `validate.mjs`) | nixcfg `0c65a3d891ab0c4ed5b689f91f04454e8c787e65` |

This repo inherits the source availability of those trees. Do not add license claims for material that was not licensed in the upstream.

## Requirements

- Node.js 22+
- Server data store at `/var/lib/joe-board` (fixed path; provision on the host or in a container volume)
- Fleet Config adapter at `/var/lib/joe-board/fleet-config.json` (created atomically on first propagation; mode is fixed to `paper`)
- Fleet Config action log at `/var/lib/joe-board/fleet-config-actions.json` (latest 200 attributed outcomes; changed-key names only)
- Push token via `/run/secrets/joe-board-push-token` or `JOE_INBOX_TOKEN` (≥16 chars) when the secret file is absent

## Setup

```bash
git clone https://github.com/markus-barta/joedesk.git && cd joedesk
```

Provision the data directory and inbox token on your deployment host (not shown here — use your secret manager).

## Build

**Docker (recommended):**

```bash
docker build -t joedesk:26.09.14.17.08 .
```

Image copies `public/` unchanged. No sample or synthetic `data.json` is baked in — an empty store shows `NO DATA`.

**Nix (static + server install):**

```bash
nix-build --no-out-link
# UI assets: $out/share/joedesk/public/joe/
# server:     $out/bin/joedesk-server
```

## CI runners

CI defaults to `ubuntu-latest`. Setting the repository variable
`JOEDESK_AGM2=on` enables the `[self-hosted, agm2]` runner for `package` and
`browser` on same-repository pushes, manual dispatches and PRs whose head
repository matches this repository. `docker`, `release-set` and `publish` always
run on `ubuntu-latest`. Docker builds and uploads the OCI evidence in parallel
with the other checks. After all three jobs pass, `release-set` downloads
and verifies that evidence without waiting for a free agm2 runner.
Fork PRs always run hosted. Keep the switch unset until OPS registers the runner
and requires approval for all outside collaborators; `pull_request_target` is
forbidden. Checkout explicitly cleans the workspace, and CI temporary files and
npm's cache stay under `RUNNER_TEMP`.

On pull requests, the `browser` job checks both parents of the merge
commit and diffs its tree against the base with rename detection disabled.
It skips browser execution only for a nonempty diff confined to
`server/account-store.mjs`, `server/fleet-audit.mjs`, `server/health.mjs`
and `server/storage.mjs`. Changes to the static server, shared data models,
contracts, release metadata, tests, tooling or any unrecognized path run the
browser suite. So do checkout or diff failures, pushes and manual dispatches.
An intentional skip still passes the `browser` check. Package and Docker
start independently on every run.

Signed-out CI runs the invariant-enforced `--subset` on PRs (680 cases) and
the complete `--full` matrix on main pushes and workflow dispatches (3,120 cases).

JOED-169: CI keeps every PR run; it has no workflow concurrency group. GitHub's
default concurrency queue replaces older pending runs even with
`cancel-in-progress: false`; `queue: max` still cancels overflow beyond 100
pending runs ([GitHub concurrency semantics](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)).
Instead, one combined browser step uses `scripts/with-browser-lock.sh`.
On agm2, `flock` acquires `/run/joedesk-browser/browser.lock` once for Board,
signed-out, Results (all zones), Settings, both preview checks and release
carry-overs, including browser teardown. There is no mid-job release
or reacquisition. Setup and artifact uploads stay outside the lock. Results
and Settings still execute after an earlier gate failure; preview checks and
carry-overs require the preceding gates to pass. The three runner users belong
to the `joedesk-browser` group and share the setgid `/run/joedesk-browser`
directory (mode 2770); `umask 007` creates the lock with mode 0660, then the
wrapper immediately restores the caller's umask for the phases.
This avoids `fs.protected_regular` refusing another runner user's create/open
in the sticky, world-writable `/dev/shm` directory. Missing
`flock`, denied lock-file access, or a non-timeout acquisition error emits a
`::warning::` and a step-summary warning, then runs the phases UNLOCKED; timing
budgets may contend. These runs export `JOED_BROWSER_LOCK_STATE=unavailable`
and `JOED_BROWSER_LOCK_REASON`; the state and reason appear beside the budget
tables. A real lock timeout still fails with exit 75 before any phase starts;
unknown runner environments still refuse execution. Never unlink this lock file
while jobs are running: its stable inode is the mutual exclusion boundary. No
host configuration or runner labels are changed by the workflow. Hosted jobs use their isolated VMs
without the lock; fork PRs retain the hosted-only runner guard.

Jobs can overlap while their browser phases wait for the lock. This preserves
queued runs without a concurrency-group cap. The job timeout is 150 minutes:
up to 60 minutes waiting for the lock, up to 70 minutes for its own browser
work at typical load, at most 5 minutes of quiet-host waits shared across the job, and 15
minutes for setup/uploads. The 60-minute lock bound covers one PR-sized run
ahead (about 45 minutes plus its quiet waits). A push-sized run ahead can hold
the lock for up to 75 minutes, which exceeds the bound: the waiting job then
fails with exit 75 before any browser phase starts. The original timeout
estimates used about 45 minutes for PR work
([41272183028](https://github.com/markus-barta/joedesk/actions/runs/41272183028),
[41211304715](https://github.com/markus-barta/joedesk/actions/runs/41211304715))
and 55–70 minutes for push and dispatch work
([41276169961](https://github.com/markus-barta/joedesk/actions/runs/41276169961),
[41215247109](https://github.com/markus-barta/joedesk/actions/runs/41215247109),
[41602540403](https://github.com/markus-barta/joedesk/actions/runs/41602540403),
which stopped at 59.8 minutes with phases still to run). `flock --wait 3600` gives lock
waiting a separate one-hour bound; timeout fails clearly before any browser
phase starts. Even two PR-sized runs ahead need about 90 minutes, beyond the
lock bound; three overlapping jobs are not guaranteed to acquire the lock.
`flock` makes no FIFO guarantee, so sustained contention can still exhaust the
explicit wait bound. Timeout or cancellation remains visible; it never
supersedes another pending PR run. Wait start/acquisition UTC times and waited
seconds appear in the step log and summary and beside the machine-load tables
in QA `index.md`; hosted runs report the bypass and zero wait, and commands
outside the wrapper report unavailable lock evidence. Package/OCI jobs
and other tenants can still add load; DEVOPS owns agm2's CPU reservation.

Before each budget attempt, including the one permitted re-measurement, the
shared budget scripts record UTC sample time, 1/5/15-minute host load averages,
logical CPU count and host-wide browser process count beside the budget table
in QA `index.md` (and the reference command's output). Counts include the active
browser and its helpers; failed process inspection prints `unavailable`, never
zero. Inspection requests executable names only, not process arguments. Load
now delays the CI re-measure until quiet or the job's shared 300 s wait budget
is spent; it changes no limit or decision. Budget I/O failures are recorded as
`unavailable (<code>)` and skip waiting so the second attempt still runs. A budget
lock older than 10 seconds is treated as abandoned, recorded, and skipped without
deleting it. Refunds record their own budget source; failures leave the remaining
allowance marked unavailable while preserving the reservation's budget state.
An abandoned lock found during refund is recorded as a refund reason, without
claiming that the completed wait was skipped. The concise failure-log
`measurements` block keeps each attempt's `load1` and the second attempt's
quiet-wait result ahead of task attribution, so log truncation cannot hide them.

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

Hosted runners install Chrome only when `/usr/bin/google-chrome` is missing
or not executable. Self-hosted jobs first use a non-empty,
executable `BROWSER_PATH`; otherwise they resolve `chromium`, `chromium-browser`,
then `google-chrome` from `PATH`. They export the resolved `BROWSER_PATH` and fail
clearly if no browser is available. Workflow shell tests resolve `bash` from
`PATH`, including on NixOS runners.

The Docker build requests neither host networking nor privileged build steps.
Buildx's `docker-container` driver creates its internal privileged BuildKit
helper on the hosted VM. The preflight still requires a rootless daemon
before builder setup if the job ever runs self-hosted. The agm2 runner
needs Chromium for `browser`, rootless Docker for the disposable server
tests in `package`, and the prerequisites for `actions/setup-node`.

## Test

The workflow lint uses a pinned YAML parser in the checkout-only `test/` package;
run `npm ci --prefix test --ignore-scripts --no-audit --no-fund` before the tests.
It runs with `npm run test:contracts` and `npm test`. The sealed runtime package
and its release reservation retain their existing dependency and version policy.

The JOED-21/JOED-22 rebuild lives in
[ADR 0001](docs/adr/0001-joedesk-architecture.md). The P2 server uses the offline
`contracts/` package for v2 data/history and v1 Fleet Config. The existing UI
remains legacy until P3; this branch requires coordinated producer/UI cutover
and is not a deployable compatibility upgrade on its own. Synthetic incident
payloads are in `fixtures/`. `time.mjs` runs all 24 P1 vectors plus 2027 spring,
Vienna week/midnight, repeated NY hours, extended-hours and pinned NYSE calendar
tests. The full per-item P2 test mapping is at the end of the ADR.

```bash
npm run test:contracts   # pure local contracts, fixtures and time vectors
npm run test:contracts:browser  # installed Chrome + trash; BROWSER_PATH override
npm test                # contracts plus isolated P2 HTTP/restart/storage tests
npm run check           # existing package and UI checks
```

Import `validateContract` from `./contracts/index.mjs` on Node 22+ or in a
browser with JSON module import attributes. Use `stage: "ingress"` for a
producer payload (receivedAt forbidden) and the default served stage after the
server stamps it. The pure `acceptSnapshot` helper returns 422 and retains
last-good on rejection; `server/read-model.mjs` connects it to durable receipt,
sequence, gateway-check progress and per-cell retention. The schemas and
shared semantic validator must travel together when pinned in producer CI.
`validateAndRetain` applies the same last-good rule to all five contracts,
including browser reads and server-controlled Fleet Config/health projections.

The candidate rejects non-null current money/marks when the API session is
dead, missing or unconfirmed by a check younger than 60 seconds. Panel selectors
expire old checks independently of new receipts. It also rejects incomplete or
unequal family totals at any history point. Source detail and observed valuation
evidence have explicit v2 homes; session-open
estimates use a distinct method (see the ADR's legacy mapping table). Panel
states expose retained values with their original receipt age (unknown if that
receipt is missing); `retained_values` names the carried-to-null mapping. Pass
the accepted Fleet Config feed (or the fourth `panelStates` argument, its KEEP symbols) for
policy-based row routing; scope disagreement withholds affected desk totals.

```bash
npm run check                          # package, board UI source, Fleet Config, position contract
npm run test:ui                        # board UI modules under Node
node scripts/run-server-contract.mjs   # private macOS temp root or disposable Linux tmpfs
```

The factory `createJoeServer` injects storage, clock and fixture authentication;
importing it does not start a listener or read a credential. On macOS the runner
creates an empty mode-0700 temporary root, validates its owner/location and
trashes only that root afterward. On Linux the tests still require an empty
`/var/lib/joe-board` tmpfs. Neither path touches the host production store.
CI uses:

```bash
docker run --rm --network none --tmpfs /var/lib/joe-board \
  -e JOE_INBOX_TOKEN="$JOE_INBOX_TOKEN" \
  -v "$PWD:/repo:ro" -w /repo node:22@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8 \
  node --test test/server-contract.mjs
```

The board UI gate (`scripts/browser-p3.mjs`, JOED-23) runs the real board
server with an injected clock, the P1 failure fixtures and headless Chrome
at 390, 1024 and 1440 px in light and dark. It checks the approved
design's acceptance criteria (mode label, KEEP inertness, health light and
copy, panel states, honest chart scales, contrast, 44 px targets, clipping
and the two clamped state lines, layout shift in this machine's font and a
wide one, terms, privacy stub) and writes screenshots plus an
`index.md` to `~/.local/share/joedesk-qa/p3` (`JOED_QA_DIR` overrides it).

Within each P3, P4 or P5 gate, independent functional groups can run together
under the existing browser lock. Each browser gets its own profile, page,
fixture servers and request log. With 1–3 available logical CPUs the gate runs
sequentially, with 4–5 it uses two browsers and with 6 or more it uses three.
Focused `JOED_P3_ONLY`, `JOED_P4_ONLY` and `JOED_P5_ONLY` runs stay sequential.
The original thread owns every group outside the explicit worker batches.
It waits for worker teardown before measuring a budget, even if a worker fails.
Functional checks poll readiness starting at 10 ms and yield to the task queue
after two animation frames. Budget and reference measurements keep their
100 ms polling and 30 ms post-frame delay.

P3, P4 and P5 print a **Time per group** table per browser after their summary
and include the same tables in their QA `index.md`, in full and subset modes.
Use the gate wall time for parallel runs. Browser times overlap and each
browser repeats the relevant network or host-zone checks. Each table reports
wall seconds, checks, screenshots and share of total time, slowest group first.
Repeated blocks (such as P3's `design`) are summed; only selected blocks enter
the timing helper. The window starts before browser launch and ends after
cleanup; module imports and report writing are excluded. `setup` and `cleanup`
have their own rows, as do P4's mandatory `host-timezone` checks and P5's final
`network` check. Counts come from the existing append-only logs, including
shared audits and direct captures; no check details or screenshot paths enter
the timing table. `scripts/browser/group-timing.mjs` exposes
`createGroupTiming({ results, shots, now? })` with `enter(name)` and `finish()`,
plus `groupTimingTable(report)`. Its fake-clock tests run directly with
`node --test test/browser-group-timing.mjs` and through `test/ui-modules.mjs`.

The Board width sweep defaults to `--full`: both themes, both fonts and all
four screens at every 10 px from 360 to 1440 plus the code-derived boundary widths (119 widths total). CI PRs pass `--subset`: light
keeps the full grid and dark uses the code-derived viewport breakpoints and
their ±10 px neighbors, plus 360/1024/1440. Pushes to main and manual dispatch
keep `--full`. Both plans retain 137 sweep checks and six screenshots; the
resize/measure rounds are 1,904 full and 1,112 subset with the current code,
including JOED-140's 382 px calendar breakpoint and its 372/392 px neighbors.
`scripts/board-sweep-plan.mjs` derives boundaries from `app.css` viewport
`@media` queries, `public/joe/*.js` `matchMedia` queries and P3's `COMPACT`.
The 339.98 px card container query and history.js clientWidth thresholds describe elements rather than viewports;
the full light grid still covers their geometry. Every run's QA index records
the plan and actual selected widths, including when `JOED_P3_ONLY` skips the
sweep. Checks keep their full-grid inventory names across plans; execution
reconciliation verifies checks, captures and each theme/font/screen/width.
`test/theme-geometry.mjs` statically enforces theme-independent geometry:
colour/shadow tokens may only feed painting, with two named exceptions for
the root `color-scheme` palette hint and the equal-size sun/moon swap.
It and `test/board-sweep-plan.mjs` join the existing UI unit suite.
JOED-133 adds `test/theme-copy.mjs` to that suite: editable Settings boundaries
use a dedicated token with at least 3:1 contrast against the composited field
and surrounding backgrounds in both themes, plus a system-color border in
forced colors. Captured-result text rounds exact decimal money through BigInt;
percentages rounded to zero have no sign. Board-light help allows explained
not-exact dashes, and session help qualifies normal hours for holidays and early closes.

The budget trace keeps timestamped long-task attribution, overlapping render
and worker-reply events, and long-animation-frame script/layout attribution
where supported. Desk and History live-push windows begin after their setup
settles; setup tasks remain in the trace separately, and tasks crossing into
an update window still count. The base CI task guard is 125 ms (2.5 × reference),
scaled per attempt only after JOED-187 calibration.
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
The second measurement is final; a reproduced breach with `quiet:true` or
any functional failure still fails. Both
attempts appear in the trace, table and failure detail. Results keeps its
40 ms base switch-render guard and rejects tasks reaching its 125 ms base
limit (both scale with the calibrated ratio); worker/main-thread
and render-count failures never trigger a re-measure. The reference budget
never re-measures and its limits stay unchanged.
When no long task was observed, concise attempt diagnostics report
`taskMs: null`; tables show “—” for the worst long-task duration, while the
task count remains zero. A zero-duration group's share is also “—”.
Term-focus checks reacquire rebuilt terms and wait up to 2 s for each term's
own tip and expanded state. The large-ledger Settings check waits up to 5 s
for its exact-byte title and accessible name before measuring containment.
These checks report their failed sub-conditions explicitly.
It uses `BROWSER_PATH`, a Playwright headless shell or Google Chrome:

```bash
npm run test:browser
BROWSER_PATH=/usr/bin/google-chrome node scripts/browser-p3.mjs
```

`npm run test:results` runs the full P4 Results gate sequentially under **UTC**
and **America/New_York**. `test:browser` includes this guard. PRs, manual
dispatch and pushes to main run full in Europe/Vienna and repeat only explicitly
zone-sensitive **views** in UTC and America/New_York, retaining every check in a
selected view. The full suite in all three zones runs once a night on agm2
(`results-nightly.yml`, 23:00 UTC; with its 95-minute timeout it ends before the
02:10 UTC agm2 quiet window; from the default branch, under the browser host lock; JOED-192), keeping its screenshots as an
artifact. It reads the DEVOPS mirror in `/run/agm-hold` (AGM-303): it skips with
`skipped: quiet window` while HOLD-ALL is set, runs only when `SYNCED` is younger
than 30 s (file time and content) and HOLD-ALL is absent, and otherwise fails
closed and red. A failed or missing nightly run is reported to JOED the same morning. A view identifies
its group, fixture/interaction, width and theme; workflows can include their
associated detail screenshots and crops. Check-only setup, boundary and
geometry cases are also inventoried. Full mode retains every existing check.

```bash
npm run test:results -- UTC Europe/Vienna America/New_York
# PR/dispatch/push plan (full budget only in Vienna; nightly runs the line above):
npm run test:results -- --full Europe/Vienna --subset UTC America/New_York
# One zone, same P4 suite (including the render budget):
TZ=UTC node scripts/browser-p4.mjs
# Only zone-sensitive views in one host zone:
TZ=UTC node scripts/browser-p4.mjs --zone-subset
```

Each child process sets `TZ` for the injected board server and Chrome. The CDP
page also sets its requested zone explicitly, since macOS Chrome may keep the
OS zone despite `TZ`; P4 checks the server, page and dedicated worker zones.
Reports stay separate under `~/.local/share/joedesk-qa/p4/<zone>/index.md`
(`JOED_QA_DIR` overrides the parent; slashes in zone names become hyphens).
The parent index identifies each zone's mode, selected view count, static
check count and share of full P4, plus sensitive/independent counts per group.
The child index lists every selected view and reconciles its static check
count against executed checks, including the shared craft audit. An omitted
view or a check-count mismatch fails the gate. New anonymized real fixtures
join the full inventory at all five fixture width/theme variants. They reuse
existing date paths and do not automatically expand the zone subset.

**Zone-subset rule (JOED-65 fix2):** repeat every host-zone check, the exact
14 empirically differing width/theme variants from run 39793917962, and one
**1440 light** representative per distinct date code path. Rendering another
date through an already-covered helper does not add a zone variant. The
explicit per-view `zoneSensitive` flag now records that selection; `coverage`
still describes the view's actual assertions, including unselected date views.
The full Vienna run and full ×3 main-push release net retain every check;
`ci.yml` is unchanged.

The source inventory comes from reading `public/joe/*.js` and searching
`Intl`, `Date`, `wall`, `viennaDay`, `viennaDate`, `viennaMidnight`, the date/time
formatters and their callers. These are the call-site families exercised by
P4 Results and its shared board shell; Desk, History and Settings have their
own P3/P5 gates rather than additional P4 copies. Shared zoned primitives live
in `time.mjs` (served to the page and worker); `format.js` uses explicit Vienna
wall parts, and Results date-only arithmetic uses UTC fields. The time-vector
and Node suites still run under all three host zones in CI.

`scripts/results-gate-plan.mjs` declares the following paths and representative
views. A lightweight static test parses this declaration and the table, checks
that the named helpers exist, and requires each representative to be selected
exactly once. Each representative executes assertions, rather than relying on
a screenshot alone.

| Date code path | Source helper/call-site family | Representative view |
| --- | --- | --- |
| `wall-clock-formatters` | format.js: parts, timeHM, dateTimeFull; app.js: renderHeader | `design/matrix/1440/light` |
| `calendar-day-labels` | results-model.js: fmtDM, fmtDDM, fmtDay; results.js: renderCalendar | `design/matrix/1440/light` |
| `period-labels-and-stepping` | results-model.js: periodOf, rangeLabel, stepAnchor, addDays, monday, daysIn | `design/matrix/1440/light` |
| `best-worst-day-labels` | results.js: dayTile | `r1/large-amounts/1440/light` |
| `today-money-boundary` | results.js: resultsView; results-model.js: equityAt, moneyContext | `r1/money-now/1440/light` |
| `basis-cut-date` | results.js: cutText; results-model.js: moneyContext, viennaMidnight | `r1/basis/1440/light` |
| `chart-day-session-and-times` | results-model.js: dayWindow, intraday; results.js: renderCurve | `design/matrix/1440/light` |
| `chart-period-midnights-and-gaps` | results-model.js: curve, viennaMidnight; results.js: renderCurve | `r1/time-axis/1440/light` |
| `tracking-start-date` | results.js: startText, heroSentence, dayState | `fixtures/before-tracking/1440/light` |
| `closed-partial-days` | results-model.js: countPartialDays; results.js: partialDay, dayWarning | `partial-days/calendar/1440/light` |
| `open-today-partial` | results.js: dayWarning, dayContent | `partial-days/today-reason/1440/light` |
| `missing-closed-and-open-days` | results.js: missingDayText, dayWarning, dayState | `missing-days/closed-open-recovery/1440/light` |
| `period-partial-day-hints` | results.js: renderHero, renderCalendar; results-model.js: countPartialDays | `period-hint/partial/1440/light` |
| `trade-open-close-and-held` | results.js: held, tradeRows; format.js: viennaTimeHM | `trade-amount/rows/1440/light` |
| `open-position-today-time` | results.js: dayContent; results-model.js: viennaDate | `partial-days/desk-filtered-reasoned/1440/light` |
| `receipt-ingress-clock` | transport.js: serverClock, readJSON; feed.js: createFeed; history-worker.js: clockNow | `ingress/live-stale-recovery/1440/light` |
| `stale-retained-ago` | results.js: renderStatus; format.js: age; ui.js: ageSpan | `states/stale-retained/1440/light` |
| `worker-date-indexing` | feed.js: pollResults; history-worker.js: poll, indexResults; results-model.js: indexResults, viennaDate | `ingress/live-stale-recovery/1440/light` |
| `today-rollover-retained-receipt` | results.js: resultsToday, renderResults; results-model.js: addDays | `partial-days/retained-midnight/1440/light` |
| `vienna-dst-and-2027-04-01` | results-model.js: viennaDate, marketHoliday; results.js: renderCalendar, tradeRows | `vienna/dst-calendar/1440/light` |

`design/matrix/1440/light` switches all five periods, steps day/week/month,
compares calendar labels and opens dated trades; its chart covers both day
and longer-period date labels. `r1/time-axis/1440/light` covers gaps and the
real period time axis; `vienna/dst-calendar/1440/light` uses the later
**2027-04-01** clock and checks both DST changes, midnight trade assignment
and the repeated hours. The retained-midnight fixture accepts its receipt
on an open day and reads it after midnight. The open-position representative
opens both the closed day and today, asserting the actual `11:15` time.

Two representatives need a minimal pair of declared views: trade rows retain
`trade-amount/ingress` (2 contract/acceptance checks before row rendering), and
`period-hint/partial/1440/light` retains
`period-hint/baseline/1440/light` (3 checks establishing the unhinted chart and
geometry). Their dependencies are explicit in the plan. Independent state
and partial-day transitions have selection guards; any necessary uncounted
fixture setup still rejects failed ingress. No other width/theme is added for
a path. The 14 measured variants are additional coverage and retain all their
associated checks, even when a difference may be render noise.

The current inventory includes the real anonymized paper-proof fixture
`fixtures/results/real/2026-10-22-paper-proof.json` (2026-10-19 through
2026-10-22, two round trips). Its five views add 104 checks to the 4,957-check
synthetic UX 1 baseline from run 39929690916; real fixtures stay out of the
zone subset.

| Group | Sensitive views | Independent views |
| --- | --- | --- |
| host-timezone | 1 | 0 |
| design | 2 | 12 |
| fixtures | 1 | 25 |
| states | 2 | 15 |
| vienna | 1 | 1 |
| cards | 0 | 3 |
| r1 | 4 | 6 |
| trade-amount | 2 | 7 |
| phone-calendar | 0 | 6 |
| ingress | 3 | 3 |
| period-hint | 2 | 78 |
| partial-days | 12 | 136 |
| missing-days | 1 | 5 |
| budget | 0 | 1 |
| **Total** | **31** | **298** |

The subset is **31/329 views and 628/5,299 checks (11.85%)**, enforced at
**≤25%** by the lightweight inventory test. The PR plan performs **6,555**
checks (5,299 + 2 × 628), compared with 14,174 in fix1 and 15,897 for full ×3
with the real fixture (14,871 for UX 1's synthetic baseline; 14,862 for the
original synthetic baseline).
The measured agm2 Results times were **788 s** for baseline, **779 s** for the
group subset and **744 s** for fix1's 93.06% view subset. At approximately
**263 s** per original baseline full Vienna run, weighting the current PR plan
by that 4,954-check baseline projects **347 s (5.8 min)**, below the **450 s**
target. This is an expected runtime, not a measurement: setup and interactions
have different costs. The coordinator's PR CI on agm2 measures the actual
result; no local browser run is part of this change.

The lightweight tests also preserve the 4,957-check synthetic UX 1 baseline and
104 additional checks per real fixture, exact measured variants, explicit
booleans, setup dependencies, sequential zone orchestration and executed-count
reconciliation.
Use an approved browser test host; an installed browser guard refusal is a
blocked check and must be handed to the coordinator without bypassing it.

Every P3–P6 inbox push first runs `acceptSnapshot` in Node against the prior
accepted record and the board's receipt clock. Unexpected rejection stops with
the contract rule and path before HTTP or a page wait; rejection scenarios name
their expected status and reason. Partial-day replacements wait for the refresh
and render, including changes to today's reason that leave calendar HTML intact.
Default-line coverage uses a reasonless snapshot accepted while the day was open
and retained into the next day. Reason overflow is measured at the enclosing
note and individual lines: the paragraph deliberately allows the 4 px reason
box overhang within the note's reserved padding.

P3–P6 share browser teardown: request a graceful close, wait for process exit,
then remove the profile. A stuck browser gets SIGTERM and then SIGKILL with
bounded exit waits; if it still has not exited, cleanup fails and retains the
profile. CI scratch removal retries filesystem contention up to five times
(100 ms delay); workstation scratch still goes to Trash.

Vienna day keys always come from the explicit `Europe/Vienna` zone in
`contracts/vienna-date.mjs` and `time.mjs`; Results uses that same zone for its
instant-to-day index. UTC date getters serve calendar arithmetic only. The DST
fixture includes both 02:30s and the exact fallback boundary on **25 Oct 2026**;
Node tests also check both midnights of that 25-hour day. Full daily summaries
reconcile the five closes on 25 Oct in every host zone.

`createFeed().refresh()` waits for acceptance, including unchanged worker
replies, and overlapping polls share their pending read on the page and in the
worker. Each fetch and its response body share a 15-second deadline; expiry
aborts the request, records the existing failed-read reason and releases the
read so polling and manual refresh can retry. A fast state
read can advance the clock and display Stale before a Results worker answers;
dispatch alone must not count as a completed refresh. Otherwise the next
refresh after a rejected push can be skipped while the previous read is busy.
The worker regression holds replies explicitly to exercise this ordering,
rejection retention and fallback completion without timing sleeps. P4 keeps
the rejection assertion and its existing timeout.

The gate holds the render budget's CI guard (2.5 × the reference budget,
ADR §9). The budget itself is measured on a reference device (mbp2606 or
mbp2607) with the same workload:

```bash
npm run budget:reference
```

## Run

```bash
node server.mjs
# listens on 0.0.0.0:8080
```

**Docker (local example — bind loopback only):**

```bash
docker run --rm -p 127.0.0.1:8080:8080 \
  -v joe-board-data:/var/lib/joe-board \
  -v /path/to/push-token:/run/secrets/joe-board-push-token:ro \
  joedesk:26.09.14.17.08
```

## Deploy notes

### Read routes — trusted external OAuth

OAuth remains external. Dynamic reads of data, history, results, state, Fleet
Config and its audit log require the trusted proxy's `X-Auth-Request-User`;
missing/invalid identity receives 401 `auth_required`. The proxy must strip
client identity headers and keep the service private. P6 owns that integration.
Only `/joe/healthz` is the new anonymous health route; `/healthz` and `/readyz`
retain their legacy probe responses. Static UI/assets remain behind external SSO.

`/joe/healthz` reports the actual `release.json` version/scheme, server clock,
contract-set identifier, per-feed state/receipt age and gateway confirmation,
check age and closed reason. Data, History and Results use timed `fresh`/`stale`
states. Fleet Config is desired policy rather than an observation stream: a valid,
unrejected stored revision reports `current` at any non-regressed age, and that age
is only time since the revision was received. Contract-set revision 12 adds
`current` only to `feeds["fleet-config"].state` under the unchanged
`inspr.joe.healthz.v2` schema ID; the validator still accepts an older v2 document
that called current config `fresh`, but this server and release smoke no longer emit
or require that ambiguous label. Rejections and clock regression retain their
failure states. Settings uses the same wording: **Current · stays current until
replaced**. The board light and desk cards do not use Fleet Config age to warn
about timed staleness.
Never-received feeds have null age and
`feed_not_received`, including Results before its first accepted push. Data/history
without observations return HTTP 503 with that reason, distinct from a missing
route. Health has no money, identifiers, paths or diagnostic text. The historical
`calendar` scheme remains readable; this branch reports its CalVer3 candidate.
Authoritative live adoption still requires the P6b and coordinator gates.

`/joe/state.json` is the protected read model for P3: serverNow, four feeds with
progress metadata, safe data projection and panel states. Anchor serverNow to
the browser's monotonic timer when headers arrive, before consuming the body;
slow bodies cannot reset snapshot age or restore Live. The Today explanation
uses this anchored clock's New York day (browser time only before an anchor is
available). Pass feed metadata and prior cells to the shared
selectors. `valueReceivedAt` is the original retained-cell receipt. Data/history
responses also send `X-Joe-Server-Now`, data generation progress and any closed
feed rejection reason as headers. A rejected push leaves the last good snapshot
and its original receipts available, including to cold clients. Feed-level
rejection reasons live in headers/state; only actual session or KEEP-policy
constraints withhold current values. The server never rewrites producer-owned
API readiness. `contracts/read.mjs` handles SSO redirects, 401/403 and invalid
refreshes with retention. Replayed deliveries show retained/advisory state,
preserve the original age and cannot freshen data or turn healthy cells red.

`/joe/results.json` serves the last accepted results v2 snapshot with its
original server receipt and any persisted rejection reason in headers. Before
the first accepted push it returns 503 `feed_not_received` with the v2 schema
identifier and server clock. The P4 board reads it every 30 s in its read
worker (shared `acceptRead`, then indexed once) and uses its existing
live/stale/rejected/unavailable states. History stores only observations
and null gaps, never the UI's assumed/interpolated continuity values.

The server also keeps **`desk-closes-state.json`**, an independent mode-0600
record of the last exact History-equity observation for each desk and Vienna
date. A data acceptance backfills any still-retained History rows and records
the current exact desk values even if short History cannot write. Each desk
advances independently; null, retained or reason-bearing money cannot erase or
renew a close. No missing date is synthesized and no previous close is carried
into another date. The bounded 2 MiB store keeps the latest 2,196 observed
dates and survives History's 14-day cut and server restarts.

For a finished past Vienna date, a non-null executor
`days[].desks[].equityClose` is authoritative. The last exact board observation
is exact at its own timestamp but may be an earlier intraday value, so the
protected Results read uses it only to fill an omitted/null close or a missing
desk/date; it never replaces a different executor close. From the ledger's
first retained observation onward, the read has one row and all three desk
cells for every Vienna date through the Results generation date. Added rows
derive only their exact trade count, realised net and fees from the Results
trade list; a desk with neither a reported nor observed close gets an explicit
null. The persisted producer snapshot remains byte-for-byte unchanged.

The still-open current Vienna date is provisional: Results calculations use
the current non-retained desk equity from the data snapshot, not either daily
close, and stay unknown when current money is unavailable. Quiet days, US
holidays and weekends may still use the observed fallback, while an explicit
null prevents a legacy cross-day carry. If the enriched clone cannot remain a
valid Results document within its byte budget, the read serves the unchanged
accepted document. The worker includes projected daily cells in its
unchanged-read identity, so it does not wait for another executor sequence.
Existing `missingDays` still reports a producer summary that was absent; a
server-derived row does not erase that diagnostic.

JOED-150 records exact whole-account EUR equity/cash (including kept holdings)
in **`account-history-state.json`**, envelope `joedesk.account-history.v1`.
It has its own 14-day retention, bounded account compaction and 2 MiB cap.
Compaction keeps recorded points at most 15 minutes apart wherever the input
points were that close, preserving real gap edges and exact values.
History thinned before this release keeps its old gaps until it ages out
within 14 days.
Desk `history-state.json` stays byte-compatible v2: its fields, compaction timing
and `sizeBytes` remain desk-only. Authenticated GET-only
`/joe/account-history.json` exposes the account points and independent daily
closes. Each store writes independently in the snapshot step.
Account points preserve the same accepted producer timestamps as desk points;
both envelopes use server receipt time. The contract's shared five-second
producer-skew tolerance applies without clamping point timestamps.

`account-closes-state.json` stores the last exact value of each field per
**Vienna calendar day**, using the broker's observation time and separate
field timestamps. Missing fields/days remain missing; nothing carries into
another day. These are last-observed daily values, not NY market closing
valuations. The latest 2,196 observed dates (at least six years of daily data)
fit a bounded 2 MiB atomic/fsynced mode-0600 store that survives restart and
the short series' 14-day cut.

For either account store, missing files start empty with `feed_not_received`.
Damaged/oversized/unknown-format bytes are atomically preserved as
`<filename>.damaged-<UTC instant>` before a replacement write. A durable
`discontinuity: {at, reason, preservedAs}` keeps `contract_invalid` visible
after recovery and restart; a bounded `<filename>.discontinuity.json` journal
protects the rename/replacement interruption window. Future versions remain
untouched and read-only with `store_version_unsupported`. Temporary file or
journal read errors leave bytes in place, report `history_write_failed`, and
retry the load before appending. Invalid journals keep the affected store
read-only with `contract_invalid`. Loss markers never expire automatically;
each later corruption gets a new timestamp/name. To recover a journal or
acknowledge a loss, stop the server and retain a complete backup, then restore
a matching valid store/journal pair, or clear the valid envelope's
`discontinuity` and retire its journal together. Restart and verify the series;
acknowledgment does not reconstruct missing data. Store failures are
independent. See [the History contract](docs/joe-history-contract.md) for
stored shapes, recovery, retention and the endpoint. No pusher contract or
chart UI changes are part of this recording work.

**Release 39 rollback:** a pre-JOED-150 server loads the unchanged desk v2 file
and ignores both new account files and their recovery journals/preserved copies.
No desk conversion is required. Retain these files in backups; account capture
pauses during rollback and resumes afterward without inventing missing values.

History's chart is one keyboard stop. Keyboard focus starts inspection;
clicking or tapping leaves the pointer tooltip alone, and arrow keys can then
start inspection. Left/Right inspect the original observations and gap samples;
redundant window edges with the same minute and values are skipped. Home/End
reach the first/last inspection point, and Page Up/Down move by at least ten
points. Escape dismisses inspection, and Tab
leaves the chart. Its polite screen-reader announcement and visible tooltip
share the same Vienna timestamp and selected desk values, explicitly marked
observed, estimated, or no value here. Inspection keeps focus across redraws
and uses the existing fixed chart box and reduced-motion behavior. The chart's
description includes its refresh status and inspection instructions. A data
update or wheel zoom hides a hovering pointer tooltip until the pointer moves
again, avoiding stale values after a redraw. A two-finger pinch measures the
distance between the fingers in any direction (horizontal, vertical or
diagonal); spreading them zooms in around their midpoint's time.

History opens in **Change** (JOED-154, the approved JOED-147 design): every
desk's line is its change in euros since the left edge of the shown window,
so all lines start at 0 on a zero line; **Money** shows each desk's money as
observed. Only the numbers move: the interval classifier, the hatched bands,
the dashed estimates and "coverage unknown" are exactly those of Money, and
the scale's ±0,5 % floor is always taken of the money, so a change of a few
cents never fills the chart. The overview strip keeps the money of all kept
history in both measures. The comparison line and the tooltip follow the
measure: "Change from … to …: J −€ 1,20 · …" (exact, from the stored
decimals) and, in Money, each desk's money at both ends with an arrow
between them. The address names the view,
`#history?range=fit|day|week|month&desk=all|none|j,joe,joel&mode=change|money`:
`onRoute('history', readHistoryRoute)` reads it on every arrival (route.js),
and after each History render `writeRoute('history', historyQuery())`
corrects the address in place, without a history entry; an unreadable part
keeps the current choice, so a link like `#history?range=week&mode=money`
reads as `#history?range=week&desk=all&mode=money`. A manual pan or zoom is
not part of the address.

The vertical axis is a choice of the shared chart component (`chart.js`):
**Auto** re-fits to the shown window on every pan and zoom, gliding over
180 ms (at once with reduced motion); **Max** holds every value the chart has
loaded, so moving never rescales it (in Change: the largest fall and rise
from any kept value to a later one); **Custom** takes a bottom and a top in
euros of the current measure (a point or a comma, no grouping), says
"Custom axis" on the chart and names values beyond it. On a custom axis a
dot (an isolated value's, the newest value's with its halo, the inspected
one's) is drawn only where all its ink fits inside the plot; a value beyond
the axis or at its very edge is instead a small chevron at the edge it
reaches, drawn once, whole and outside the clipped lines (which are clipped
to the plot box plus half a line's width); an inspected value that already
has its chevron is marked by that one alone. Automatic fits (Auto, Max) keep
their dots exactly as before, a compatibility choice: during a re-fit glide,
or settled on a chart without a margin, the newest value's ring and halo can
paint a few pixels past the plot's edge (History's 8 % margin keeps settled
dots inside). A zero line is drawn whenever zero is in
view, whether or not a label sits there. The choice is kept per
chart and viewer in this browser (`createAxisMode(id)`: `get()` and
`setAxisMode({ mode, min, max })`, which returns `{ ok, choice }` or
`{ ok: false, field, error }`; `drawChart` takes it as `axis`, with
`yValues`, `maxValues`, `tickGap`, `ease`, `easeKey` and `again`; without
`axis` every chart draws as before). History keeps one choice per measure
(`history.change`, `history.money`); the account chart (JOED-156) keeps one
(`account`), offered in its own Controls as on History (Max holds every value
of the store it draws, snapshots or daily closes); the Results chart can adopt
it with its own id. Every label on History's axes
and strip keeps at least 56 px from the next as drawn (to a tenth of a
pixel), at every width: ticks sit on whole cents, a label never repeats, and
a range too small for two ticks is labelled at its bounds. Money labels on a
2,5 step keep their decimal on every chart: before JOED-154 such a step
printed whole euros, so Desk's day chart and the Results curve labelled the
2,5 and 7,5 lines "3" and "8". **Controls**,
one small button under the strip, opens the gestures and keys and the
vertical axis; the button again, Escape (focus returns to it) or a click
outside closes it. A first-visit hint ("Drag or swipe to move · ⌘/Ctrl-scroll
or pinch to zoom"; on touch screens "Swipe · pinch · double-tap") goes after
the first drag, swipe, zoom or key and stays gone; its room stays, so nothing
moves. On a phone (480 px or less) Change | Money and the presets share one
row under the desks and Follow, so the chart starts higher. Tab follows what
the eye sees at every width: Follow has a phone copy after the desks (one
toggle, `data-follow`), no CSS reorders the tools. Within a measure
nothing moves: the comparison keeps the height of the longest line its
measure can write. Node tests: `test/chart-axis.mjs`, `test/history-view.mjs`,
`test/ui-modules.mjs`; browser checks: `historyDesignChecks` in
`scripts/browser/history-controls.mjs` (P3).

P2 persists `data-state.json` (snapshot plus progress and retained-cell receipts),
`history-state.json`, `desk-closes-state.json` and `results-state.json` as independent atomic/fsynced
envelopes (mode 0600). Results snapshots, receipts, generation progress and
rejection reasons survive restarts; corrupt Results storage stays untouched
and fails closed independently of data/history. Closed rejection
reasons have a separate bounded file. Fleet Config keeps its audited v1 file and
a server-owned `fleet-receipt.json` for last-good/receipt retention. Refreshes of
an unchanged revision never reset its age. Corrupt sequence/retention metadata
or a corrupt/oversized history store fails closed without overwriting either
store or restarting sequences; restore a compatible backup. Producer generation
more than 5 seconds ahead of server receipt is rejected with `clock_ahead`
before snapshot/history writes, so a higher valid sequence can recover normally.
Legacy data/history files are neither migrated nor overwritten automatically;
P6 owns the compatible backup and cutover. History's `sizeBytes` measures its
complete UTF-8 storage envelope; compaction begins at 80% of 8 MiB. Absolute UTC
buckets are 4 hours on the newest UTC day, 12 hours on the preceding six days,
and 24 hours earlier. It preserves representatives/extrema/value-presence and
bookkeeping edges, daily closes and both ends of every reporting run. The
optional `history-continuity.json` sidecar (`joedesk.history-continuity.v1`)
records exact kept-point pairs known to contain no reporting gap over `GAP_MS`
(20 minutes). Both stores are atomically replaced in the same history-write
step; a matching `historySeq` binds their versions, so interrupted writes or
racing reads fail closed to unknown coverage. Both prune by server-time 14-day
retention. The protected read-only `/joe/history-continuity.json` route serves
these claims to the worker and fallback. Missing/damaged/future sidecars give
no continuity claims; damaged bytes are moved aside before recovery. History
v2 rows and contracts stay unchanged. Compaction keeps history fresh and
retains `compactedThrough` until that range leaves retention. Actual
`history_size_limit` and
`history_write_failed` alarms remain broken until a successful history write
resolves them; deduplication alone cannot clear one. A snapshot rename followed
by a directory-sync failure still records its history point before replying.

The UI gates non-canonical hosts client-side (privacy stub). That is UX only, not a network security boundary.

### Write routes

`POST /joe/inbox` accepts machine pushes with `Authorization: Bearer <token>`. Configure the token via the secret file or `JOE_INBOX_TOKEN`. No browser session or OAuth on this route.
Every bounded write route rejects a valid `Content-Length` above its route limit
before waiting for the upload to finish; chunked bodies remain bounded as their
bytes arrive. Both paths return the route's existing 413 response.

### Results ingress (for the producer)

`POST /joe/inbox/results` uses the **same** `Authorization: Bearer <token>` as
`POST /joe/inbox`: `/run/secrets/joe-board-push-token`, with the existing
`JOE_INBOX_TOKEN` fallback. No new credential or variable; no browser/SSO identity
is needed for this machine route. Keep the protected read behind trusted SSO.

OPS must add a **second token-only edge router for the exact path
`/joe/inbox/results`**, without SSO, next to the existing exact `/joe/inbox`
router. Never use a prefix match: every other `/joe/` route keeps its existing
SSO policy (including the separately documented exact health exception).
This repository documents that edge prerequisite; it does not configure it.

Send exactly one JSON `inspr.joe.household.results.v2` snapshot as the body,
without an envelope, `receivedAt` or `missingDays` (both server-owned).
Validate it with
`validateContract('results', snapshot, {stage: 'ingress'})` from the pinned
`contracts/` package. To check receipt-dependent rules locally, also pass the
expected server `receivedAt` as a validation option; `acceptSnapshot` always
supplies the actual trusted receipt. The UTF-8 request limit is
`CONTRACTS.limits.results`
(8,388,608 bytes); the served snapshot, including the server's `receivedAt`
and diagnostics,
must also fit that contract limit. Money, including gross, stays in exact decimal
strings (up to eight fractional digits) through validation, storage and reads.
Never round before summing; only the board display rounds to cents. Each trade's
`netEur` equals its exact `grossEur` minus `feesEur`.

For each fully covered Vienna date in `days[]`, **every trade closed that day**
must be covered by its desk summary. A desk with closed trades cannot be omitted:
that returns 422 with path `$.days[i].desks.id` and rule `dayDeskRequired`.
Desks without closed trades may be omitted. For each included desk,
`days[i].desks[id].trades` must equal the count of that desk's `trades[]` whose
`closedAt` falls on that date in `Europe/Vienna`; `realisedNet` and `fees` must
equal their exact `netEur` and `feesEur` sums. A zero-trade day requires zero
totals; null totals do not reconcile. A mismatch returns 422 with the per-day
path (`$.days[i].desks.id.trades`, `.realisedNet` or `.fees`) and rule
(`dayTradeCount`, `dayNetSum` or `dayFeeSum`), retaining the last good snapshot.
Trades on dates with no `days[]` entry (for example today before daily close)
are skipped by this cross-check; their schema and trade checks still apply.
Day-level `coverage` is optional: `"full"` (the default when omitted) or
`"partial"`. Use `"partial"` when the day's record may be incomplete, including
a windowed trade record, capture gaps, unattributed activity, stale currency
conversion or a broker-backstop mismatch. Its day/trade cross-check is skipped;
schema and trade checks still apply. Unknown summary `realisedNet` and `fees`
may be `null`. An unattributed-only day can be `{date, desks: {}, coverage:
"partial", partialReasons: ["unattributed_activity"]}` with no trades; it is
not a confirmed zero-trade day. A closed partial day requires a reason. The
open Vienna day may omit reasons when there is no real cause beyond the day
still being open.
KEEP holdings **SXR8 and TSLA are excluded from both `trades[]` and all `days[]`
totals**, including partial days. Results derives trade P&L from `trades[]`;
day summaries are validated, never substituted for the trade record.

On acceptance, the server computes `missingDays`: sorted unique **past Vienna
dates** with closed trades but no `days[]` entry. The protected Results read
includes this server-owned list when nonempty (omitted means no missing-summary
warnings).
This is accepted with **200**, never a rejection for a missing daily entry.
The current open Vienna date and future dates are skipped; a reported
`coverage: "partial"` day is present and does not warn as missing. Dates use
explicit `Europe/Vienna` conversion, including the 25-hour DST day, against
the server's receipt date. Diagnostics stay with that accepted snapshot across reads,
rejections and restart; the next accepted push recomputes them.
The affected calendar day and its trade summary use the existing **Stale**
warning marker, without moving the layout or changing the trade amounts.
The day panel and phone sheet prefix the retained trade count and net amount
with **Stale** and show **Daily summary missing** in the day note.
Desk filtering warns only where the selected desks have trades on that date.

The protected read may project the board's exact daily desk-close store into a
clone of this same v2 document. It fills an omitted/null
`days[].desks[].equityClose` or adds a missing date with trade summaries derived
exactly from `trades[]`; it never changes `results-state.json` or replaces a
non-null producer close. From the ledger's first observation, every date and
desk is explicit. A projected close is the last exact History observation on
that Vienna date; a cell without an exact reported or observed value is null
and is not forward-filled from another date. A finished past date uses the
producer close when supplied. The still-open current date uses current exact
snapshot equity for Results calculations, independent of its provisional
daily cell.

Results marks **closed past Vienna dates** with `coverage: "partial"` as
**Partial**, using the existing half-circle warning SVG and calendar warning
slot. On tinted cells the icon inherits the cell's ink, as Stale does; on a
neutral no-trade Partial it uses the warning token. Desktop cells replace the
note with **Partial** in full ink; phones show the icon.
The cell's accessible label includes “Partial: this day's record is incomplete”
and the reason. The day panel and phone sheet prefix the exact visible trade
count and amount with **Partial**, label known amounts **so far**, and explain
by default on the existing day-note line:
“Part of this day's activity couldn't be confirmed, so its result may be
incomplete.” A partial day with no visible trades shows a muted **—** on the
neutral calendar surface, and **Partial · record incomplete** in the day
summary; it never claims €0, “no trades” or “sat out”. This day-wide warning
also applies when a desk filter has no visible trades. **Stale** takes priority
if both diagnostics occur. From Vienna day D+2, a date D still partial shows
**Stale**, retaining the partial reason and “so far” on known amounts. Its
accessible explanation is “Stale: still incomplete;” plus the reason. Escalation
uses date-key arithmetic, including across DST and month/year boundaries.
The open Vienna date has no marker; its known partial amount still says **so far**.
Its reason note appears only for explicit producer reasons, never the generic
default sentence or a lead without reasons. Narrow day summaries drop the trade count
before the Partial/Stale label, exact amount or “so far”; unknown amounts never
say “so far”. Calendar amounts never say “so far”.
The server preserves producer coverage and nullable summaries on protected
reads and restart; both the read worker and fallback retain partial dates.
All amounts and totals still come from the existing exact trade calculations.
The desktop calendar month summary appends a warning segment, **incl. N partial
days**, counting every closed partial date, including dates escalated to Stale.
Today, future dates and a missing-summary Stale without partial coverage do not
count. With no trades and a counted partial date it says
**No trades recorded this month ◑ incl. 1 partial day**. If room is tight,
“over N trading days” shortens to “in N days”. This line is hidden on phones;
the record-status line, period tiles and week column do not carry the hint.

The hero's stated result (**Up/Down € …**, or **Flat**) and empty-period
sentence append **incl. N partial days** for the selected period, using the
same count helper as the calendar month line. Unavailable, basis-change and
unknown-result explanations keep their full stop and carry no hero hint.
Day, Week, Month, This year and All count closed partial-coverage dates across
their whole range, including Stale-escalated dates and days without trades.
Today, future dates and missing-summary Stale without partial coverage never
count. Desk filters keep the same count because coverage belongs to the whole
day. One warning SVG follows the sentence; tiles and By-desk rows stay plain.
With a hint, the sentence drops its final full stop. The warning SVG itself
separates the hint from the sentence, with one plain breaking space before the
icon, on both the hero and calendar month line. The space collapses at a wrap,
so the icon starts flush with the sentence's first line. The icon and words stay
one nowrap unit. Without a hint the full
stop stays. An empty period (no closed trades and a known, flat result) with
counted partial days says **No trades recorded**, as on the calendar month
line; without them it says **No trades**. Open-position gains or losses keep
their **Up/Down € …** sentence and its hint; the calendar month line keeps its
own coverage hint even when the hero cannot state a result.
The hero's figure column has fixed rows (JOED-151): its heading, the figure
with its percentage line, a three-line sentence row and the split, so a
sentence of one to three lines never moves the split, chart, legend or tiles.
The two explanations that can run longer, a change of basis and an unknown
result, carry their longest copy invisibly in the same row (all three desks,
a Wednesday in May, and each of the widest period phrases), so the split
starts below the sentence's last line and stays put while the view switches
within that state; the row grows only for them. Browser assertions at
320 and 390 px require that for a basis change of one desk and of all
three, and for an unknown result.
Phones at ≤ 700 px keep at least a two-line sentence box in that row. The
browser assertions require the longest eligible empty wording, with **Paper
results start on 30 Sep 2026** and the older **week of 21 Sep**, to fit three
lines at 360/390 without moving the split rows, chart, legend or tiles.
Desktop uses the design's 300 px column (280 px at ≤ 1180 px); at ≤ 900 px
the chart moves under the figures and the sentence spans the hero. Hinted
result and empty sentences may use three lines at 768/1024. At 1440 they keep
two lines where they fit, otherwise three, with the same exact zero-movement
requirement and the hint unbroken.
The dedicated `period-hint` browser scenario checks zero movement of tiles and
hero children at 360/390/768/1024/1440, the desktop line limits, warning-icon contrast
and clipping. It also forbids middle dots in both lines and splitting either
hint unit, while preserving the calendar geometry. It writes full-hero crops,
including the unchanged chart, at
1440/1024/768/390 in both themes, plus 390 without the hint, under `JOED_QA_DIR`
for the visual check. At 1024 the hint must wrap onto line 2, whose left edge
matches line 1 within 0.5 px; `1024-light-results-period-hint-hero.png` is the
visual-check crop. The `partial-days` scenario adds cropped 1440 px month
lines in both themes (`1440-*-results-partial-month-line.png`) and checks that
the month summary keeps its long-to-short wording when space is tight.

On phones, Results calendar amounts use compact forms such as `1`, `4,1`,
`13`, `1k` and `1,2k`, rounded once from exact decimals, half away from zero.
A trailing `,0` is omitted. Phone day cells use the sign and tint for direction,
with no arrow; scaled amounts use 10 px text. Phone cells use 3 px horizontal
padding, with the missing-day warning aligned at the same right offset.
An amount that rounds to zero shows an unsigned `0` and keeps its day tint;
an exactly zero day stays flat.
The cell's accessible label and the day sheet retain the exact amount.
The Results calendar is a named group of date buttons, each with its full
date, result/state and selected state. At 382 CSS px and below it becomes a
three-column agenda with full dates so every day retains a 44 px target. The
383 px boundary and the 390/393 px reference phones keep seven columns. The
42 slots preserve the calendar's height across month changes. Period labels
wrap between the 44 px arrows at 320 CSS px, including the reflow equivalent
of a 640 px desktop window at 200% zoom. Day trades form a list with named
Entry price, Exit price and Net after fees groups in both panel and sheet.
The sheet's labelled, focusable scroll region follows Close in the tab order
with an inset focus ring in both themes.
Page Down/End can reach long trade lists, and Escape restores the selected day.
JOED-140 unit regressions cover markup, the production focus trap and CSS
constraints. P4 adds browser assertions for the 320/360/382/383/390/393 px
layouts, overflow and stable period-control geometry, and keyboard scrolling
with an unclipped focus ring through 99 complete trades; CI runs those assertions.
Desktop week summaries are named groups identifying the week's start date.
The focused `phone-calendar` browser scenario measures the full signed form
set at 360/390 in light/dark against fractional amount-box widths, also
requiring `scrollWidth ≤ clientWidth`. Signed `999k` probes are INFO only;
the formatter emits `1M` for € 999.000. Its five calendar crops show October's
±€ 1.200.000, gain, loss, zero, k and missing-day warning, under `JOED_QA_DIR`.
The generated `index.md` and CI log retain the measurement table.

Day-detail trade amounts keep their full value on one right-aligned line,
with "after fees" under it. Their columns grow to fit, with the original 92 px
minimum for short amounts on desktop. Each trade has two lines (JOED-151): the
symbol, name and meta beside the amount, then the prices as traded, the
trade's own recorded rate ("at € 0,90 per $"; none for a euro price) and its
fees. Names keep at least 120 px and wrap between whole words; only
an individual token wider than the column may break internally. English
company letter runs of eight or more contain deterministic soft hyphens,
with at least three source letters before, between and after opportunities.
`hyphens: manual` draws a hyphen only when the oversized word breaks, without
a browser dictionary; `overflow-wrap: anywhere` remains the final fallback
if even a fragment cannot fit. Symbols, numbers and meta text receive no soft
hyphens, and text comparisons strip U+00AD to preserve the recorded copy.
Copying selected text from the day panel or phone sheet removes U+00AD and
maps U+00A0 to normal spaces, preserving every other character and line break.
Meta units (desk, side/quantity, close time and holding duration) stay together and wrap
between units. Each middle dot is a nowrap suffix of the preceding unit;
after layout and resize, line-ending dots use `visibility: hidden`, retaining
their width so lines stay stable and the next line starts flush.
Entry/exit prices and the rate wrap first, then the entire panel uses the
11 px small token if any row needs it, then fees may wrap. Wider panels recover
their regular price size together. Phone amount columns size to their content;
at every width the prices, rate and fees span the second row beneath the
company and amount columns, so the amount never yields to them.
The focused `trade-amount` browser scenario checks −€ 100.000,12,
+€ 999.999,99 and −€ 1.000.000,12 beside USD price pairs with up to eight decimals at
1440/1024/390/360 in both themes, through the real inbox and worker/fallback.
It asserts exact amount, price, rate and fee text, no clipping or row overflow,
common right edges, desktop-only 92 px sizing, phone content sizing, the price
line under the name (also for the eight-decimal pair at 1440), and exactly
0 px outer movement on open/close.
Range rectangles check every name/meta word, atomic meta units, the 120 px
desktop name floor, full panel-header visibility and the price/fee yield order.
Per-character Range measurements exclude U+00AD, require every broken-word
line to contain at least three source characters, and require a positive-width
soft-hyphen glyph at every break. The 360 million row must exercise a break;
desktop fixture words remain unbroken.
Synthetic copy events at 360/1440 in both themes must copy the full company
name without U+00AD and the visible amount with normal spaces from the sheet
and panel respectively.
Visible glyph checks reject a middle dot at either end of every meta line;
resize and repeated-fit probes verify flush starts, reserved suffix widths,
stable wrapping and uniform panel price sizing, including a roomy peer row.
Widest-row crops go to `JOED_QA_DIR` as
`*-results-trade-amount-{panel,sheet}-crop.png` for the visual check.
Whole-panel crops at 1440/1024 in both themes add
`*-results-trade-amount-panel-full-crop.png` with a 16 px margin beyond the
panel's right edge for clipping and cross-row alignment review. Captures
temporarily expand the list's height at its tested content width and reset
its scroll to the top, then restore the original layout. All four rows,
including every symbol/name first line, must fit inside the list and panel;
bottom-scrolling to the million/short rows had clipped row 1's symbol line.
Symbol checks compare the name prefix with the recorded symbol, require a
non-zero visible symbol box, and verify list/panel containment in capture
state at all four widths and both themes.
The full 360 px sheet in each theme is
`360-*-results-trade-amount-sheet-full-crop.png`, using the same temporary
height expansion to show every row's first line.

**Producer contract pin — manifest revision 6.** Compared with revision 2,
revision 3 keeps the `inspr.joe.household.results.v2` schema identifier and adds
optional day-level `coverage` (`"full"` by default, or `"partial"`), the exact
day/trade cross-check across every desk described above, and explicit KEEP
exclusion from both trade records and day totals. It also removes
`results_not_wired` from the closed reason enum. Revision 4 adds the optional
server-owned `missingDays` read diagnostic and forbids producer-supplied copies.
Revision 5 adds optional `days[].partialReasons` and `unattributedCount` without
changing the schema ID. Revision 6 requires at least one reason for every
**closed partial Vienna day** (date before the server receipt's Vienna date).
The open day may omit `partialReasons` unless a real cause exists, such as
`fx_missing`, in which case emit at least one. `capture_gap` is reserved for a
real mid-day tracking start; an unfinished day alone is not a capture gap.
The enum and canonical order stay unchanged: `capture_gap`, `history_gap`,
`broker_trade_count_mismatch`, `broker_realised_pnl_mismatch`,
`unattributed_activity`, `avg_cost_mismatch`, `fx_disabled`, `fx_missing`,
`broker_evidence_missing`. `avg_cost_mismatch` is reserved: accepted and rendered,
not yet emitted. Reasons must be unique and nonempty and are allowed only with
`coverage: "partial"`. `unattributedCount` is a positive integer (minimum 1), omitted when
unknown, and allowed only with `unattributed_activity`. Invalid combinations or
order return per-day 422 errors. A closed partial day without reasons returns
422 at `$.days[i].partialReasons` with rule `partialReasonsRequired`, retaining
the last good snapshot. Closure uses the same DST-safe `viennaDay` helper and
server receipt as `missingDays`, never the producer or host date. Served
validation uses the persisted receipt, so an accepted open day remains readable
after midnight. Omit `partialReasons` when there is no cause; an explicit empty
array still fails `minItems`.
`{date, desks: {}, coverage: "partial", partialReasons: ["history_gap"]}` is valid;
it shows **—** under every desk filter, adds nothing to sums, and counts as one
closed partial day in the month hint.

Known reasons replace the default note with **Result may be incomplete.** and
one exact explanation per reason in canonical order (see the data contract).
With `fx_disabled`, the board omits `fx_missing`. Unknown codes never appear as
raw text: known codes still render; when none remain, closed days use the default
sentence and today has no reason note. Today with `fx_missing` shows
**No EUR exchange rate was recorded for this day.**
The cell's accessible reason is the first short label plus **, and N more**.
Desktop panels show all reasons. Phone sheets show two reason sentences, then a
44 px **+N more** button on its own row, left-aligned with the text, named
**Show N more reasons** (singular **Show 1 more reason**). The note's text column
and its reason and positions blocks always fill the width available beside the
info icon, with or without the button. Activation removes the button and focuses
the first revealed reason (`tabindex="-1"`) in a polite live region. Its keyboard
focus ring stays inset within that line, at least 2 px clear of its first glyph
and clear of neighbouring reasons. Every reason has 4 px inline padding and
−4 px inline margins in both states, keeping its text aligned with the lead;
the note reserves 4 px at its inline end to contain the overhang without
horizontal overflow. Reopening starts collapsed. The sheet reserves its full
content height, capped at 80vh;
collapsed spare room sits at the bottom, and revealing reasons changes neither
its top edge nor height nor the position or width of already visible reason lines.
Short days have short sheets. A desk filter adds **Applies to the whole day;
this desk may be unaffected.** after the reason or default sentence and before
any “opened …, is still open” position sentences. Today gets desk scope only with
explicit reasons. Position sentences always occupy their own paragraph, 8 px
after the complete reason/desk block in both the panel and sheet. The sheet's
reserved expanded height includes this gap. Count copy
uses “1 trade couldn't be matched to a desk.” or “N trades couldn't be matched
to a desk.”, with U+00A0 between the number and unit. An empty selected desk on
today, including an empty-desk row, reads **No trades so far**, without Partial
or “record incomplete”.

JOED-40 prepares a real-producer CI slot in `fixtures/results/real/`. Only JOED
adds files there, after Amy's paper-proof sign-off. Raw inputs and identity maps
stay outside the checkout. Run:

```sh
node scripts/anonymize-results.mjs /private/input.json /private/new-output.json
node scripts/anonymize-results.mjs --check /private/new-output.json
```

Both ingress producer snapshots and served snapshots use the existing offline
Results contract validator, before and after anonymization. The schema-derived
allow-list preserves constants/enums (including desk ids and reasons), symbols,
currencies, dates/instants, decimals, quantities, FX rates, numbers, nulls and
structure. It replaces trade `id` with `rt-anon-N`, optional `company` with
`company-N`, and every FX `source` with `source-N`, deterministically in first-seen
order per category. These are the only identifying/free-form string fields the
current contract accepts. Account ids/hints, order/exec ids, permIds, orderRef,
person/host fields and any other unknown string fail closed with a JSON path
(exit 1); malformed JSON or other contract-invalid input exits 2. They cannot be
silently added or stripped from this closed contract. Decimal strings are never
converted or reformatted. A deep projection check preserves every other leaf.
The CLI creates a new 0600 output, refuses overwrites/symlinks, and prints counts
or paths only. `--check` requires canonical synthetic tokens in all free-form
fields, preventing unrecognized name/id patterns from slipping through.

`npm run test:contracts` (and `npm test`) validates every real JSON and its
already-anonymous check; the empty slot logs `no real fixture yet`. P4's fixture
list automatically includes the real files at 1440 and 390, light and dark,
using their captured clock, the same model comparisons, explained-dash and
complete-section assertions, and accessibility/layout audit as synthetic files.
PR CI runs P4 in UTC, Europe/Vienna and America/New_York. No local browser is
needed to prepare or validate the fixture.

After OPS confirms exact deployed commits, the follow-up can run:

```sh
node scripts/set-deployment-pins.mjs --producer SHA40 --pusher SHA40 --executor SHA40
```

At least one flag is required; each can be used on its own. Every pin must be a
40-hex **nixcfg** commit, confirmed by OPS. `--pusher` and `--executor` update
`participants.pusher.deployment_pin` and `participants.executor.deployment_pin`;
a missing or malformed participant fails without writing the manifest.
`--producer` updates `participants.producer.deployment_pin`. Only when that flag
is supplied and the producer participant is absent, the helper adds it in the
pusher's shape: the requested `deployment_pin`, `required_contract_set_sha256`
from the manifest's active set, `required_data_schema` set to
`inspr.joe.household.results.v2`, and pending status
`Amy JOED-20 real producer rehearsal/sign-off required`. The release checks
permit this additional participant; no validator change is needed. The helper
never creates a top-level `producers` key. Unknown/duplicate flags, missing
values and invalid SHAs fail. Existing statuses, unrequested pins and activation
wording stay untouched; recording a pin does not claim sign-off. No deployment
pin is set by this tooling change.
`release/contracts.json` **is inside** `release/closure.json`, whose
bytes are pinned by `CLOSURE_SHA256` in `scripts/check-release.mjs`. A future pin
change invalidates the current closure: prepare a new, later release reservation,
closure file hashes and closure pin, and immutable release set through the normal
reviewed release process. Never reseal or republish `261016151218.0.0` or
`261019102825.0.0` with new bytes. This tooling leaves contracts and pins unchanged;
JOED-58 reserved sequence 26 for the cut-over retry's changed board bytes; that
release was deployed. JOED-59 reserved sequence 27 for the changed health and
smoke semantics; that release is now live. JOED-60 reserved sequence 28 for the
bounded yellow broker-check warning; that release is now live. JOED-70 reserved
sequence 29 for the calm status line; that release is now live (JOED-75).
JOED-77 reserved sequence 30 for performance at a glance; that release is now
live (JOED-78). JOED-81 reserved sequence 31 for Round 2: calmer outage view;
that release is now live (JOED-84). JOED-85 reserved sequence 32 for Phase B:
exact desk money and position values (JOED-55); that release is now live (JOED-87).
JOED-90 reserves sequence 33 for Results speed fix (JOED-89).
Never reseal or republish sequences 26, 27, 28, 29, 30, 31 or 32 with these new bytes.

JOED-20 producers must re-vendor the complete self-contained `contracts/`
directory, including `vienna-date.mjs`, and re-pin to `release/contracts.json`'s
`contract_set_sha256`; an earlier digest does not cover revision-10 acceptance
and reads. The release manifest's pusher/executor requirements carry that
same digest. This remains a coordinated cutover candidate, pending
producer rehearsal and sign-off.

### Results screen: layout and deep links (JOED-151)

Results follows the approved board design (JOED-147). Under the period tabs
(Day · Week · Month · This year · All), the stepper and the desk filter, one
hero card names what it shows (“Result · All desks · this week”), then the
figure, the All-desks percentage with the money it divides by (“+0,16 % of
€ 14.973,88”), one sentence and the split (closed trades, still open, before
fees, fees) as signed amounts in no-wrap spans. The chart sits beside the
figures and under them at ≤ 900 px; its legend names the line (“Result so far
· All desks”), the dashed zero and “No index chosen”, which replaces the
former benchmark row. Eight compact tiles (four columns, two at ≤ 1180 px, one
at ≤ 382 px) keep their info controls; a value steps its size down to its
tile, and phones give each value of a pair its own line. By desk is one card:
J, Joe, Joel, then All desks, every bar coloured by its own sign; the facts
column shows above 700 px. The calendar and the selected day's trades share
one card, and a listed day ends with “Prices in USD, as traded. Fees and
results in EUR at each trade’s Interactive Brokers rate (€ per $). Kept
holdings never appear here.” (plain words: no control joins the phone
sheet's focus order). Phones keep the day sheet; its body ends above the
home indicator (the bottom inset, `--safe-bottom`, added to its 20 px bottom
padding, 20 px where unsupported). Numbers, bases, Partial/Stale markers,
empty and error states are unchanged.

All Results-only CSS is one block in `public/joe/app.css`, between
`Results (one block)` and `end of Results`; a unit test fails if a
Results-only rule appears outside it. The hero chart has one seam:
`renderCurve` (`public/joe/results.js`) describes the line (points, time
domain, colour, the period-start money for the minimum span, the design's
quiet time marks, axis labels, tracking marker, words) and `drawResultChart`
draws that description, today with `chart.js`: one thin line without an
area, a dashed zero, and a mark at each Vienna midnight in a week, each
Monday up to 120 days, otherwise each first of a month. The shared
time-chart component replaces only `drawResultChart`.

**Deep links.** A Results view has one address:

```
#results?period=day|week|month|year|all&date=YYYY-MM-DD&desk=all|j|joe|joel
```

- `period`: `day`, `week`, `month`, `year` (This year) or `all` (All time).
- `date`: the calendar's selected day, a Vienna date inside the period. Day
  is that date; Week is the Monday-to-Sunday Vienna week that contains it;
  Month its calendar month; `year` its calendar year (this year runs to
  today, an earlier year is the whole calendar year); All the whole record.
- `desk`: `all`, `j`, `joe` or `joel`.

The page keeps the selected day inside the period shown, so one date names
both: choosing Day, Week or Month shows the one that contains the selected
day, and selecting a day moves the period to it; This year is this calendar
year, so a selected day of another year gives way to today; All holds any
day. Days still ahead are disabled on the calendar, as the stepper stops at
today. The month the calendar shows is not part of the link.

Every parameter is optional: a missing one keeps the current view, which on a
fresh page is This week, today and All desks. Invalid values (unknown words,
impossible dates, dates after today or before the stepper's first month) fall
back silently. A link from outside waits until the record's tracking start
and the server's date are known, as a cold load begins before both; it is
then checked and applied once, and the address keeps it meanwhile. A newer
address replaces a waiting link, and any change of the view drops it. A link
whose date is today keeps following the board's today.
Examples: `/joe/#results?period=day&date=2026-10-28&desk=j` (one session for
J), `#results?period=all` (All time), `#results?desk=joe`. The address always
shows the current view in this canonical form with all three parameters (the
nav's bare `#results` too, once Results shows its view). Each change of
period, desk, step or selected day adds a history entry, so Back and Forward
restore every view, each at the reader's place on it; a link from another
screen opens its view, and `#results/<element-id>` still scrolls to an
element. Results goes through the one router (route.js): it reads a link with
`onRoute` before it renders, also one that arrives while Results is shown
(go() hides tips and closes the day sheet first), and writes its address with
`writeRoute`, a push for the reader's change and a correction otherwise.
Desk's links use this format; History has its own `#history?…`.

### Two proven Today conversions (JOED-149, contract-set revision 11)

The data ID remains `inspr.joe.household.v2`; revision 10 and revision 11
payloads are accepted together. A payload has no separate revision tag.
Revision 11 adds the optional, pusher-owned field
`desks[].pnlSources.day.fx = { start: { source, observedAt }, end: { source, observedAt } }`.
Every object is closed. Both sources must be `ib-account-ExchangeRate`, the
source currently proved by the pusher's IB account conversion path. Instants
use the existing canonical UTC format `YYYY-MM-DDTHH:mm:ss.sssZ`.
The pair belongs to an available `sod-virtual-equity` desk day source with a
non-null `periodStart`: `start.observedAt <= periodStart` and
`end.observedAt >= start.observedAt`. The field carries no rate values;
existing revision-10 `money.fx` provenance is unchanged. Aggregate DAY and
OPEN sources do not accept the pair. Omit it for a desk with no foreign leg
or without proof; it is never fabricated from a timestamp or free-text detail.

Both proven conversions can support exact euro Today even when the rates
differ. The board retains its existing exactness, freshness, gateway, NY-day
and null-reason rules; adding the pair cannot promote an inexact amount.
For each exact desk carrying the pair, Details says
“converted at the start-of-day rate from HH:MM and the current rate from HH:MM”.
Those clocks always use Europe/Vienna, including DST, independently of the
browser's timezone. Details displays no rate values. Revision-10 payloads
and revision-11 payloads without the pair render as before. Invalid proofs
are rejected as `contract_invalid` with a field/rule diagnostic; the existing
last-good and rejected-update presentation applies.

When the read model withholds an amount and demotes its P&L source to
`unavailable` (including expired gateway checks and KEEP policy changes), it
removes the source's `fx` pair in the served projection. Available sources
and the accepted feed's original proof remain intact. KEEP-withheld desks
show no conversion row in Details, including when a prior Today was retained.

DEVOPS owns the later pusher flip, following JOED-86/87: re-vendor the entire
`contracts/` bundle at the revision-11 digest in `release/contracts.json`,
retain rev-10 output compatibility until the board is deployed, and then
emit both proved observations from `provenDayFx`'s SOD/current evidence for
each eligible desk. Preserve the two independent rate values in their existing
calculation/provenance path, withhold exactness on missing proof, and omit
`fx` for euro-only desks. The interim `day.detail` text is not structured
proof. Real producer/executor compatibility, immutable deployment pins and
Amy's sign-off remain required; synthetic fixtures do not supply them.
JOED-149 changes no release coordinate or deployment pin and does not reseal
the runtime closure. A later coordinated release must reserve and seal its
own candidate after review; sealed-build integrity checks remain closed until then.

### Phase B exact money (JOED-85, contract-set revision 10)

The data ID stays `inspr.joe.household.v2`. Every valid revision-9 payload
remains accepted, including the live Phase A null/`not_exact_yet` switch set.
Revision 9 already allowed non-null desk money, native position values,
per-value `money.fx` provenance and a position's callback `updatedAt`; these
fields are reused. Revision 10 adds only optional pusher-owned
`desks[].pnlSources` and the append-only reasons `sod_missing`,
`ledger_unreconciled`, `position_stale`. The schema/manifest, validator and
selector, complete contract digest and all participant requirements in
`release/contracts.json`, runtime closure and its checker pin move together.
Historical revision and release records remain unchanged.

Amy's binding JOED-55 specification (2026-10-25T20:14Z) governs producer
exactness; accepting a shape does not prove its underlying broker/ledger data.

Amy's board display rule (JOED-91, 2026-10-26, release 33) is applied in
`public/joe/board-state.js` after the unchanged contract selector.
`not_exact_yet`, `sod_missing`, `ledger_unreconciled` and `position_stale`
always show a dash, including when a feed or gateway failure masks the scoped
reason. The cell keeps its scoped not-exact explanation and neutral info tone;
feed transport/rejection failures remain visible in the header and Details,
without turning a deliberate dash into a red missing-money fault. Halt,
broker-down, stopped-feed and frozen-producer checks retain their precedence.
An outage may retain individual last-good observations with their own
age and reason, for strictly less than 60 minutes from their original receipt;
an unknown age or age ≥ 60 minutes shows a dash. Retained inputs never feed
board totals, since-start figures, ranking, Results' current money, kept-worth
sums or percentage bars. Independent exact siblings stay usable. Recovery
shows the new exact observation. Withholding derived amounts preserves value-free
health evidence: retained equity keeps the existing five-minute yellow grace,
while missing or older equity and higher-priority health failures keep their
existing red rules. Existing caption reserves stay fixed;
rendered pixel verification remains a coordinator gate. This board-only policy
does not change revision 10 or require producer re-vendoring.
When Today is a broken dash, its local caption states the reason unless the
board's state line already explains it. This includes pending start-of-day
results and every revision-10 exactness reason; repeated section reasons stay shared. Multi-desk
fault captions are capped within the existing two-line reserve (three on phones),
with their full text retained for accessibility and in the hover title.

Mixed Open blockers name both the desks waiting on prices and the desks whose
result is not exact, in the same order regardless of the feed's desk ordering.
An absent P&L source stays absent; it is not evidence of a broker fault.
Absent Open figures and their summary say “unavailable”, agreeing with the light;
an all-price-wait household keeps “Waiting on prices” through retained observations.

JOED-148 (board only, no figure changes meaning) states each dash's reason once
and promises no time. Other missing figures name their supplied reason directly
(“Today: not reported by the broker”), or say “not reported” without a reason.
A reason-less Today or Open summary never claims that board data has not arrived.
`not_exact_yet` reads “not exact”; the other not-exact
reasons add their own words (“Not exact · start-of-day value missing”). A
not-exact household Today names the desks that keep it from being exact,
from the board's own per-desk cells (“Not exact for J and Joe”); a reason that
every desk shares needs no names, and other desk states keep their own word
(“Not exact for J; last good for Joe”). Today's sentence never repeats a reason
that the caption or section line shows. It gives each exact desk's own Today
(“Joel is flat today.”), or “No desk has an exact result for today.” A dash
with neither (a household Today missing without a reason) keeps its statement
in the sentence: “Today’s result is not available.” Dashes are
named “‹label›: not exact · ‹reason›”, never “not reported”, and so is a
not-exact Cash on Desk and in Settings (caption “not exact”, name “Cash: not
exact”), through one shared `dashWords` in `ui.js`; their info icon is
a pointer tip hidden from screen readers, so the reason is spoken once. A desk
card adds no line for a not-exact Today that is its only problem: the icon and
the dash's name and title carry it. Details' “Today’s result” row lists every
desk, exact ones first (“Exact for Joel; not exact for J and Joe”).

JOED-148 also removes permanent noise. A desk card shows its Learning line
only when the feed reports learning. The pusher's own valuation sentences
(“Paper desk values are available.”, “Some paper desk values are
unavailable.”, “Valuation is not exact yet.”, “Valuation unavailable pending
exact source validation.”) are not desk activity: the card says “Joe is
working.” or “Joel is sitting out.” instead, while any other action sentence
stays verbatim. Check-in warnings on phone rows and Details' “Checked in” row
appear only when the feed carries check-ins at all (the v2 feed sends none); a
desk missing from a feed that does still says “Check-in: not reported”. A stuck
desk reads “‹desk› is stuck: its trading activity can’t be confirmed.” Today's
chart renders only with a line to draw: without a clock, on a day without a
session, before the open or before the first result point the box is hidden
and takes no space (the market block above already gives the session and the
next opening), so the hero shrinks wherever the chart's 196 px minimum set its
height. The phone section is then titled “Market hours” instead of
“Today’s chart”. Within a phase nothing moves; the box appears with the first
point of a session.

JOED-206 applies the same rule to History's Desk changes. The v2 producer
writes one of the valuation sentences into every desk's `action`, by how many
of its money figures it withholds, so the list recorded a “what it does” entry
each time a figure turned null or came back and pushed real changes out of its
20 shown entries. The sentences live in one list (`PUSHER_STATUS`, `events.js`,
shared with the desk cards): they are never a desk change and never the suffix
of a state change (“Now sitting out”, not “Now sitting out: Valuation is not
exact yet.”). A list stored by an earlier release is read without them. A
desk's own activity sentence is still recorded. A v2 `issues` reason code reads
in the board's reason words (“Desk ledger not reconciled”); an older feed's
sentence stays as sent, with a capital first letter.

Amy's A3 (2026-10-29, JOED-148) changes one light rule. During New York
regular hours a Today that the feed explains as not exact no longer turns the
header yellow: the board stays green, and Details says why once, in its
“Today’s result” row (“Exact for Joel; not exact for J and Joe · ‹reason›”, or
“Household not exact · ‹reason›; each desk exact” when only the household
total is withheld); no separate note repeats it. One classifier,
`classifyDay` / `classifyDays` in `board-state.js`, decides every Today, the
household's and each desk's, over all of its channels: the board's cell (value,
state, freshness, last good), the money reason, and the source's status and
reason. A fault on any channel wins over “not exact”; “exact” needs a
trustworthy current value (`trustedCurrent`: shown, fresh, no reason, not an
outage's last good value, its source available) and no reason on any channel;
“not exact” is a dash whose every reason is a not-exact one. The light stays
green only when the household Today and every desk's Today are each exact or
not exact: a current household total never excuses a desk whose Today is a
fault. The board gives such a desk's cell the fault as its own reason, so its
card, the hero and Details name the same thing, and it withholds the household
Today rather than show a total across that desk. Real gaps keep yellow
`day_pending`, now worded “Today’s result is late — reload; if it stays, tell
Amy” (compact “Result late”), and Details names each one: “Today’s result is
unavailable during New York regular hours: ‹reason›.” for the household,
“Joe’s Today is unavailable: ‹reason›.” or “Joe’s Today is only a last good
value: ‹reason›.” for a desk. The light, the hero's desk names and sentence,
the cards and Details all use the classifier, while `exactCell` keeps its
separate money rule (JOED-96 replays). Transport failures and stale or missing
feeds keep their earlier, higher-ranked warnings. Not-exact values still never
turn the board red (JOED-103), and no copy promises when a value becomes exact
(A5).

JOED-157 applies the same classification to Open result. `classifyCell(cell, channels, field = 'dayPnl')`
is the shared classifier; `pnlChannels(data, scope, field)` gathers the money
reason and source (desk source, falling back to the household source), and
`classifyCells(states, data, field)` classifies the household and all three
desks for `dayPnl` or `openPnl`. The Today APIs remain thin wrappers. Amy's A3
green-for-not-exact approval applies to Today only. During regular hours,
Open stays green only when the household and every desk are exact. A not-exact
Open keeps the existing yellow `open_unavailable_rth` price warning. The producer's
`open_pnl_unavailable` is an explicit Open-only waiting reason: it keeps “Waiting
on broker prices” with no reload or “tell Amy” action. Other reasons outside the
known not-exact set remain faults; Today keeps its original reason set. A fault
on any channel wins, with yellow `open_fault_rth` and “Open result is unavailable”.
A desk fault also withholds the household Open amount, including when the
producer supplied a current total. Household Today and Open captions name the
faulty desks and their reasons first, using each desk's own state word, followed
by not-exact desks or desks waiting on prices (for example, “Last good for Joe ·
not reported by the broker; not exact for J”, or “Unavailable for Joe · not
reported by the broker; waiting on prices for J and Joel”). Headlines, Details,
cards and phone summaries agree on those words. Retained observations keep
their last-good ages. Before any snapshot, or when the household and all faulty
desks are simply not reported with no reason or unavailable source, the board
keeps the absent state rather than inventing a fault or blaming desks. The
cold page still says “No numbers yet: no board data has arrived.”
Details names each
faulty desk and its reason and keeps the household problem line for a not-exact
Open. Its “Open positions” row explains non-exact results
(“Joe and Joel: exact; J: not exact · ‹reason›”)
and household-only gaps, rather than showing an available valuation method
over a fault, including a household fault beside desk gaps. For both Today
and Open, a faulty blocking desk supplies the withheld household's fault
caption before any not-exact blocker, regardless of desk order or a preexisting
not-exact household dash. Open source status alone can invalidate an otherwise
current amount. Higher-ranked feed and broker warnings retain their priority.
`test/open-result.mjs` checks all 10,368 combinations of twelve desk conditions
across three desks and six household conditions (including money-channel and
source-channel price waits, a household price wait, and an amount beside its
own fault) against an independent
plain-words oracle, through the light, hero/summary, Details, cards and phone
rows. It also covers source fallback, unavailable source status and every
known not-exact reason; the Today regression suite remains separate.

Amy's A4 (2026-10-29, JOED-148): Since start counts from 10 Sep 2026, 00:00 New
York, for all three desks. `SINCE_START` in `public/joe/performance.js` holds
that New York day beside `STARTING_MONEY`, citing the pusher's `PERIOD_START`
(J's `FIXED_PERIOD_START` is the same instant). A desk's own
`accounting.periodStart`, when the feed sends one, wins for that desk. The hero
and the cards read “Since 10 Sep”; the hero caption gives the percentage's
basis from the configured money (“of € 15.000 · after fees, incl. open
positions”), Desks' money reads “started with € 15.000 on 10 Sep”, and phone
rows say “Since” under a phone-only “Since 10 Sep” in the Desks heading. When
desks start on different days the hero says “Since start” and each card keeps
its own date. Results' `trackingStart` is checked against each desk's
effective day (its own accounting date, else 10 Sep), never against the
fallback alone. A desk's own date stays shown; a fallback day that Results
contradicts becomes “Since start”. Details then names the actual days, e.g.
“Since start dates differ: Results start on 12 Sep; J counts from 12 Sep, Joe
and Joel from 10 Sep. Desk shows no date for Joe and Joel until they agree.”
The light is unaffected. Since start's explanation retires “J’s bookkeeping starts on its own
date” and resolves its day, starting money, each desk's share and “Same start as
Results · All time” (only once Results agrees) from those values at display time.

Release 35 (JOED-96, Markus Desk f3b46a8d) extends this outage policy to a
stopped DATA feed (`snapshot_stale`) or frozen producer (`producer_frozen`).
Individual observations keep their stale value, caption, age and reason below
the same 60-minute age limit; at the limit they become dashes with
their reason. A frozen producer ages from the last advancing generation
(`generatedAdvancedAt`); new receipts, rejected pushes and failed reads cannot
renew that age, re-show an expired value or defer expiry. The hero's board caption
uses the same generation clock as the individual value captions, including after
the values expire. These inputs never feed totals, since-start, percentages, ranking, relative bars,
kept-worth sums or Results' current money and period percentage. Results
explains the late/stuck DATA feed or retained DATA outage inside its existing chart status box,
including after the retained value expires to a dash, even
when the closed-trade record is fresh. Fresh DATA restores current money and
derived figures together. Replays retain their existing advisory policy;
header health and retained-value grace are unchanged.

Phone desk summaries reserve the same 16 px label and 20 px money lines for
amounts and dashes. Currency baselines cannot change the summary height when
a stale estimate becomes a kept estimate or changes back; the estimate mark
and state icon stay in the label's existing box.

Release 34 (JOED-93 follow-up: JOED-98/94/95) also treats revision-9
`baseline_pending` and `day_pnl_unavailable` as missing exactness, never as
last-good. The server clears the cell's durable last-good when any of these
six reasons arrives, even alongside a value or behind another reason; only
a new exact observation restores retention. Startup checks the latest snapshot.
On first load of a pre-release-34 store (Today cells have no `valueSource` key),
the server also drops non-null day/equity cells from earlier receipts: release 33
stored only `{value, valueReceivedAt}`, so their historical exactness cannot be proven.
This one-time cleanup costs at most 60 minutes of last-good display. The server
attempts to persist it at startup with explicit Today provenance keys. If that
write fails, it logs a value-free line and keeps serving the cleaned in-memory
store; the next accepted snapshot persists the cleanup, or the next boot repeats
it. Current observations keep their Today source and observation date; unrelated
cells and sequence metadata survive, and new exact values retain normally.
The board withholds current scoped exactness failures even when gateway or
feed failures mask their reason; historical exactness is enforced by the server.
Today belongs to the observation's America/New_York date: a missing baseline,
an outage over New York midnight or a late receipt of yesterday's observation
shows a dash with its reason on the hero, every desk card and phone row.
When the board detects yesterday's observation itself, it says “waiting on
the start-of-day value”; an existing outage reason still takes precedence.
Since start and other outage retention keep their existing rules. Internal
Today observation dates and source metadata persist across server restart
without changing the producer contract. Session-open estimates say **Estimated** beside desktop and
phone desk Today figures, with the hero's full explanation in the accessible
label, without repeating “Today” in the phone row's accessible name. A retained
estimate keeps its mark during an outage. Marks use 10 px text with space
reserved in the label. Desktop cards keep the mark beside Today; expanded
phone cards reserve a 30 px label box in every state and put the mark below
Today, keeping it clear of the state icon at 360 px. The compact phone Today column is 96 px (48 px for
the mark, 48 px for Today plus its state icon), taking 14 px from the flexible
identity column; Since start stays 82 px. They have no hover title. Detail values
and dashes use the same 26 px block flex box, avoiding the inline money baseline's
extra 4 px. Money and target geometry stay fixed across states; CI checks
exact/estimate transitions at 360/390/1024/1440 and stale/kept estimates at
360/390, in both themes and normal/wide fonts, against the complete label content.

| Field | JOED-86 emission rule |
| --- | --- |
| Position `quantity`, `mark`, `marketValue`, `openPnl` | Exact broker portfolio callback values for that conid only while fresh. Money keeps its native currency. Keep the actual callback time in `updatedAt`; a new envelope or position-list completion never refreshes it. Stale callback: all affected fields null with their own `position_stale` reasons. Missing/unverified callback: null with `not_exact_yet` (or `source_unavailable` when not reported). |
| Desk `money.equity`, `openPnl`, `totalPnl` | Current v1 FIFO desk ledger values, only when that desk reconciles with broker positions and has no unclaimed/pre_ledger rows. Unreconciled: null with `ledger_unreconciled`. Stale or otherwise unverified inputs stay null with their actual reason, never re-stamped carried v1 money. KEEP contributes nothing. |
| Desk `money.dayPnl` | Current proven desk equity minus its saved, once-daily exact SOD at the agreed America/New_York midnight boundary, with no missed snapshot. Missing/reseeded SOD or a v1 `session_open_proxy`: null with `sod_missing`; do not promote an estimate to exact DAY. Ledger reconciliation and freshness gates also apply. |
| J-family FX | Reuse `desks[j].money[field].fx` on each converted EUR value: actual `base`, `quote: "EUR"`, positive decimal `rate`, `source`, and actual `observedAt`. Carry the rate used by the calculation, not a later rate. Missing/stale rate or timestamp withholds the affected money. J rolls J and J2–J5 together. |
| Desk since start (`totalPnl`) | The verified base is **€5,000 per desk**, **€15,000 aggregate**, not €15,000 per desk. If that desk's base is unknown, send null with `not_exact_yet`; never infer its base from current equity. Preserve any verified `accounting` period and `historyBasis`. |
| `totals` | Exact decimal sum for each field only when all three desk inputs for that field are exact; otherwise null with the blocking reason. No partial sum, KEEP, or broker-account NAV is a desk total. |
| Cash | Account-level `brokerAccount.cash` only: raw IB `TotalCashValue` in base EUR, same whole-account scope as NAV including KEEP. Keep missing/non-EUR/stale cash null with its own reason. There is no desk cash field: omit it (do not add `money.cash`, even as null). |

For independent desk DAY/OPEN, each desk may send `pnlSources.day` / `.open`
with the existing source shape (`status`, `method`, `currency: "EUR"`,
`scope: "virtual-desks"`, `observedAt`, optional `periodStart`, `reason`,
`detail`). The source applies only to its containing desk and overrides the
corresponding top-level source. Exact desk DAY uses `sod-virtual-equity` with
the real `periodStart`; exact desk OPEN uses `owned-lots-current-mark-fx`.
Unavailable sources use `status: "unavailable"`, `method: null`,
`observedAt: null`, and a closed reason, also present in the money reason bag.
The aggregate source is unavailable when its total is null; exact sibling
desks keep their own available evidence. Omitting the new sources keeps rev 9's
all-or-nothing aggregate evidence rule. New unavailability reasons cannot
accompany a non-null field and cannot fill cells from older retained values.
Session/KEEP safety still overrides every source; served desk evidence is
withheld alongside the money it describes.

The base finding comes from nixcfg `origin/main` (read-only),
`hosts/hsb0/docker/joe-board-pusher/project.mjs:12` (`VIRTUAL_EQUITY = 5000`),
`desk-ledger.mjs:404` (passes `virtualEquity: 5000` for each desk), and
`family-ledger.mjs:440` (the `virtualEquity = 5000` default). That parameter
becomes `virtualCapital` at line 456; lines 622–623 compute net PnL and equity
including that capital.
`public/joe/performance.js:6` keeps the established €15,000 aggregate base;
neither data nor Fleet Config declares individual starting capital. Per-desk
percentages therefore remain absent. Today/Since start aggregate percentages
already render when their complete exact inputs exist.

KEEP SXR8 and TSLA remain account-level `scope: "keep"`, `desk: null`, inert
and excluded from all desk money. Position DAY is not made exact merely by a
portfolio callback: omit it or send a reasoned null until independently proven.
The board shows the new reasons as “start-of-day value missing”, “desk ledger
not reconciled”, and “position update is old”, preserving one repeated reason
per section and full accessible field explanations.

`fixtures/phase-b.json` contains synthetic exact and mixed snapshots (one desk
unreconciled, another missing SOD, a stale conid beside a fresh conid).
`test/phase-b.mjs` covers old/new acceptance, FX, complete totals, null reasons,
actual selectors/rendering, percentages, restart and session expiry. Position
last price, worth and open result, kept rows and per-currency kept totals use
exact decimal units through formatting: one half-away-from-zero rounding to
cents, with no Number conversion of money. Half-cent fixture values exercise
this path in unit tests and P3/P5; units also preserve large amounts and
cancellation before rounding. P3's `phase-b` scenario checks exact values;
P5's checks mixed values and exact
recovery, at 1440/1024/390/360 in both themes through real ingress. Browser
execution and visual verdict remain with PR CI on agm2 and the coordinator.

JOED-85 reserved sequence 32 / `261025221940.0.0` at
`2026-10-25T22:19:40Z` for Phase B; that release is now live (JOED-87).
JOED-90 reserves sequence 33 / `261026070713.0.0` at
`2026-10-26T07:07:13Z` for Results speed fix (JOED-89) and reseals its runtime
closure. Sequence 32 remains immutable deployed history. Publication,
cross-family review and deployment gates remain with the coordinator.
JOED-86 must vendor the complete revision-10 package and its digest before
activation; existing deployment pins and prior producer sign-off prove rev 9
only. PAPER remains the only mode; LIVE stays locked.

Contract-set revision 8 (JOED-49) adds optional `brokerAccount.cash` as EUR
`money|null`, owned by the pusher. Amy's definition is IB account summary
`TotalCashValue` in base currency EUR: the raw decimal lexeme at account level,
the same scope as NAV including KEEP (`paper-account-including-keep`), and the
same `observedAt` as equity. Preserve the broker bytes: no float conversion or
rounding in the producer or storage. Missing or non-EUR means null with a
reason; never derive cash from NAV or desk totals, or convert another currency.
`brokerAccount.reasons.cash` supplies cash's own closed null reason, following
the per-field bags on desks/totals. `brokerAccount.reason` remains equity-only
and cannot justify null cash. An explicitly null cash without its own reason
fails with `reasonRequired`; a value with a reason is accepted, matching equity.
Rev-7 payloads omitting cash or the whole account still validate when their
position nulls carry reasons as described below. Old durable cell sets retain
their sequence and last-good observations on restart. The data ID stays
`inspr.joe.household.v2`.

Revision 8 also permits null `positions.rows[].quantity` and adds the closed
per-row `reasons` object with optional `quantity`, `mark`, `marketValue`,
`dayPnl` and `openPnl` reason refs. Every explicitly null field requires its own
reason. The existing session exception is unchanged: `positions.reason` may
justify row nulls while the API session is unconfirmed; it cannot justify
them when the session is confirmed. Optional omitted money fields remain
accepted. An omitted row `openPnl` shows a plain muted dash without a title or
reason. Only explicitly present null `dayPnl` / `openPnl` fields add their
per-field reason to the row. KEEP rows retain symbol, side, `scope: "keep"`
and `desk: null`.
This tightens rev-7 acceptance for unreasoned position nulls at Amy's request;
no v2 producer has shipped, so no live producer payload is affected. The
historical session fixtures still exercise their unchanged panel exception.
The frozen-ready fixture also carries row reasons because its advancing-push
test initially uses a still-confirmed check; its original payload observations
and panel expectations stay unchanged. `fixtures/positions-null.json` adds
reasoned KEEP nulls and a stage0 null mark.

Contract-set revision 9 (JOED-52) adds optional pusher-owned `reasons.desk`
to that closed per-row bag and appends `desk_unmapped` to the reason enum,
preserving its earlier order and the `inspr.joe.household.v2` data ID.
A broker-reported non-KEEP position absent from the dated ownership mapping
stays `scope: "stage0"`, `desk: null`, with `reasons.desk: "desk_unmapped"`;
the producer never guesses a desk or drops the row. A stage0 null desk without
its own reason fails `deskRequired`. A desk reason with a non-null desk, or
on any KEEP row, fails `contradictoryDesk`. KEEP still requires `scope: "keep"`
and `desk: null` without a desk reason; legacy rules and all rev-8 payloads
stay valid. The API-session exception cannot replace a desk reason.
The board's existing name line reads **No desk · not matched to a desk**,
also in title and accessible name, with no desk colour or mark. Unmapped
stage0 rows sort after all desk rows, retaining other ordering, and add
nothing to desk figures or Today totals. When any are present, the subtitle
counts every listed row and names the unmatched ones: `4 open · 1 not matched
to a desk · each in its own currency`. Without them its wording is unchanged.
An unknown worth has no visible bar track; the hidden track retains its space.
KEEP rows have no worth track. Amy's switch
snapshot keeps their values null with `not_exact_yet`; the row shows em
dashes with each value's own reason, without partial totals.
An accepted KEEP change applies as soon as the settings file is replaced,
before receipt persistence or action-log finalization. A failure in either
step returns HTTP 500 with the saved revision and leaves the audit pending;
Settings reports the change as saved. Later data pushes and history still use
the new policy, even after a clock rollback. The receipt records the actual
observation time; failed receipt writes retry without renewing its age.
After any position-list fallback, including
`retained_values`, the board filters both lists against the current KEEP
partition and its mandatory SXR8/TSLA floor. Moved rows are withheld until
matching producer evidence is available, preserving the lists' original age
and exactness. They cannot supply desk figures or Results position notes;
affected prior desk amounts and household totals are withheld too.
`fixtures/positions-unmapped.json` supplies this synthetic row. P5's existing
`positions` scenario adds real-ingress, accessible-copy, neutral-identity,
ordering, row-count, figure-exclusion and exact 0 px cash/KPI/card movement checks,
plus an exact 0 px row/cell/track check when the unknown-worth track is hidden,
plus `<width>-<theme>-desk-unmapped.png` crops at 1440/1024/390/360 in both
themes. Browser execution and visual approval remain with CI/coordinator.
The cash and KPI sizing reserves include the new short reason through
`CELL_REASON`, with their existing geometry checks unchanged.

JOED-60 excuses null equity with `gateway_unconfirmed` only while the broker
state is `unsure`, the real gateway has a canonical `checkedAt`, and the shared
gateway panel's check age is known and below 180 seconds (`FEED_STOPPED_S`).
An excused cell makes the header show yellow **Broker unsure** immediately,
ahead of stale-feed and other yellow warnings; the cells still say
**Unavailable · broker connection not confirmed**. A missing or invalid real
check, an unknown age, an age of 180 seconds or more, or null unconfirmed equity
while the broker is `OK` or degraded stays red `equity_unavailable`. Receipt age
never substitutes for a missing broker check. Other missing-equity reasons and
the halt, ledger limit, broker-down, stopped-feed and stuck-producer red rules
keep their precedence.

JOED-57 treats null desk equity with `not_exact_yet` as deliberately uncaptured,
so an otherwise healthy board stays **Board OK** and Details adds one neutral
“Desk values are not exact” line. Other missing reasons stay red except for
the bounded broker-check gap above; retained values, stuck desks and regular-session result warnings keep
their existing rules. `NOT_EXACT_TONE` in `health.js` defaults to `green`;
`yellow` opts into `values_not_exact` after those checks. Null not-exact cells
use the neutral info SVG with existing tokens and spacing. JOED-57 kept contracts
at revision 9 and left its release coordinate unchanged.

The header status stays on one line at 360/390/1024/1440 px. A hidden CSS
sizer reserves the longest existing status, “Broker unsure”, in the rendered
font, so status changes move no header component. At widths up to 400 px the
brand shows its logo and retains the accessible name “JoeDesk”; PAPER stays
visible. P5's `not-exact` checks the real-ingress Board OK / Needs fix / recovery
sequence in both themes at all four widths: status height equals one line box,
no horizontal overflow, and the brand, PAPER, status and theme button stay
inside the header with no intersecting bounds. Its exact 0 px checks include
the status and its label. These browser assertions run in PR CI.

The reason enum appends `not_exact_yet` (the broker reports it, but it is not
yet captured exactly) and `source_unavailable` (the broker did not report it,
or did not report it in the required currency). Board copy is “not exact”
(JOED-148: the board cannot say when a value becomes exact) and “not reported
by the broker”. `source_not_authoritative` still means the
kept-holdings list disagrees. Desk and KEEP null values show an accessible
em dash plus visible per-row reasons; KEEP remains read-only. A missing
market-value summand makes the entire kept worth unavailable with its reason,
including stale and broken states; it never displays a partial total.

The independent `paperCash` panel follows account freshness, retention and
API-session checks. The read model withholds broken retained cash with its
own reason; an unconfirmed session nulls cash alongside equity. Desk has a
separate supporting Cash figure, and Settings appends it to the account
row. Both use the label “Cash” and caption “cash · as the broker reports it”.
They show two decimals using exact integer units for display only, with
the untouched broker lexeme in title and accessible name. Null Cash shows a
muted dash in the Desk figure with its reason once beside it; a reason shared
with the account value stays in the change line. Settings shows the reason
once inline. Both accessible names carry the same reason. A not-exact Cash
says “not exact” instead (JOED-148). Rev-7 omission reads “no data received yet”.
Desk reserves fixed caption lines inside each cell; Settings reserves the actual
wrapped value/stale/null reason forms, including the session reason at 360 px. They wrap
text and keep the existing header. P5's `cash` cases cover real ingress, stale, null, API-session loss,
rev-7 omission and recovery at 1440/1024/390/360 in both themes, with exact
component geometry checks, overflow/clipping assertions and
`<width>-<theme>-{desk-hero,settings-account}-cash-{value,null}` crops.
Browser results and visual approval remain with CI and the coordinator.
The three account/result captions retain their overlapping, accessibility-hidden
caption samples, including unknown ages, 999 days and 23 h 59 min. All four
secondary cells now use equal fixed caption blocks; Cash needs no hidden samples.
The primary Since start caption retains its content-sized grid reserve.
CI owns the rendered geometry and overflow result.
P5's `positions` cases assert null KEEP quantity and values with visible and
accessible reasons, a stage0 null mark, and no `button`, `a`, `input` or
`[tabindex]` inside any `[data-keep]` row. At 1440/1024/390/360 in both themes,
they check overflow/clipping and emit `<width>-<theme>-desk-kept-null` crops.

Contract-set revision 7 keeps every revision-6 payload valid and the data ID
`inspr.joe.household.v2`. The optional executor reason `results_capture_failed`
means results capture is failing. Settings and Desk add “trading continues” only
for a running/degraded executor with no global halt, executor halt or brakes,
and no reported unreachable broker. Settings keeps the executor’s status tone.
For an unpaused degraded executor, Desk’s health explanation adds “Paper executor
degraded: results capture failing, trading continues (ledger 3,2 MB of 8,0 MB).”
using the reported size; without ledger fields it omits the parentheses.

JOED-70 replaces the earlier header pair, always-visible status strip, fresh
card check-ins and footer data age with one shared header status button.
Green reads “Live · updated 9 s ago” (on a phone, “Live · 9 s”), using receipt
age and the existing age formatter. Yellow/red show the top-ranked problem;
“Emergency stop is ON” keeps first priority. Health ranking, all thresholds,
JOED-60's broker gap, `not_exact_yet`, and Settings runtime content stay intact.
The control has a fixed width and tabular numerals. Fitting yellow sentences
appear in the control. At compact widths (≤1100 px), or when measurement shows
the full sentence would overflow, it switches to a short label and the reserved
56 px line below the header displays the sentence and action in yellow, at body
size with a status icon and space above the hero. Its button has a 44 px target.
Red always uses that line. Each non-green sentence appears once outside Details;
green may stay compact on narrow screens. The line ends in an ellipsis when
necessary and retains a complete title. Its space stays reserved in green, so
tone changes and ticks cannot move the content.

JOED-152 (the JOED-147 design) keeps the header one row at every width: the
wordmark, PAPER, Desk · Results · History, the light, Settings as a gear and
the theme button. Settings left the reading nav; the gear carries
`aria-current="page"` on Settings, as the nav does on its screen. Above 480 px
the nav stays in the header (tablets included); up to 480 px it is a bottom
bar: a solid surface with a hairline, padded clear of the safe area
(`viewport-fit=cover`; page gutters keep clear of a landscape notch), and the
page's content and Details end above it. Every inset is read once into
`--safe-bottom`, `--safe-left` and `--safe-right` (app.css), which browser
checks override to stand in for a phone. Every header control is a 44 px
target, whatever it draws, and no target overlaps a neighbour's (browser
checks hit-test them with `elementFromPoint` across the fitted steps). When the measured row does not fit, `fitHeader` (app.js) applies
steps in order until it does: the wordmark goes, the nav drops its icons, gaps
tighten, the nav keeps its icons alone (each button keeps its name), and last
the light narrows without its chevron (its whole sentence stays in its title
and name). Only the viewport and the fonts decide the steps, never the light's
words. `moneyNoWrap()` (ui.js) keeps a signed amount and its sign on one line
in running text; the header shows no amounts, so the screens' captions adopt it.

Routes (route.js) are `#desk`, `#results`, `#history` and `#settings`, with an
optional `/anchor` to scroll to (`#settings/mode`, `#history/j-accounting`)
and an optional `?query` that belongs to the screen
(`#results?period=day&date=2026-10-28&desk=j`, `#history?range=week&mode=money`).
The address keeps the screen and its query; an anchor only scrolls, and an
unknown route is Desk. The nav, the gear, `data-go` controls (with an optional
`data-query`) and plain clicks on same-page links add a history entry, so Back
and Forward walk the screens; on the screen already shown, a bare one (its own
nav button, the gear, an anchor) keeps the query that screen gave its address
and adds none, and the screen's reader does not run again, so its state
(Results' browsed month) stays and only the scroll or the anchor applies. The
first load, Back, Forward and a typed address only correct the address. Each entry keeps the reader's place
(`createPlaces`, which makes every history call the board makes): read before
the page changes and kept for the entry being left (by the board's navigation
or the browser's), so Back and Forward return to it. One saver also writes it
into the entry's state: a scroll or its end asks, a write lands at most once
per 500 ms, and hiding the page or leaving by the nav flushes it. Saves stop
at 60 history calls in any 30 s, navigation counted, so WebKit's limit of
about 100 keeps room for navigation, which always goes through. A reload
returns to the entry's place once the page has grown to it (its data comes in
after the load), unless the reader scrolls first or 15 s pass. A
screen reads its own parameters by registering one reader,
`onRoute(screen, read)`: `go()` calls it with the route's `URLSearchParams`
before the screen renders, on every arrival; an absent parameter keeps that
screen's current choice. A shown screen writes its own query with
`writeRoute(screen, query, { push })`: the reader's own change of the view
pushes an entry, so Back returns to the view before; a correction replaces
the address, and never one that changed outside the page and still waits for
`follow()`. Both take go()'s history step through the same places, so they
count against the one budget. Results (JOED-151) is the first screen with a
reader and a writer. Node tests: `test/header-nav.mjs`; browser checks:
P3's `nav` group (its `routes`, `bar` and `header` checks) and the width sweeps.

The header button and visible problem line open the shared, opaque Details
dialog on every screen. Its full sentence wraps at the top, in view on opening.
It holds the former strip's numbers, broker check age, emergency-stop state,
data time/age, and all their existing term explanations, plus each desk's
check-in age. Escape closes the dialog and returns focus to its opener
(an open term tip consumes the first Escape). Fresh desk check-ins are hidden;
at the existing 60-second boundary they return in the stale tone. The footer
retains the read-only paper-board promise and version. A polite live region
announces each change of ranked tone/reason once, without announcing age ticks.

JOED-77 puts Today and Since start beside each other as the two primary Desk
figures, each with euros and a signed percentage to two decimals. Today uses
`dayPnl / (equity - dayPnl) × 100`; Since start uses `totalPnl / 15000 × 100`.
The existing aggregate practice-capital base is retained: neither the data
contract nor fleet settings supplies a starting base. Individual desk percentages
are omitted for the same reason; their term explanation says why. The History
model's assumed € 5.000 is a chart estimate, not evidence of an individual base.
All percentage arithmetic uses exact decimal BigInt units and rounds once;
missing, nonpositive, retained, incompatible or not-exact inputs omit the
percentage. An estimated session-open day also omits it. Desk cards rank by
their since-start euro result, best first, retaining current order on ties and
putting unavailable results last. Position rows keep their instrument currency:
the current row contract supplies neither a separate EUR result nor a usable
native-to-EUR rate (a rate from another row or the results record is not used).

JOED-83 adds the selected period's percentage beside the Results hero's euros
for All desks. All time divides by `STARTING_MONEY` (€ 15.000), matching
Desk's Since start for the same aggregate result. Other periods divide by
`STARTING_MONEY + prior.units.net`, equivalent to the after-fee `rollup`
from `trackingStart` through the day before the period starts. JOED-89 caches
that exact cumulative result in each record index's BigInt `netPrefix`, built
once from carried equity closes. A date lookup replaces the full prior rollup
on each switch; current money and basis-change checks still run on every call.
Pre-tracking closes retain their exact value or unknown state across gaps at
tracking start; periods starting before or at tracking still use the initial base.
Unknown closes recover only with a later known close, and a new record gets a
new prefix. `node scripts/benchmark-period-base.mjs` compares the old and new
Node model paths over the 14,000-trade/288-day fixture and eleven switches;
browser render-budget validation remains in CI. The base includes open-position
movement without summing closed trades alone or rounding either input to cents. Individual
desks, empty periods, basis changes, unknown/non-exact results and unknown or
nonpositive bases omit the percentage. The shared Desk formatter retains its
two decimals, signs and tones. Since JOED-151 the percentage sits under the
euros with its base, “of € …”, a term that opens the existing Result
explanation; “the money at the period start” stays in the accessible text.
Both figure columns reserve their width when the percentage is absent, with
tabular numerals and fixed height. Results unit tests cover the exact base,
rounding boundaries, Since start parity and omissions. P4's existing number
comparison now checks percentage presence, value, tone, meaning and bounds
for the standard fixture's All desks and individual-desk selections; its
existing tick/filter geometry checks include the figure and percentage slot.

A snapshot state shared by money cells appears once in the hero's board caption.
Shared not-exact reasons use “Numbers: not exact” in both the hero and
Account section, appending the reason when it adds information. Real faults
keep `Numbers unavailable · <reason>`. P3 checks each broken hero cell and
includes synthetic generic, shared and mixed not-exact/fault cases (JOED-107).
The cells keep subtle state icons. Different states, reasons, ages, missing
values or retained observations keep their own explanations; positions and kept
holdings retain their section state lines. Caption and percentage space stays
reserved across ticks. Results' eight metric help controls are small info icons
with names of the form “Learn about Typical win and loss”, opening the same
explanations. Two-value metrics use two reserved numeral rows inside fixed-height
cards, including unavailable and single-value states, without clipping or scroll.
`test/performance-glance.mjs` covers exact percentage math, omissions, ranking and
caption sharing. P3 preserves the Desk state/geometry checks with the new hero,
order and shared caption; P4 checks all info controls and both value rows against
their card bounds. Browser validation belongs to CI.

JOED-81 also shares repeated field reasons within each section. During a broker
outage the hero/account caption says “Numbers unavailable · broker connection
down”; Positions and Kept holdings each say “Prices unavailable · broker
connection down”, with the section's age and incomplete-worth notice where
applicable. Desk cards state the common reason once in their existing chart
status; different observation ages remain on their own lines. A different row
or cell reason stays beside that field. Every missing money or position value
keeps its field and complete reason in its accessible name and title.
Collapsed phone summaries retain the icon and short reason, with each distinct
reason once in their complete accessible copy. Expanded summaries leave the
shared reason to the section body while preserving independent warnings.
Opened Account repeats the hero's shared reason once inside its own phone
body, in a fixed 48 px state box (two 18 px lines plus 12 px padding), empty
and hidden from accessibility when fresh; desktop keeps the existing hero
caption. Grid layout prevents an inline status's baseline from growing this
box. Desk reasons stay inside the fixed 84 px chart; Positions and Kept keep
their existing state lines and phone reserves (48 px and 62 px respectively).
A null position's today's result keeps “Today’s result: —” when its reason is
shared by the section; the dash's name and title carry the complete reason.
A different reason remains in the row's field reason list. Both use an
always-present two-line detail reserve, empty and hidden from accessibility
for omitted or valued optional results. Independent field reasons remain whole
and can grow beyond that baseline. Phone position summaries reserve three
12.5 px text lines for side/quantity, last price and worth; Kept reserves two
lines for side/quantity and last price, and one for its phone worth summary.
The read-only Kept caption reserves two lines on desktop and five on phones,
including space for either its paper-account figure or dash. These reserves
keep the fresh, stale, broker-down and cash-session templates from shrinking
when values become shorter. Other visible dashes retain their complete field
and reason in their accessible names and titles.
`test/ui-modules.mjs` covers reason aliases, mixed ages, exceptions and labelled
dashes. P3 reuses `a-gateway-up-but-dead` for section counts and a fresh-to-outage
geometry check at 390/1024/1440 in both themes. The phone transition checks
visible collapsed summaries first, then opens the disclosures and checks each
body and its rows; expanded and collapsed geometry checks remain. Execution
belongs to agm2 CI.

JOED-206 keeps a position's Today's result out of the section's shared reason.
The v2 producer sends every position row with a null Today's result
(`not_exact_yet`) beside real prices; two such rows, and the two kept holdings
are always two, made the section say “Prices unavailable · not exact” above
prices it showed. The shared reason is now the panel's own or that of missing
quantities, prices, worths and open results. Today's result has no column: a
row says “Today’s result: not exact”, or keeps “Today’s result: —” while the
prices share that reason. On a phone, a row's not-exact Today's result is no
warning of the closed section either (it led the section's one line for good,
ahead of a panel that went stale); a missing price, an unmatched desk and a
faulty Today's result still are. The feed's quantity is the broker's signed
position: a short holding reads “Short 12”, as Results writes a short trade,
and its worth keeps its sign. `test/live-feed-shape.mjs` renders a snapshot of
the producer's shape.
The hero keeps its primary results, sentence and board caption on the left,
with the clock and chart on the right. Its supporting figures (Open result and
Desks’ money since JOED-153; the paper account and Cash are the whole-account
block's above the hero since JOED-156, below) share one row below both columns
above 1180 px. The chart fills the primary area's height, removing the
empty right column. At 481–700 px the order stays primary results, secondary
figures, then clock and chart. Settings keeps its existing cash layout.
Each secondary cell reserves five 16 px caption lines (eight on phones) inside
the cell, with a 20 px label and a 28 px value row. AC-19 compares the
supporting captions through the shared copy normalizer, preserving the phone's
nonbreaking space before middle dots.
The fixed 80 px caption block (128 px on phones) remains state-independent. The hero
has no reserved card height. Fix 4 removes Cash's hidden sizing paragraphs:
the more-specific `.kpi .c` block display had defeated their grid overlap and
inflated every stretched secondary cell. CI's 1440 primary/chart height of
about 272 px plus the new 147 px secondary row, 10 px gap and 46 px padding
predicts a hero near 475 px. At 1024 the 2×2 secondary grid is 291 px, giving
`max(primary height, 272 px) + 347 px` (roughly 619–670 px, font-dependent).
These are CSS estimates; browser height and zero-shift verification stay in CI.
Desk check-ins stay on one line. A long status yields with an ellipsis and a
complete native title; cards below 340 px retain the check-in on the name row.

Desk's whole account (JOED-156: `account.js`, `account-model.js`,
`account-worker.js`) fills JOED-153's slot above the desk hero, its own card:
the IB paper account incl. kept holdings (`brokerAccount.equity`, EUR) as
Desk's largest number, its change for the chosen range, Since start from the
Settings account start, Cash, and the kept holdings each in its own currency
(display only, never actionable). A value that is not current and exact
states its own state in the block's change line; the desk hero's board
caption covers the desk figures. Cash is Desk's Cash figure (JOED-49) in the
block's “Since start · Cash” line, as designed (“Cash € 4.212,77”; Settings
keeps the caption “cash · as the broker reports it”): two decimals, the
broker's exact lexeme in its title and accessible name, a missing Cash a
muted dash with its reason stated once (“no data received yet” when none
came), a not-exact one “not exact” (JOED-148) and an outage's kept Cash
withheld (JOED-91); a reason the account value shares is said once, in the
change line. On a phone the block stays open, first on the screen (no
collapsed section): the value, the change, one Since start · Cash line,
Account details (the kept holdings, the start), the ranges and a 120 px
chart. Its link to the account start is a plain route link
(`#settings/set-account`); its chart reads the account history in a module
worker; its first-visit hint is every chart's (`chartHintSeen`,
`dismissChartHint`); its Controls offer the vertical axis (Auto · Max ·
Custom, `createAxisMode('account')`). P3 reads the block where it read the slot: AC-9's paper
account, AC-19's title, chip and unreported Cash, the fixtures' and journeys'
account state and change line, the phone first screen and the outage counts;
P5's Cash phases read its line. The Since start · Cash line reserves, by the
block's real content width from 240 px up, the lines its longest form needs
(amounts up to €1e9, ±99.999,99 %, every Cash reason, in SF Pro and DejaVu
Sans; test/account-hero.mjs); longer content or a narrower block wraps on,
visibly.

JOED-79 changes only Desk at widths up to 480 px. The first screen contains
the existing header status control and reserved red/yellow problem line,
then (since JOED-156) the whole account, open, above the bottom navigation;
Today and Since start with euros and percentages, the one-line Today summary
and three ranked desk rows follow it (P3 keeps the 1600 px collapsed page
budget for everything below the whole account). Each row retains its desk mark, name, state word,
Today and Since start euros, tones and state markers. Tapping it exposes the
original complete card, including action, all three figures, chart and learning.
The Account figures, today's clock/chart, Positions and Kept holdings have
separate native button disclosures, initially collapsed. Buttons expose
`aria-expanded` and `aria-controls`, support Enter/Space and have targets at
least 44 px tall. Expansion survives ticks and navigation during the current
page visit, with no additional browser storage or server writes. Resizing
above 480 px exposes every original detail; returning restores phone choices.

Collapsed summaries show the worst actual state and its short reason in one
fixed-height line with an ellipsis. The complete set of reasons remains in
their title and accessible button text. Partial/null row fields and
unmatched desks count even when the overall position panel is fresh. Old or
missing check-ins, stuck desks, blocked learning, unavailable history and
unknown market hours stay visible in their affected summary. Positions shows
its open count and Kept holdings its count. Since start retains a three-line
phone caption whose complete text opens in the existing explanation tip;
Today's one-line summary also opens its complete sentence there.

CSS-only budget at 390×844: 54 px header + 56 px problem reserve +
285 px primary card + 64 px Desks heading + three 66 px rows and two 8 px
gaps = 673 px, leaving 99 px above the bottom navigation's 772 px top.
JOED-82 replaces each 92 px row's automatic tracks and 28 px warning reserve
with explicit 36 px identity/money and 14 px warning tracks, plus 8 px padding
at either end. The reserved warning line remains even when fresh; this keeps
state and tone changes from moving the rows. The CSS gap from the end of that
line to the card/section end is 8 px (previously about 25 px with stretched
automatic tracks); the list itself has no
trailing padding or collapsed-detail gap. P3 measures both gaps at 360/390 in
both themes and retains its 44 px target, first-screen and zero-shift checks.
These are CSS calculations; rendered measurements remain for agm2 CI.
The primary card is 14 + 20 + 32 + 0 + 53 + 24 + 48 + 0 + 44 + 0 + 36 + 14:
padding, date, label, numeral margin, numeral, percent, caption, sentence
margin, sentence target, board-caption margin, board caption and padding.
The numeral, sentence and board-caption margins are explicitly zero on phones;
money type sizes and the three-line Since start explanation are retained. The four
76 px disclosure summaries, their margins, footer and bottom navigation
allowance put the collapsed page at roughly 1,300–1,450 px. These are estimates,
not browser measurements; CI owns rendered heights, both themes, 360/390 px,
no horizontal scroll and zero movement on ticks. 1024/1440 retain their grids.

P3/P5 explicitly open phone disclosures before the existing detailed checks:
AC-19 supporting figures and captions, full desk states/bars/sparklines,
positions, kept exclusion/inertness/worth, nullable rows, cash states, geometry
and tick movement. P3 adds default collapsed 360/390 captures, first-screen
bounds above the navigation, compact-to-full value/ranking parity, page height,
Enter/Space expansion and exact zero-shift checks. P3 failure fixtures and P5
not-exact/cash/partial-position cases separately check the collapsed warnings.
The Positions preview capture opens its disclosure before taking the crop.
`test/phone-first-screen.mjs` adds small, browser-free state/markup tests;
the coordinator runs browser CI and review after this local handoff.

Fix 1 corrects the disclosure handler's tooltip call so one native activation
opens each detail and renders its charts. Missing Cash summaries use the same
missing-feed reason as the figure; unavailable money takes priority over an
old check-in while keeping its true neutral or error icon. Cash's value,
broker caption and independent reason have explicit text separators even in
a collapsed body. The padded full desk detail is the phone header's query
container, preserving the name-row check-in and invisible 44 px term target.
P4 opens those full cards before its unchanged header measurements; the shared
clamp inventory now includes the phone's existing Since start explanation.
P3 requires at least 8 px clearance above the navigation.

Fix 2 retains the warning reserve while limiting its visible text to one
14 px line. Rebuilding a section restores its disclosure bodies' visibility
before handing focus and a pinned explanation to the replacement term.
P3 opens the phone disclosures and scrolls the Account term into view before
measuring its baseline and dispatching the pin click; Account now follows
the expanded desks, so its old unscrolled click was outside the viewport.
The P5 Cash session probe changes the connection on a clone of its baseline,
preserving actions, learning and position identities. Replacing those with
shorter fixture text had shrunk `.now` and `footer` in the expanded cards above
Account. A failed session also requires null current desk/account money and
position marks, independent reasons, unavailable result sources and no current
money evidence; keeping the baseline's observations caused ingress to reject
the probe with 422. The corrected clone meets that contract and retains every
geometry assertion. Its Node test uses the real ingress preflight before
checking isolation and the broker panel state.

Fix round 3 also gives the Results tests' markup-only sinks an empty
`querySelectorAll`: they have no disclosure bodies, while the real patcher now
queries those bodies before a rebuild. That missing test DOM method caused
35 rendering tests to throw before checking their markup. The runtime patcher
and fixed-height summaries are unchanged; the existing real patch test still
covers disclosure visibility and pin/focus handoff.

Fix 3's best-effort CSS height budget at 1440 is about 480 px, versus about
751 px before (the screenshot QA reported about 760 px). This assumes five
16 px lines for the primary reserve, four for the widened secondary captions
(five before), and three for the former nested Cash reserve. The new budget
is 46 px padding + 294 px primary/chart area + 10 px gap + 17 px divider/padding
+ 113 px secondary row. Actual font wrapping requires browser confirmation.
P3 checks the actual height is at most 590 px at 1440, the row spans both
columns and the chart ends with the primary area; its state/theme checks still
require exactly 0 px shift. The card-header sweep requires one check-in line,
an intact status title, no overlaps and a stable height. Check counts stay fixed.
Chart tips retain the opaque theme surface. P3 scrolls the SVG into view before
dispatching a real mouse hover and requires a visible, fully opaque tip with
nonempty text. Browser execution and the cross-family gate remain with the
coordinator; the local fix uses only syntax, focused unit and release checks.
Term underlines stay faint, dotted, 1 px thick and 3 px
below the text, including on hover, focus and while their explanation is open.
An unpinned term tip passes clicks through to other controls while its visible
box remains part of the hover region. Crossing the trigger-to-tip gap allows
150 ms; entering another term switches immediately, and moving elsewhere or
pressing another control closes it. Tips leave the header Details control clear;
opening Details closes the tip. Switching terms clears the old ARIA description.
Escape leaves the explanation closed and keeps focus on its term. Explicitly
focusing that same term again reopens its explanation, as focusing another term
does; the browser emits no new focus event for an already-focused control.
When native focus scrolls an offscreen term into view, its explanation follows
the anchor through the first frame, including stationary-pointer boundary
events caused by that scroll. Subsequent scrolling still closes a moved tip.
The focused Node regression replays AC-39's hero click, Escape and desk focus
with the pointer left at the click point, including the initial focus scroll.

`node --test test/status-line.mjs` is the small local presentation suite, also
included in `npm run test:ui` on CI. P3 moves strip/age checks into Details,
checks all Details terms on native focus/hover in a focused page, verifies the
sentence is visible once, opens Details from each status control, and stresses
every status sentence in fixed boxes. Fixture health expectations include the
active KEEP policy and the browser's retained state clock on failed reads.
P5 keeps executor/ledger priority and neutral not-exact checks,
with complete status names/titles, token colours, crops and zero-movement
checks. P4 now exercises desk-card placement only after the check-ins become
stale. P6 checks Details from all four screens, red halt visibility without
interaction, one announcement per transition, silent ticks, and recovery.
Full and browser validation runs on agm2 CI; local work runs only syntax,
the small unit file, and `git diff --check`.

Expired browser sign-in freezes the board at its last successful render. The
banner says **Signed out — data as of HH:MM:SS (Vienna), not updating — reload to
sign in**, using the last rendered data document’s timestamp, and offers Reload.
A visible **Last known — signed out** label describes the main region through
`aria-describedby`. Each price/value section and every section header, including
collapsed Positions and Kept holdings, says **Stale · not updating**. The
calendar month total is marked and muted too. Values are muted and the board
is desaturated. Freshness dots/halos disappear,
animation classes are removed, and no clocks, ages or countdowns advance.
Figures, comparisons, diagnostic text and draft form values stay intact.
If Results has no accepted record at expiry, its empty-state sentence instead
explains **Results are unavailable: sign-in expired — reload.** once, as the
board freezes. Dashes remain dashes; an existing Results record and its sentence
are retained exactly.

The **Stale · not updating** label takes a line of its own (JOED-206). It is a
`::before` of each frozen section and header; where that element is a grid, a
plain block label was one more cell: Results' tiles and calendar days moved one
place on, each week's total stood beside the next week, the Results hero lost
its two columns, and a phone desk row lost its Since figure. The label now
spans the row of any grid. A phone section header keeps it in the title's
column, beside the chevron. A phone desk row leaves it to its card, at the
row's inset. A Settings section head, a flex row of an icon and its words,
gives it the line above both; as a third item it wrapped to two or three lines
beside the icon. The signed-out browser gate counts a label only where it is
drawn and measures the layouts: a label as wide as its grid or Settings head,
and both figures of a phone desk row side by side inside the row.

The entire board is `inert`, with the banner outside it. Expiry closes native
modals, chart inspectors and popovers so Reload remains reachable. Pending
chart touch/long-press timers, animation frames, tip dismissals and version-copy
feedback are cancelled. Late clipboard results cannot create fallback UI.
Capture guards also reject synthetic board input, including hover, focus,
keyboard, wheel and Safari gestures. System appearance changes defer repainting
until a fresh page load. Address changes keep their URL, which the fresh
page reads after reload.

The shared page/worker transport recognizes SSO 302/303 redirects, opaque and
401/403, and successful HTML instead of JSON. Followed cross-origin responses
are discarded without supplying authentication evidence.
Auth responses are rejected before store acceptance. Fleet submission uses this
same boundary and freezes before any submission-error rendering; account-start
writes stay guarded. Writes in flight at expiry are abandoned for the UI;
late replies cannot replace the frozen baseline or show a success/error message.
Board-settings reads across expiry are ignored, including valid responses.

Signed-out never ends in place. Every feed response arriving after expiry,
including an all-200 refresh, is ignored for display and recovery. Only a fresh
page load can become live: the banner's Reload control calls `location.reload()`,
or one auth probe may request the same reload. While signed out, the probe reads
only protected `/joe/state.json` through the normal JSON transport and its
validator, first after 30 seconds, then after 60 seconds and at most every 120
seconds on failure. Only a same-origin 2xx with a valid endpoint body triggers
`location.reload()`. Auth failures, redirects to sign-in, HTML sign-in pages,
5xx, 404, network failures and invalid bodies keep the old document frozen.
Ordinary feed and account-history polling pauses at expiry; only the probe
continues automatically. The probe never accepts data into any feed or changes
a frozen mark.

A document entering the browser's back/forward cache pauses its probe timer.
Restoring it re-arms a signed-out probe at its retained backoff, keeping the
frozen board and reload guard intact. Leaving without caching permanently stops
the probe; a late response while paused or stopped cannot trigger a reload.

The probe records reload timestamps in `sessionStorage` under
`joe-auth-probe-reloads-v1`: at most three automatic reloads per rolling ten
minutes. The key is host/tab scoped, holds only timestamps, and is necessary to
prevent an authentication reload loop; entries outside ten minutes are dropped
on the next probe check. No identifier or analytics is stored or sent. All
storage access is guarded. If storage access fails, at most one automatic reload
is allowed in that page lifetime. At the limit the probe stops for that document;
manual Reload always remains available. A reload that finds expired authentication
creates a new frozen page rather than reviving the prior display.

`test/signed-out-pages.mjs` uses the actual page renderers and `index.html` at
390 and 1440 px, with populated account history, dirty Settings, Results and
History events. Its oracle serializes the entire retained body, including hidden
markup, all attributes, titles, accessible names and live form properties. Only
the explicit board/section freeze attributes and saved animation-class marking
normalize. Transient controls are audited separately; retained data equality is exact;
there is no phrase denylist or selected-value allowlist. The matrix covers all
37 reasons, eight native auth shapes plus followed cross-origin responses,
four pages, 401→503 retention, elapsed time and successful-feed freeze retention.
Named tests retain the earlier review reproducers, including session
bars, position counts, the account’s 1M change and Since start comparison,
phone learning and aggregate kept worth. Oracle mutation tests reject arbitrary
new wording, changed inputs and vanished values. The historical non-auth page
hashes from `a941776` and builder hashes from `fa6db1d` remain unchanged.
The Node fixture yields an event-loop turn between page cases (JOED-181).
Without that turn, its in-memory reads chain microtasks across thousands of
cases and delay test-runner progress output, making the combined UI run appear
stuck after the cold account-expiry test. This starvation shows on macOS because
stdout pipes are written asynchronously there, so flushing needs an event-loop
turn; Linux writes stdout pipes synchronously. A regression counts progress
callbacks across a small slice of the real matrix loop; the exhaustive matrix
and its exact oracles stay intact.
`test/signed-out-fix5.mjs` and `test/signed-out-fix6.mjs` retain inert/modal,
hover/focus/key, pre-expiry timer, version clipboard, collapsed-section,
abandoned-write, board-settings GET and frozen account-history regressions.
`test/signed-out-fix7.mjs` keeps normal worker/fallback regression rejection,
cold validated last-good bodies and reasons, equal-document re-serves, and
the page's ordering floor after worker failure. While signed out every response
preserves the prior selection, store and anchored time. The per-endpoint recovery
evidence map, coordinated refresh, `acceptRecovery`, and in-place unmark paths
have been removed from the transport, feed, worker and shell.

`test/signed-out-fix14.mjs` now runs one real-worker/fallback parity table of the
earlier review sequences (including both response orders, History beside
Continuity auth/errors, all-503 and all-200). Every step remains frozen.
`test/signed-out-fix15.mjs` tests the probe with real transport responses,
its validator and origin boundary, 30/60/120-second backoff, a single pending
attempt, lifecycle disposal, rolling reload guard, storage denial and manual
Reload despite an exhausted automatic guard. No feed body proves in-place recovery.
`test/signed-out-fix16.mjs` executes the app's probe lifecycle wiring for cached
restores before and after expiry, repeated restores, late reads, permanent
disposal, retained backoff and both reload-guard storage paths (JOED-175).
Account history still validates through its own typed account validator, in its
reader rather than in the probe classifier.

The fix 12 regression checks normal identical Results polling in the actual
worker and main-thread fallback: receipt age reaches five minutes, a failed
refresh retains that age and its existing wording, and neither sequence nor
receipt may go backwards. The P4 stale fixture advances server time while
re-serving one fixed record and refreshing its independent money input; it
does not manufacture an older receipt on the second read. P3's signed-out fixture
now checks that successful feed responses leave the old page frozen and a fresh
page load resumes rendering. CI runs `scripts/browser/signed-out-pages.mjs --subset`
on PRs (680 cases, including cross-shape DOM invariants) and `--full --parallel 4` on main pushes
and workflow dispatches (all 3,120 cases, JOED-190). The parallel runner starts four
`--full --shard K/4` processes, each with its own fixture server and headless browser
and one contiguous quarter of the (width, auth shape) blocks; every shard repeats its
width's preamble regressions. Each shard checks that it ran exactly its planned case
tags in order and writes a value-free report; the runner then requires every case of
the full plan exactly once across shards and every native auth shape on every
transport, and prints each shard's minutes, the wall time and the peak load1. The
subset stays in one process because its invariant compares captures across shapes.
Every capture still serializes the whole retained body. Chrome sends the body
on the first capture of each document and whenever the string changes. On an
exact match Node reuses the previous string and receives fresh freeze metadata.
A single unsharded `--full` run remains available locally. Each resume assertion observes a probe-triggered
page reload and a live new document, including the Results-503 case with its cold
unavailable state. It also exercises the real manual Reload control. All
seven CI browser phases run in the same locked shell; signed-out checks retain
failure while Results and Settings still run, and preview phases stay gated.

The complete non-auth page snapshot fixes the footer's release coordinate to
`261030154842.0.0`, the value rendered by `a941776`, as a harness input.
Its hashes remain unchanged; the version element and surrounding text, labels
and titles are still compared. The fix 11 regression renders a later release
coordinate and verifies that changing a footer label still changes the oracle.
The reported New York failure came from the integration shell's newer release
coordinate, rather than a machine-zone-dependent date or time.

The historical fixture also fixes its Mac platform input: its chart hint says
`⌘-scroll`, while a real Linux reader gets `Ctrl-scroll`. The fix 12 regression
runs that fixture from both host platforms and verifies that changing the
modifier's rendered text still fails the exact comparison. Product platform
detection and the stored hashes stay unchanged.

`TZ=UTC node scripts/browser/signed-out-pages.mjs` runs the same whole-document
oracle on the actual app in one headless browser, using synthetic loopback reads.
It exercises every native auth response shape on every protected transport,
including workers, plus opaque redirects independently on each endpoint. The
PR subset sweeps every reason and screen through a redirect at 390px and a
401 status at 1440px, selected by response path. The other shapes retain warm
values and one sampled reason on every screen: `refresh_failed` at 390px and
`feed_not_received` at 1440px, with distinct health wording.
`test/signed-out-plan.mjs` enforces identical classification through the actual
page transport, feed reads and history/account worker hand-offs for the complete
native shape list; only transport status and redirect metadata vary by shape.
Its execution test rejects a missing shape/endpoint visit, while `test/workflows.mjs`
executes the CI shell to verify event-specific mode arguments. Subset browser
runs require identical captured signed-out DOM across all shapes for one sampled
reason per width and screen, starting from fresh documents with identical inputs.
A controlled monotonic clock invokes the actual registered page timer callbacks
125 seconds later to cross minute boundaries without suspending worker event
loops. The browser audit also exercises chart hover/focus/keys/wheel, an open
native modal, Reload reachability, per-section stale marks and muted values,
removed animation classes, queued routes and refresh-before-unmark ordering. Followed cross-origin redirects, which native
`redirect: manual` prevents, are covered at the shared transport boundary in
unit tests. CI runs this under its existing browser lock; `finally` closes the
owned browser and fixture server. P3’s `signed-out` group also checks the full
retained document, a real Reload and recovery at its standard widths/themes:
`JOED_P3_ONLY=signed-out node scripts/browser-p3.mjs`.

The following paragraph records the earlier header presentation and its
historical evidence; JOED-70 supersedes its header wording and layout.

Capture failure and a degraded executor without a reason leave the header’s
board-data tone and label unchanged; the board does not infer capture failure.
The `ledger_size_limit` reason is red regardless of executor status: the header
uses the existing “Needs fix” label, with “trade record is full — new orders
refused” in its title and accessible name. Desk’s problem sentence is “Trade
record is full: new orders refused (ledger 9,0 MB of 8,0 MB).” The emergency stop
keeps precedence, including an executor/broker disagreement halt.

Optional `safety.executor.ledgerBytes` (integer ≥ 0) and `ledgerCapBytes`
(integer ≥ 1) belong to paper executor 8470. A cap requires a byte count;
over-cap reports remain valid. Settings scales decimal MB/GB/TB by 1,000
(1 MB = 1,000,000 bytes), using one decimal with a comma and integer half-even
rounding. Rounding to 1000,0 promotes to the next unit: 999,950,000 bytes reads
1,0 GB. The reserve uses 999,9 TB per value and the longest flag tail; larger
values remain correct in TB and may wrap. A count
without a cap shows only its size; neither field means no ledger text. The title
and accessible name retain exact byte counts. Settings health text reserves its
space so state changes do not move later sections within that reserve. The header
keeps its 16 px phone inset and existing heights. The icon and status share one
line at every supported width; the longest status reserves its width (JOED-57).
The brand's wordmark occupies the only shrinking flex slot, down to its 24 px
icon. A `ResizeObserver` compares the word's natural rendered width with that
slot and hides the whole word if it cannot fit. If the icon-only row still
overflows, measured geometry selects tighter gaps and navigation/status
padding. Neither decision estimates font metrics or uses a wordmark breakpoint;
the PAPER pill, theme target, outer inset and header heights retain their sizes.
Desktop reserves include the sweep's longest stale label and broker suffix;
the phone reserve keeps “Broker unsure”. Hidden grid sizers and inline size
containment keep both status columns fixed across label and broker changes.
Loading alone hides its decorative icon at widths up to 700 px while retaining
the icon's space; its accessible name stays unchanged.
It introduces no new header labels. PR CI's P5
`executor` checks cover all three degraded wire combinations, recovery and ledger
rounding at 1440/1024/390/360 in both themes, with Settings executor-row, header
and Desk explanation crops and no-overflow/no-clipping checks. It records
Chrome’s actual rendered font and checks every existing label plus “Check” fits
on one line at all four widths, including “Stale 2 min” and “Loading”. P3 reuses
P5's header-layout measurement at all 109 widths from 360 to 1440 in 10 px
steps, on every screen, in both themes and the normal and wide fonts. It checks
one-line status height, row containment, overlap and complete wordmarks, then
crosses eight labels with four broker words on Desk and requires zero movement
of the header components, status button, label, word and main content. The old
synthetic 23 h 59 min phone-label overflow exception remains; the live stale
label (“Stale 2 min”) has no exception. History's legend entries allow the
estimate note to wrap inside the chart card at 360 px; entries keep their
single line when space permits. Browser execution belongs to CI. Label
evidence includes line and glyph boxes, intact words, icon containment and no
icon overlap, with an explicit
check that only phone Loading hides its icon. At 360/390 in both themes it
emits `header-{board-ok,needs-fix,data-delayed,broker-unsure,stale}` crops. It
captures a static production-header clone outside the live header, with scripts
running throughout; disabling scripts can consume a pending animation callback
and strand the board's pending-frame flag (JOED-47). After the header loop at
every width/theme, a refresh must increase the board's render count within 5 s.
The large-TB check still requires its exact byte title and accessible name,
formatted text and containment, and logs each failing condition. It
measures exact 0 px movement including the reserved status within the
same page and broker state, and compares every board-health sentence to its
reserve. Node tests compare the six existing header labels (including Loading)
and every broker word against a frozen c1c71a1 renderer fixture, including the
full-ledger “Needs fix” markup and its additional title; tests need no Git history.
The Desk executor sentence, including ledger arithmetic, is computed once per
snapshot and reused on live ticks. Settings formatting and its hidden sizers run
only while Settings renders (the executor sizer is prepared once at module load).
The header’s ledger-priority check remains a constant-time reason comparison;
the performance budgets are unchanged. Browser verification and the coordinator’s
gate remain required.

Re-send at least every 30 s with a strictly higher `seq` and non-regressing
`generatedAt`. Generation may be at most 5 s ahead of the server clock; server
receipt time may not regress. Only accepted pushes advance the receipt. The
shared selector marks Results stale at 60 s without a new acceptance; repeated
generation also becomes `producer_frozen` at 60 s. Exact retries return 422
without changing stores, freshness or an existing rejection. Other rejections,
except the midnight-straddle case below,
persist their closed reason and keep the last good record and its original age.
Stale Results stays visible, labelled **Stale** with its last-good age.

Once until the next accepted Results push, a midnight-straddle 422 leaves the
feed reason and rejection file unchanged: every validation error must be
`partialReasonsRequired` for the generated Vienna day, receipt must be on the
next Vienna calendar day, and the positive generation-to-receipt interval must
be at most five minutes. The response stays unchanged and the server logs the
non-fault event `rollover_resend_pending` with the instants and failing dates.
A second qualifying rejection is stored normally. The flag is in memory and
restart re-arms it; a missing resend surfaces through normal staleness at 60 s.

| Response | Meaning |
| --- | --- |
| 200 | `{ok:true,status:200,reason:null,receivedAt}` — accepted and persisted. |
| 422 | Rejected snapshot; closed `reason` and at most 20 `errors` containing only `{path,rule}`. |
| 401 | `auth_required` — missing/incorrect Bearer token. |
| 413 | `contract_invalid` — body exceeds the request limit. |
| 400 | `contract_invalid` — malformed JSON/body. |
| 405 | Method not allowed — this ingress accepts POST only. |
| 503 | `auth_required` if the shared token is unavailable; `contract_invalid` for unreadable/corrupt Results storage; `refresh_failed` if snapshot/rejection persistence fails. |

Persistence failures return 503 `refresh_failed` here; the existing data inbox
still returns 500 for its snapshot save failure.

`GET /joe/results.json` returns the last accepted snapshot (200), including
`receivedAt` and any applicable same-schema daily-close projection, with
`X-Joe-Received-At`, `X-Joe-Server-Now`,
`X-Joe-Generated-Advanced-At` and, when present, `X-Joe-Feed-Reason`. No snapshot
means 503 with the closed reason (`feed_not_received` before any push). Reads
and rejected pushes never refresh receipts. `/joe/state.json` carries Results
metadata only; the full record stays on its worker read path.

### Fleet Config propagation

Account start is a separate board display setting (JOED-155), saved in
`/var/lib/joe-board/board-settings.json` as
`{ "accountStart": { "amountEur": <positive EUR number>, "date": "YYYY-MM-DD" } }`
or `{ "accountStart": null }`. It never changes `fleet-config.json`, executor
policy, contracts, or broker data. Amounts have at most two decimal places and
must retain safe integer cents; dates must be real calendar dates in years
0001–9999. No amount or date is supplied by default.

`GET /joe/board-settings.json` uses the existing authenticated read path and
returns `{accountStart, reason}` with no-store and the common CSP/frame headers.
The reason is `null` when set, `unset` when deliberately cleared, `missing`
before any save, `invalid` for corrupt/invalid/oversize storage, or `unreadable`
for other read failures. Failures return a null account start without crashing.
`POST` on the same route accepts only `{accountStart}` and mirrors Fleet Config's
trusted proxy identity, same-origin checks, JSON content-type check and 262144-byte
request limit. Validation failures return 422 with a plain error; auth/origin
failures return 403, wrong content type 415, malformed JSON 400, oversize bodies
413 and store failures 500. Successful responses include `{ok:true,accountStart,reason}`.
The bounded 4096-byte file uses `server/storage.mjs` atomic replacement, fsync
and mode 0600. Log lines record actor, time, changed key and pending/success/failure,
never the amount or date. Concurrent saves use the last completed replacement.

Settings → **Account start** works on desktop and phone: Edit, enter amount and
date, Review changes, tick the review box, then Save account start. Point and
comma decimal input are accepted without grouping. Clearing also requires review,
including replacing missing, invalid or unreadable storage with explicit null; the
review explains which saved state is being replaced. Invalid amount/date fields
show their own described errors, and focus moves to the first invalid input.
An unset value reads “Not set: the whole account's 'Since start' stays hidden
until you set it.” Missing/corrupt/unreadable storage has an additional explanation.
The form preserves a failed save's draft and asks for a refresh before retrying.
Fleet policy keeps its existing separate review and propagation flow.

Desk's whole-account block (JOED-156) imports `accountStart()` from
`public/joe/board-settings.js` to get a defensive `{amountEur,date}` copy or null.
`onBoardSettingsChange(callback)` adds an independent listener and returns its
unsubscribe function, so Settings and the hero can both subscribe. This page
facade exposes no save or writable factory. Only Settings imports the separate
`board-settings-write.js` capability; the UI source guard checks that boundary,
including aliases, namespaces, dynamic imports and re-exports.
Settings initialization loads it for every screen; visible pages refresh it every
30 seconds and on focus/visibility return. Failed reads hide the accessor's value
until a valid response recovers. A 15-second deadline bounds response headers
and body, including saves whose outcome must be checked by refreshing after a timeout.
A late GET never overwrites a newer save, and
editing or a changed server value invalidates the form's prior review. This
ticket adds no Desk UI. Focused tests are `test/board-settings.mjs`,
`test/board-settings-route.mjs`, `test/board-settings-guard.mjs` and `test/settings-model.mjs`.

Every app response sends `Content-Security-Policy: frame-ancestors 'none'`
and `X-Frame-Options: DENY` to prevent framing of the board and its settings
(JOED-141). Open the board directly; HostDash links to its protected address.
This framing-only CSP leaves script, style and worker loading unrestricted.

Reordering JSON object keys in the saved config preserves settings reads, the original receipt and matching-ETag 304 responses, including after restart (JOED-131). Actual value changes under the same revision still fail closed; arrays retain their ordering semantics.

`POST /joe/fleet-config/propagate` accepts the flip plane's JSON `{baseRev, config}` envelope. It requires same-origin browser headers plus the proxy-supplied `X-Auth-Request-User` identity and **must remain behind the same trusted Zitadel SSO reverse proxy as `/joe/`**. The proxy must strip any client-supplied copy of that header before oauth2-proxy supplies the authenticated Zitadel identity; never expose this route directly. The server validates the strict paper-only v1 schema, rejects stale revisions, assigns the next `fc-NNNNNN` revision, and atomically renames it into `/var/lib/joe-board/fleet-config.json` with mode `0644`.

Amy and desk processes consume that JSON file directly and reload only when its top-level `rev` changes; they never scrape JoeDesk HTML. `GET /joe/fleet-config.json` exposes the same current document to the authenticated board. The checked-in `public/joe/fleet-config.example.json` is revision `fc-000000` until the first write. Secret slots contain agenix/Janus reference names only.

In the flip plane, start at **Limits** near the top: its quota, desk, and cadence cards jump to the matching editor. Edit the plainly labeled fields, open **Diff**, review the named before/after values with their units, tick the review box, then **Confirm changes** and **Propagate**. Quota reserves and amber behavior, desk limits and KEEP symbols, routine names and desk wake windows are form controls. Green and red behavior stay fixed by the v1 schema. The result remains in the edit strip after the toast closes. Propagate changes paper policy data; external schedulers must separately adopt revision polling before these settings affect their routines.

For a paper smoke edit through the trusted SSO proxy, use an existing authenticated cookie jar. Set `FLEET_URL` to the JoeDesk origin and `FLEET_COOKIE_JAR` to that jar; do not add an identity header yourself. This changes the current `maxBusyDesks` value by one, writes a new revision, then checks that GET returns that revision and value:

```sh
before=$(curl -fsS --cookie "$FLEET_COOKIE_JAR" "$FLEET_URL/joe/fleet-config.json")
base_rev=$(jq -r '.rev' <<<"$before")
old_limit=$(jq -r '.desks.maxBusyDesks' <<<"$before")
new_limit=$((old_limit == 32 ? 31 : old_limit + 1))
envelope=$(jq -n --arg rev "$base_rev" --argjson config "$(jq --argjson limit "$new_limit" '.desks.maxBusyDesks = $limit' <<<"$before")" '{baseRev: $rev, config: $config}')
written=$(curl -fsS --cookie "$FLEET_COOKIE_JAR" -H 'content-type: application/json' -H "Origin: $FLEET_URL" -H 'Sec-Fetch-Site: same-origin' --data "$envelope" "$FLEET_URL/joe/fleet-config/propagate")
new_rev=$(jq -r '.rev' <<<"$written")
curl -fsS --cookie "$FLEET_COOKIE_JAR" "$FLEET_URL/joe/fleet-config.json" | jq -e --arg rev "$new_rev" --argjson limit "$new_limit" '{rev, maxBusyDesks: .desks.maxBusyDesks} | select(.rev == $rev and .maxBusyDesks == $limit)'
```

Every authenticated propagation outcome is stored in `/var/lib/joe-board/fleet-config-actions.json` with mode `0600` and exposed to the authenticated plane at `GET /joe/fleet-config/actions.json`. Entries contain the timestamp, SSO identity, before/after revisions, approved changed-key names, outcome and a fixed reason code. They never contain before/after values; any attempted secret-slot change is recorded only as `secretSlots.[redacted]`. The server validates the complete bounded log before serving or appending it; an invalid stored log returns 503 and blocks propagation without truncating or replacing its evidence.

### Outside this app

- Deployment secrets (push token file, TLS certs)
- The pusher / producer that maps `book.json` → household snapshot
- Broker, gateway, and HALT machinery

For a reported paper Gateway outage or stopped board updates, use the
[Gateway flap recovery checklist](docs/gateway-flap-recovery.md). JoeDesk shows
the health signal and next action but does not restart the Gateway or pusher.

### Preserved contracts

- Storage: `/var/lib/joe-board/data.json`, `history.json`, `fleet-config.json`, `fleet-config-actions.json`
- Browser `localStorage` keys: `joe-board-theme-v1` (light, dark or system), `joe-board-observed-events-v1` (desk changes this browser saw), `joe-board-chart-axes-v1` (each chart's vertical axis when not Auto) and `joe-board-chart-hint-v1` (the charts' first-visit hint was seen). The GridStack layout keys of the old board are left untouched and unread; the rebuilt board has no layout manager or layout storage.
- Fleet Config requires Diff → Confirm before Propagate. Save Preview remains browser-local; Propagate writes only a paper-mode config revision and its durable action record. Secret slots list agenix/Janus capability and path refs only and always show REDACTED; they never display plaintext credentials. HOSTD-52 rotation remains a response hook. See `docs/joe-fleet-config-secrets.md`.
- Gateway light: yellow means the paper connection is unstable or its check-in is late; red means the Gateway reports down. These are health readings, not settings that Fleet Config can fix.
- API paths: `/healthz`, `/readyz`, `/joe/*`, `/joe/fleet-config.json`, `/joe/fleet-config/actions.json`, `/joe/fleet-config/propagate`
- Schemas: `inspr.joe.household.v1`, `inspr.joe.household.history.v1`, `inspr.joe.fleet-config.v1`, `inspr.joe.fleet-config.actions.v1`
- The board is plain ES modules under `public/joe/` plus the pinned shared version bundle; `index.html` pins every module to the release version through an import map, and nothing installs a service worker.

See `docs/joe-data-contract.md` and `docs/joe-history-contract.md`.

### Fleet settings: human path and schema inventory (HOSTD-48)

The rebuilt board (JOED-19) moves this editor into **Settings**, implemented in P5. The propagate API, schema and audit log below are unchanged.

Open **Settings · Fleet Config** on the board, or **Limits, quota & wake times** in the board-settings menu. Desk limits opens first, with risk cap, busy-desk maximum and KEEP ready to edit. Quota behavior, wake times and the Limits home overview are in the same navigation. Each input explains what it changes and where it applies. **Technical · exact keys & saved values** is collapsed until requested; it shows the saved document, while inputs and navigation values show the current preview. Board layout and theme remain browser-local.

| Find it under | Stored v1 definition | Meaning and current boundary |
| --- | --- | --- |
| Desk limits | `desks.maxBusyDesks`, `desks.stage0.capEur`, `desks.keep` | Maximum simultaneous learning desks, Stage-0 paper capital ceiling (not a daily-loss limit), protected symbols. |
| Quota & low-capacity behavior | `quota.grok.reservePct`, `quota.codex.reservePct`, `quota.behavior.{green,amber,red}` | Reserve capacity plus policy for each color. GREEN and RED are schema constants; AMBER may slow or park nonessential work. These are policies, not live quota measurements. |
| Wake times & cadence | `cadence.timeZone`, `usOpenArm`, `deskWatch`, `darwin`, `quotaGovernor`, `wakeWindows` | Vienna-time arming and day/time/desk windows. Routine names are identifiers, not polling intervals. An empty window list does not prove a consumer is asleep. |
| Amy’s check-ins | `amy.routines.{morning,review,close}` | Labels only; v1 has no Amy run-time schedule or last-run evidence. |
| Legacy Mac locations | `mac.shared.{configPath,docsPath}`, `mac.knobs.syncMode` | Historical mirror/docs paths, read-only in this UI; sync mode is fixed to `read_on_revision`. The definition strip reports the actual board source. |
| Tools | `tools.statusSource`, `tools.entries` | Declared tool IDs/labels. Actual board health comes from `/joe/data.json`; a declared tool is not a health check. |
| Secret slots | `secretSlots.{agenix,janus}` | Read-only reference names; secret material stays in the host secret workflow. |

The original flip exposed 20 fields, omitted editable AMBER and wake windows, displayed fixed example prose, and separated explanations from a bottom edit strip. This IA moves the editor next to its explanation, reads summaries from the configuration, and exposes every saved section key in Technical. AMBER and wake-window controls share that human path. Sources is collapsed below the editor and maps each knob to the file actually read, including the starter example. Reserve percentages also have a plain-number example that follows the draft value.

**Where is this defined?** remains above the section navigation and shows the schema ID, saved revision, actual file used by the board, and latest propagation attempt/outcome. `GET /joe/fleet-config.json` reports `X-Joe-Fleet-Source-Path` and `X-Joe-Fleet-Source-Kind` (`example` or `stored`) from the successful file read, including on 304 responses. Thus the untouched starter example is distinguishable from `/var/lib/joe-board/fleet-config.json`. Missing provenance or failed reads are shown as unknown/unavailable, never inferred from the declared Mac path. The action log supplies propagation evidence; `updatedAt` is not treated as a successful propagation. Writing the shared file does not confirm that Amy, Mac or desk consumers reloaded it.

A failed settings refresh keeps the last-good values and local draft visible, with review and send disabled until a validated read recovers. Send outcomes remain first in the edit bar alongside the last-good note. Confirming an open review during an outage shows a retry toast. When Review changes refuses a value, every invalid setting says why under its own control and the edit bar names the next one to fix; the messages stay until the value is valid or the draft is discarded. When another save replaces the version a draft was made on, the edit bar names the newer version and turns Send off; Review changes then compares only the reader's own changes with it and marks a setting both changed. While changes wait for review the edit bar says whether the draft is saved in this browser, which holds only when a reload would bring back exactly those changes; with changes neither saved nor sent, the browser asks before the page is reloaded or closed. Save draft stores those marks with the draft, and a stored draft whose changes are not all saved already is restored on another version the same way. Drafts stored by release 56 or earlier do not record the values they were made on: opening Settings while that version is still the saved one restores the draft and stores it again complete. On any other version such a draft cannot be moved: if every value in it is saved already, the page removes it; otherwise it stays in the browser, and the edit bar says it is not shown, beside a send's outcome too, until Discard removes it or Save draft replaces it. Discard takes changes on the page first. A section link, in Settings or from another screen, scrolls to its section and moves focus to the section's heading, so the next Tab goes on from there. Saved-value captions reserve the full control width and one non-wrapping line for both “Saved” and “Last good”; long text ellipsises with its complete title and accessible description. A matching conditional 304 clears an existing read failure without changing the original receipt or redrawing an already healthy feed. Proxies must preserve the server's `ETag` on 304 responses: a missing or mismatched tag fails closed as `refresh_failed`, retaining last-good settings and blocking review/send until a validated response recovers.

### Release 34 preparation (JOED-97)

JOED-97 reserves `261026232616.0.0` once at `2026-10-26T23:26:16Z`, stable sequence 34,
for follow-up review fixes (JOED-93: JOED-98, JOED-94 and JOED-95).
The prior release is sequence 33, deployed on csb0 at `2026-10-26T20:06:06Z`.
The runtime closure is resealed for this candidate. The revision-10 contract set,
shared presentation pin, legacy anchor and historical artifacts remain unchanged.
Publication, deployment, browser validation and cross-family approval remain coordinator work.

Fix 4 keeps the detail money in fixed 26 px flex lines and sizes its type from
each column and the complete formatted amount, with room for the arrow and
trailing glyph spacing. At 390 px the detail's equal columns are 102 px wide;
the full-size anonymous flex text could exceed that width. The collapsed
summary's separate 96 px Today track does not determine these columns.
Upgrade-write failure diagnostics include the filesystem error code (or
`unknown`), without logging the error message, path or stored values.

### Release 35 preparation (JOED-99)

Reserve `261027124551.0.0` at `2026-10-27T12:45:51Z`, stable sequence 35, for JOED-96.
Sequence 34 is deployed from main `a3a3683d6bbb05818ae99291b96e983000fb9cd4`.
Keep revision-10 contracts, the shared presentation pin and historical artifacts.
The coordinator owns browser validation, review, publication and deployment.

### Release 36 preparation (JOED-106)

Reserve `261028081016.0.0` at `2026-10-28T08:10:16Z`, stable sequence 36, for JOED-103/104/105.
Sequence 35 is deployed from main `2d36c7b439c679fc37b05940890652aa9414e200`.
Keep revision-10 contracts, the shared presentation pin and historical artifacts.
The coordinator owns browser validation, review, publication and deployment.

JOED-103: board health and cell captions use `NOT_EXACT_REASONS` from
`board-state.js`. Deliberately withheld values show a neutral info icon and
“not exact yet”; Details includes “Desk values are not exact yet”. Missing
equity without a reason and real transport, feed or broker faults retain their
existing health rules. No shared contract or retention policy changes.

JOED-104: Today’s term explanation resolves New York midnight into Vienna
time each time its tip opens, using the explicit zones through `Intl`. Its
visible and accessible description share that text: normally 06:00, 05:00
during the autumn and spring offset gaps. The fixed term dictionary is unchanged
by rendering, and clock-change days use the offset at midnight itself.

JOED-105: refreshes update card values while deferring Since-start reordering
whenever keyboard focus or an open tip is inside the desk grid. Desktop terms,
phone rows and tips stay in place without a scroll jump; the next render after
focus and the tip leave applies the latest ranking. Browser checks cover focused
terms, a pinned tip with focus elsewhere, and collapsed phone rows.

### Release 37 preparation (JOED-122)

Reserve `261028202622.0.0` at `2026-10-28T20:26:22Z`, stable sequence 37, for the
JOED-108 sweep fixes (JOED-107 and JOED-114–121). Sequence 36
(`261028081016.0.0`) is deployed from main
`b186308269ab9c05247c6b0f0e4b35fac4bc0ce7`, live on csb0 since
`2026-10-28T20:23:05Z` (JOED-106). About orders 37, 36 through 26, then legacy.

The fixes preserve last-good observation ages across frozen re-sends and
restarts, warn in the header when a desk's own numbers are stale or frozen,
and describe not-exact values consistently. Settings show outages honestly,
retain drafts through recovery, show exact capital caps, and keep saved limits
if the settings file goes missing. History tooltips and keyboard inspection
improve, and focusing terms reopens their explanations. Results trade details
open for every accepted company name, and very small prices show instead of zero.
Reseal this candidate's runtime closure; keep revision-10 contracts, the shared
presentation pin, legacy anchor and historical artifacts unchanged.
The coordinator owns browser validation, review, publication and deployment.

### Release 38 preparation (JOED-143)

Reserve `261029075623.0.0` at `2026-10-29T07:56:23Z`, stable sequence 38, for the
sweeps 2 and 3 fixes (JOED-129–134, JOED-140–142). Sequence 37
(`261028202622.0.0`) is deployed from main
`aedc666492a6379bf946900ce8521d105a70ede5`, live on csb0 since
`2026-10-29T07:51:18Z` (JOED-122). About orders 38, 37 through 26, then legacy.

Saved KEEP changes take effect at once, including after save failures and on
retained data. Feeds recover from stalled downloads and use an accurate board
clock. Settings stay readable across saved-file key order changes; fields stay
visible, money and percentages stay exact, and help matches the board. Position
lists and Results accurately describe holdings. Release verification accepts CI
evidence only from GitHub itself. Results support keyboard and screen-reader
use, including at 320 px. Other sites cannot frame the board. Masked not-exact
values stay informational, and capture copy describes a halt honestly.

Reseal only this candidate's runtime closure. Keep revision-10 contracts, the
approved shared presentation pin, legacy anchor and historical artifacts
unchanged. Review, publication, deployment and live verification remain with
the coordinator; this reservation grants none of those approvals.

### Release 39 preparation (JOED-159)

Reserve `261029192345.0.0` at `2026-10-29T19:23:45Z`, stable sequence 39, for the
JOED-144 board redesign. Sequence 38 (`261029075623.0.0`) was published on main
`9ec65b46709201669d65fcc04f6a21b1bb567e31`; its release set was verified in run
`40846643125` (JOED-143), but it was never deployed. Reuse the historical
`superseded-before-deployment` disposition. Markus requested release 39 ASAP
on 2026-10-29 with no settling or waiting. Last deployed stays sequence 37
(`261028202622.0.0`), live since `2026-10-29T07:51:18Z` (JOED-122).
About orders 39, 38, 37 through 26, then legacy; release 38 keeps its own note.

- See the whole account’s value at the top, with a stock-app chart from 1D to All and an overview strip.
- Explore History in Change mode with a minimap, natural pan and zoom, and Auto, Max or Custom axes.
- Read dated Desk results with Last session, one market-day bar and labelled session bars for each desk.
- Explore redesigned Results by period, desk, calendar day and trade, with links back to the same view.
- Use the quieter header, the Settings gear and the phone bottom bar to move around the board.
- Get one honest reason for each missing number, with fewer repeated warnings and no empty chart box.
- Set the account’s starting amount and date in Settings to give Since start a known basis.
- Build account history from newly recorded values, with daily closes for longer chart ranges.

JOED-166 bounds the Results speed-up to Vienna dates in **1950–2199**.
IANA Europe/Vienna uses whole-hour CET/CEST offsets (UTC+1/+2) in that
window; the lower bound excludes LMT and wartime rules, and the upper bound
limits reliance on recurring future rules. Modern closes are indexed once
and transferred; quiet chart marks visit only dates that will be drawn.
JOED-168 corrects dates outside that window: exact Vienna offsets retain
historical seconds (including LMT), Gregorian year 0 stays year 0, and keys
use at least four year digits without truncating the year-10000 rollover.
Numeric calendar ordering is shared by indexing, lookups, period boundaries,
close carry and partial-day counts. Calendar arithmetic preserves years 0–99
and the BC day preceding year 0; historical chart conversion remains lazy.
The modern cache and chart conversion policy remain unchanged. No market
calendar or schema expansion is implied; year 10000 can arise only as a
derived Vienna date of a schema-valid UTC instant.
`test/results-model.mjs` pins the complete baseline module by SHA256 and
compares 2,000 seeded payloads per host timezone (seed `0x166f3003`) through
the actual read worker and main-thread fallback. Modern-only payloads retain
the frozen `4b913c7` reference; mixed/extreme payloads use an independent
explicit-era Gregorian reference with civil-day arithmetic and raw-record
scans. Named regressions cover both mixed-year ordering failures, year 0,
LMT midnight to the millisecond, DST and both modern-window edges.

The Results page uses the same canonical Vienna keys as the index, including
year 0, padded years before 1000 and the year-10000 rollover. Calendar and
period navigation, route application, YTD selection, day labels and partial
warnings use numeric/calendar helpers rather than string ordering or fixed
year positions. `test/results-page.mjs` exercises the actual page renderer
and controls; the original 11 regressions fail with `RESULTS_PAGE_PARENT=1` against
`d848cd0` loaded in memory, while modern markup stays byte-identical. These
tests are also included by `test/results-model.mjs`.
Clock labels parse hours and minutes independently of the wall-clock year's
width. Format and Day-view regressions cover closing instants in years 0000,
0999 and the Vienna year-10000 rollover; all three fail against `6d07151`.

Reseal the integrated runtime closure once. Contracts revision 10, contract set
`3a9e1ae4ff24e063c38d6b7f77844ec03e03c9602d84421393010efacf244350`, the approved
shared presentation pin and legacy anchor remain unchanged. This candidate
grants no publication or deployment approval; the coordinator owns the
cross-family gate, publication and live verification.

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
