"""A capped trial of the model endpoint: one arm, at most two tasks, one repeat, no retry.

python -m interpreter_eval.trial --arm WORKTREE --task <task> [--task <task>] --sandbox local

It checks that an endpoint and model answer before a real run: each task gets one script call and, when the script
fails, one fix call, as in a run. Calls go out one at a time with no retry, and the first failed call ends the trial;
a 403 or 429 is reported as refused. It prints the calls made and each task's outcome, and writes no results file.
"""

from __future__ import annotations

import argparse
import json
import os
import tempfile
import urllib.error
from dataclasses import dataclass, field, replace
from pathlib import Path

from interpreter_eval import runner, sources

MAX_TASKS = 2
REFUSED = (403, 429)


@dataclass
class Counted:
    """The model, counting every call it makes; with no retry, a call is one request."""

    model: runner.Model
    calls: int = 0

    def chat(self, messages: list[dict[str, str]]) -> str:
        self.calls += 1
        return self.model.chat(messages)


@dataclass
class Outcome:
    calls: int = 0
    results: list[dict[str, object]] = field(default_factory=list)
    stopped: str = ""


def run(
    model: runner.Model,
    sandbox: runner.Sandbox,
    fixtures: Path,
    guidance: str,
    sitecustomize: str,
    prompts: dict[str, str],
    expected: dict[str, object],
) -> Outcome:
    """Runs the tasks in turn on one arm; the first failed call stops the trial before another call goes out."""
    counted = Counted(replace(model, retries=0))
    outcome = Outcome()
    for task, prompt in prompts.items():
        try:
            outcome.results.append(
                runner.trial(
                    counted,  # type: ignore[arg-type] - only chat() is called
                    sandbox,
                    fixtures,
                    "trial",
                    guidance,
                    sitecustomize,
                    task,
                    prompt,
                    expected[task],
                )
            )
        except urllib.error.HTTPError as error:
            refused = "refused" if error.code in REFUSED else "failed"
            outcome.stopped = f"{task}: {refused} with HTTP {error.code}"
            break
        except Exception as error:  # noqa: BLE001 - any failed call ends the trial
            outcome.stopped = f"{task}: failed with {type(error).__name__}"
            break
    outcome.calls = counted.calls
    return outcome


def main() -> None:
    # The tasks and their references need the executor's pandas and numpy; the trial loop above does not.
    from interpreter_eval import tasks

    parser = argparse.ArgumentParser(
        prog="interpreter-eval-trial", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--arm", default=sources.WORKTREE, help="git ref, or WORKTREE for the working tree")
    parser.add_argument("--runtime", choices=sorted(sources.RUNTIMES), default="interpreter")
    parser.add_argument("--task", action="append", choices=sorted(tasks.TASKS), required=True)
    parser.add_argument("--sandbox", choices=["docker", "local"], default="docker")
    parser.add_argument("--image", help="image for --sandbox docker")
    args = parser.parse_args()
    if len(args.task) > MAX_TASKS:
        parser.error(f"a trial runs at most {MAX_TASKS} tasks")
    if args.sandbox == "docker" and not args.image:
        parser.error("--sandbox docker needs --image")
    model = runner.Model(
        base_url=os.environ.get("INTERPRETER_EVAL_BASE_URL") or parser.error("INTERPRETER_EVAL_BASE_URL is not set"),
        api_key=os.environ.get("INTERPRETER_EVAL_API_KEY") or parser.error("INTERPRETER_EVAL_API_KEY is not set"),
        name=os.environ.get("INTERPRETER_EVAL_MODEL", "codex-subscription/gpt-6-luna"),
    )
    sandbox = runner.Sandbox(args.sandbox, sources.RUNTIMES[args.runtime], args.image)
    if args.sandbox == "local":
        runner.executor_python()
    guidance, site = sources.arm(args.arm, args.runtime)
    with tempfile.TemporaryDirectory(prefix="interpreter-eval-trial-") as directory:
        fixtures = Path(directory)
        tasks.build_fixtures(fixtures)
        prompts = {task: tasks.TASKS[task] for task in args.task}
        outcome = run(model, sandbox, fixtures, guidance, site, prompts, tasks.reference(fixtures))
    for result in outcome.results:
        first, final = result["first"], result["final"]
        print(f"{result['task']}: first run correct={first['correct']}, after fix correct={final['correct']}")  # type: ignore[index]
    print(json.dumps({"model": model.name, "arm": args.arm, "calls": outcome.calls, "stopped": outcome.stopped}))
    if outcome.stopped:
        raise SystemExit(f"Stopped: {outcome.stopped}")


if __name__ == "__main__":
    main()
