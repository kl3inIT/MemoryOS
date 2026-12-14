import json
from pathlib import Path

from chart_eval.client import STOP_STATUSES, ask
from chart_eval.prompt import PROMPT

MODELS = (
    "codex-subscription/gpt-6-luna",
    "claude-subscription/claude-haiku-5-5",
    "google-ai-ultra-subscription/gemini-3.5-flash-lite",
)
MAX_CALLS = 36


def run(base_url: str, api_key: str, crops: list[tuple[str, bytes]], models: tuple[str, ...], out: Path) -> int:
    """Calls model by model, case by case, one at a time. Returns the number of calls made.

    Stops before the next call after a 401, 403, 429 or a refusal. Any other failure ends that model's
    remaining cases, so a model the endpoint does not serve costs one call, not one per case.
    """
    cap = min(len(crops) * len(models), MAX_CALLS)
    calls = 0
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("a", encoding="utf-8") as sink:
        for model in models:
            for case_id, png in crops:
                if calls >= cap:
                    return calls
                record = ask(base_url, api_key, model, PROMPT, png)
                calls += 1
                record["case"] = case_id
                sink.write(json.dumps(record, ensure_ascii=False).replace(api_key, "[key]") + "\n")
                sink.flush()
                if record["status"] in STOP_STATUSES or record["refusal"]:
                    return calls
                if record["status"] != 200:
                    break
    return calls
