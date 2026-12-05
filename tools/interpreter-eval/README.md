# run_python evaluation

Measures what a change to the `run_python` guidance (`RUN_PYTHON_GUIDANCE` in
[`ChatPrompts.java`](../../memoryos-core/src/main/java/io/memoryos/chat/prompts/ChatPrompts.java)) or to the executor's
[`sitecustomize.py`](../../memoryos-interpreter/executor/sitecustomize.py) does to a real model's data analysis. Run it
when either changes, and when the executor's pandas, numpy or Python move.

Ten tasks, phrased as a Vietnamese user asks in Chat, each print one JSON answer that is scored against a reference
computed on the same packages: filling blanks in place, monthly, quarterly and hourly totals, a conditional update,
normalizing text columns, forward fill, the trapezoid rule, positional access and numpy scalars. They lean on what
changed under the model (pandas copy-on-write and frequency aliases, numpy 2 removals) and on `dayfirst=True` with ISO
dates, which caused every wrong answer in the first run.

Each arm is a git ref; its guidance and `sitecustomize.py` are read from the repository at that ref. For every task
and repeat the model writes one script, the script runs, and a failing run gets one fix attempt with its traceback, as
in Chat. Both arms run on the same packages: the executor's locked environment, or its image. An arm reads its
`sitecustomize.py` from `memoryos-interpreter/` (or `interpreter/` at a ref before MEM-271).

## Setup

```bash
uv sync --directory memoryos-interpreter/executor --frozen --no-dev   # the executor's exact packages, for references and --sandbox local
cp tools/interpreter-eval/.env.example tools/interpreter-eval/.env   # fill it; never commit values
```

The model is any OpenAI-compatible chat endpoint, by default the Hypomnema gateway's `/v1` named by
`INTERPRETER_EVAL_BASE_URL`, with its key in `INTERPRETER_EVAL_API_KEY`. The default model,
`codex-subscription/gpt-6-luna` (`INTERPRETER_EVAL_MODEL`), takes only its default temperature, so none is sent, and
replies are not streamed. The recorded results below reached the same model as `cx/gpt-6-luna` through 9Router.

## Run

From `tools/interpreter-eval`, with the variables of `.env` exported:

```bash
# Recommended: model-written code runs in the executor image, with no network.
../../memoryos-interpreter/executor/.venv/bin/python -m interpreter_eval \
  --baseline origin/main --candidate WORKTREE --sandbox docker \
  --image ghcr.io/kl3init/memoryos-interpreter-executor:<tag>

# Without Docker: the executor's virtual environment, in a temporary directory, with no credentials in its
# environment. The code still runs on this machine.
../../memoryos-interpreter/executor/.venv/bin/python -m interpreter_eval --baseline origin/main --candidate WORKTREE --sandbox local
```

On Windows the Python is `..\..\memoryos-interpreter\executor\.venv\Scripts\python.exe`. `--repeats` (default 5),
`--workers` (default 6) and `--task` (repeatable) narrow a run; `--out` names the results file. The summary prints a
table of correct first runs / correct after one fix per task and arm, and the count of answers that were wrong without
an error. Compare runs only under the same model: a different model moves the scores more than most prompt changes.

A trial checks the endpoint and model before a run. It runs one arm, at most two tasks and one repeat, by calling
the same `runner.trial` a run calls: one script call per task, plus one fix call when the script fails. Calls go out
one at a time with no retry, and the first failed call, a 403 or 429 included, ends the trial. It prints the calls
made and each task's outcome, and writes no results file:

```bash
../../memoryos-interpreter/executor/.venv/bin/python -m interpreter_eval.trial --arm WORKTREE \
  --task monthly --task hourly --sandbox local
```

## Tests

```bash
python -m unittest discover -s tools/interpreter-eval/tests -t tools/interpreter-eval
```

They cover scoring, reading the arms and the trial's stop at the first failed call, and need only the standard
library. CI runs them in the `infrastructure` job.

## Results

| Date | Baseline → candidate | Model | Correct after one fix | Wrong with no error |
| --- | --- | --- | --- | --- |
| 2026-10-03 | main → [#500](https://github.com/kl3inIT/MemoryOS/pull/500) (Python 3.14, pandas 3, numpy 2.5, guards) | `cx/gpt-6-luna` | 35/50 → 50/50 | 15 → 0 |
| 2026-10-18 | interpreter on main → sandbox on [#751](https://github.com/kl3inIT/MemoryOS/pull/751) (MEM-271: computer image, `attachments/`, files that stay) | `cx/gpt-6-luna` | 48/50 → 49/50 (first run 35 → 38) | 2 → 0 |
