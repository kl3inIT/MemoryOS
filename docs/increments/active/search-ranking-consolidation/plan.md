# Search ranking consolidation — plan

See the [design](design.md) and the [verification](verification.md). Issues #971, #972, #975; pull requests #969 (in first), #980, #981.

## Steps

- [x] Read #969, #980, #981, the #972 and #975 bot branches and the references they cite (Onyx `0794d920` read for this increment).
- [x] Branch on #969 (merged into this branch) and on #978 (the spec's Tuning values table, docs only).
- [x] Take the two `tools/rag-benchmark` changes of the bot branches: paired differences per stratum (#972, `27898f374`) and the unanswerable questions' breadth measures (#975, `2e5f24d62`).
- [x] Probe image on staging (never merged): `body` field, clause variants, floor and packed page-table layout chosen by environment.
- [ ] Phase 1 on staging: release; probe `p1` (rows as now) with each clause at the served floor; `main` again for drift.
- [ ] Phase 2 on staging: floors 0.55, 0.60, 0.70, 0.75 with the best clause; probe `p2` (packed rows) with `main` and the best clause; release restored and measured again; Deploy staging enabled.
- [ ] Ship the combination the numbers support; record the decision and the numbers in design, verification, the Search and Document specs (Tuning values) and the test matrices.

## Staging rules

Every staging step holds `flock /home/dat/.memoryos-bench.lock` (held by a `benchrank.hold` holder), runs with Deploy staging disabled, and ends with the release restored (`deployments/current.*`, unchanged) before the lock is released. Scripts: `/home/dat/.benchrank/{lib,phase1,phase2}.sh` on zm.
