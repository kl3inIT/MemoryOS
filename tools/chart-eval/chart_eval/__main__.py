import argparse
import os
import sys
from pathlib import Path

from chart_eval.cases import load_manifest, render_all
from chart_eval.run import MODELS, run


def main() -> int:
    parser = argparse.ArgumentParser(prog="chart_eval")
    parser.add_argument("--out", type=Path, required=True, help="JSONL file for the raw answers (appended)")
    parser.add_argument("--work", type=Path, required=True, help="directory for the downloaded PDFs")
    args = parser.parse_args()
    base_url, api_key = os.environ.get("OPENAI_BASE_URL"), os.environ.get("OPENAI_API_KEY")
    if not base_url or not api_key:
        print("Set OPENAI_BASE_URL and OPENAI_API_KEY", file=sys.stderr)
        return 2
    crops = render_all(load_manifest(), args.work)
    calls = run(base_url, api_key, crops, MODELS, args.out)
    print(f"calls made: {calls} (cap {min(len(crops) * len(MODELS), 36)}), answers in {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
