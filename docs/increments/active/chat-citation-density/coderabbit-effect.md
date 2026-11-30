# CodeRabbit on PR #1010: effect on the committed rounds 1 and 2

CodeRabbit reviewed `fd19cdfc7` on 2026-11-30 (26 threads). The bugs it found that are real were fixed before any
round-3 model call (tests first, `a2f412ff1`; fixes in the next commit). This note says, for each real one, whether it
changes a committed round-1 or round-2 result. **None does.** Rounds 1 and 2 stay exactly as recorded; nothing in
`bench/` or `bench/round2/` was rewritten.

Checked with the fixed `citation_density` code against the committed files (`bench/answers.jsonl`, `grades.jsonl`,
`calls.jsonl`, `requests-*.json` and the same under `bench/round2/`):

| Finding | Real | Effect on rounds 1 and 2 |
| --- | --- | --- |
| `gateway.py:61` the key of one pair could go to the other pair's URL | yes (security) | none on results; no answer depends on which variables were set |
| `gateway.py:49` the cap is per process | yes | none: each round ran one process per ledger; round 1 holds 365 Opus calls (plus 2 refused Sonnet and 1 refused Luna attempts), round 2 holds 349, both under 400 |
| `run.py:90` a retry could start after another worker's rate limit | yes | none: no rate limit was met in either round (every committed answer row has status 200, and neither ledger holds an answer retry; round 2 has one grade retry; round 1's 12 extra grade calls are the ones its verification lists); round 1's refused attempts were the Sonnet and Luna trials before the run |
| `gateway.py:75` a body that is not a JSON object crashed the call | yes | none: every committed row has a parsed reply; no answer is `null` (round 1: 0 of 144, round 2: 0 of 192) |
| `run.py:32` a resume could reuse another model's or request's rows | yes | none: one model per round (every answer call in both ledgers is `claude-subscription/claude-opus-5-5`), and round 2's old requests rebuild byte-identical on the merged head (see [verification](verification.md#round-3-opus-2026-12-01)) |
| `run.py:75` the prompts could cover different cases and modes | yes | none: old and new requests hold the same (case, mode) keys in both rounds |
| `run.py:171` `again` kept the usage of its final call only | yes | known and recorded: both rounds report re-asked rows' tokens as the final inference only, apart from the other rows; no gate uses tokens |
| `run.py:172` a failed `again` lost the row's resume | yes | none: every re-asked row of round 2 ended with an answer |
| `run.py:175` `again` rewrote the file in place | yes | none: the files are complete (192 rows, one per key) |
| `grade.py:116` a malformed grade could pass as complete | yes | none: no committed grade repeats a mark or fact id, and every `stated`, `cited` and `wrong` is a boolean |
| `grade.py:143` a row whose grade failed was never graded again | yes | none: no committed grade is `null`; round 2's one incomplete pair was retried once and then graded again in one call, as its verification says |
| `grade.py:186` a partly graded batch lost its valid grades | yes | none on results (it could only cost calls) |
| `report.py:40` a grade was joined by key, not by the answer it graded | yes | none, though round 1 met the case: 10 empty answers were graded before `again` answered them; those grades were dropped by hand, as round 1's verification says ("Grades: 144 kept, plus 12 calls whose grade was not kept"), and every committed grade's `marks_found` matches its answer's marks in order |
| `report.py:194` "holds" with missing answers or grades | yes | none: every answer of both rounds has a grade, so no gate summed over a missing row |
| `marks.py:7` full-width digits counted as marks | yes | none: no committed answer has a mark in other digits than ASCII |
| `CitationBenchRequestsTest.java:64`, `:66`, `__main__.py:50` | yes | none: the request files of both rounds were written with the plain file names and are complete |
| `test_citation_density.py:108`, `:136`, `:204` | test gaps | none: they strengthen tests only |
