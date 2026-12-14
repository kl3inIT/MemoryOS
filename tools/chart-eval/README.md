# Chart reading evaluation

Step 1 of [#1055](https://github.com/kl3inIT/MemoryOS/issues/1055): measure small vision models on cropped charts from
public reports, with one fixed prompt, and change nothing in production. Nothing here ships; scoring is done by hand
against `truth` in [`manifest.json`](manifest.json).

`manifest.json` lists 9 crops (source URL, sha256, page, box, ground truth), including the two Tasco (HUT) 2025 charts
that `useChartRecognition` got wrong on 2026-09-24. PDFs and crops are never committed: the harness downloads each PDF,
checks its sha256, renders the page and crops the box.

## Run

```bash
export OPENAI_BASE_URL=...   # an OpenAI-compatible /v1 that accepts images
export OPENAI_API_KEY=...    # never printed or written
cd tools/chart-eval
uv run python -m chart_eval --work "$(mktemp -d)" --out /path/outside/the/repo/chart-answers.jsonl
```

Models, in this order: `codex-subscription/gpt-6-luna`, `claude-subscription/claude-haiku-5-5`,
`google-ai-ultra-subscription/gemini-3.5-flash-lite`. Calls go one at a time, model by model, and are never retried.
The cap is cases × models, at most 36. The run stops before the next call after an HTTP 401, 403 or 429 or a refusal;
any other failure ends that model's remaining cases. The last line printed is the number of calls made. Each JSONL
line holds the case, model, HTTP status, raw answer, refusal text, finish reason, token usage and seconds.

## Results

The step 1 measurement made with this harness (14 Dec) is the table on issue #1055. Raw answers are not kept in the repository.

## Test

```bash
cd tools/chart-eval && python3 -m unittest discover -s . -t .
```

The tests use a loopback endpoint and need no key and no network.
