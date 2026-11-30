"""The search stages from config to report, against a local server playing Keycloak and the API."""

import json
import sys
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "promptfoo"))
sys.path.insert(0, str(ROOT / "report"))

import assertions  # noqa: E402
import build_config  # noqa: E402
import export_rows  # noqa: E402
import retrieval_provider  # noqa: E402
import search_report  # noqa: E402
import summary  # noqa: E402

from memoryos_bench.provision import readable_documents  # noqa: E402

CORPUS = ROOT / "corpus"
MANIFEST = json.loads((CORPUS / "manifest.json").read_text(encoding="utf-8"))
LAYOUT = json.loads((CORPUS / "layout.json").read_text(encoding="utf-8"))
NAMES = {d["id"]: d["fileName"] for d in MANIFEST["documents"]}


class Server:
    """Answers a role's offline token with its bearer, and searches what that role reads."""

    def __init__(self) -> None:
        self.reads = {r: sorted(d) for r, d in readable_documents(MANIFEST, LAYOUT).items()}
        self.queries: list[tuple[str, str]] = []
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802 (http.server naming)
                body = self.rfile.read(int(self.headers["Content-Length"])).decode()
                if self.path.endswith("/token"):
                    role = body.split("refresh_token=offline-")[1].split("&")[0]
                    self._answer({"access_token": f"token-{role}", "expires_in": 300})
                    return
                role = self.headers["Authorization"].removeprefix("Bearer token-")
                self._answer(owner.search(role, json.loads(body)))

            def _answer(self, body: dict) -> None:
                data = json.dumps(body).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *_: object) -> None:
                return None

        self.http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.origin = f"http://127.0.0.1:{self.http.server_address[1]}"
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def search(self, role: str, request: dict) -> dict:
        self.queries.append((role, request["query"]))
        found = self.reads[role]
        start = request["page"] * request["pageSize"]
        page = found[start : start + request["pageSize"]]
        return {
            "results": [
                {
                    "documentId": d,
                    "generation": "g",
                    "title": NAMES[d],
                    "sections": [{"content": d}],
                    "sourceTypes": ["FILE"],
                }
                for d in page
            ],
            "hasMore": start + len(page) < len(found),
            "totalResults": len(found),
            "sourceFacets": {"total": len(found), "types": [{"type": "FILE", "count": len(found)}]},
        }


@pytest.fixture
def server(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Server]:
    server = Server()
    tokens = {
        role: {"issuer": f"{server.origin}/realms/test", "refreshToken": f"offline-{role}"}
        for role in LAYOUT["roles"]
    }
    (tmp_path / "tokens.json").write_text(json.dumps(tokens), encoding="utf-8")
    monkeypatch.setattr(retrieval_provider, "HOME", tmp_path)
    monkeypatch.setattr(retrieval_provider, "ORIGIN", server.origin)
    monkeypatch.setattr(retrieval_provider, "_sessions", {})
    monkeypatch.setattr(retrieval_provider, "_texts", {})
    monkeypatch.setattr(summary, "RESAMPLES", 200)
    yield server
    server.http.shutdown()
    server.http.server_close()


def _evaluate(tests: list[dict], path: Path) -> Path:
    """What promptfoo does with a config: call the provider, run the assertions, export the rows."""
    results = []
    for test in tests:
        response = retrieval_provider.call_api("", {}, {"vars": test["vars"]})
        components = []
        for check in test["assert"] if "output" in response else []:
            function = getattr(assertions, check["value"].split(":")[-1])
            verdict = function(response["output"], {"vars": test["vars"]})
            components.append({"assertion": {"metric": check["metric"]}} | verdict)
        results.append(
            {
                "testCase": {"metadata": test["metadata"], "vars": test["vars"]},
                "response": response,
                "gradingResult": {"componentResults": components},
                "success": all(c["pass"] for c in components) and "output" in response,
                "failureReason": 2 if "error" in response else 0,
                "error": response.get("error"),
            }
        )
    export = path.with_suffix(".json")
    export.write_text(json.dumps({"results": {"results": results}}), encoding="utf-8")
    rows = export_rows.merge([export_rows.rows(export)])
    path.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    return path


def test_every_role_searches_as_itself_and_a_leak_is_reported(
    server: Server, tmp_path: Path
) -> None:
    tests = build_config.access_tests({"cross-001", "finance-009"})
    clean = _evaluate(tests, tmp_path / "clean.jsonl")
    assert {role for role, _ in server.queries} == set(LAYOUT["roles"])
    report = "\n".join(search_report.build([clean]))
    assert "**0 forbidden documents shown in 14 searches** (target 0)" in report
    assert "| clean | outsider | 2 | 0 | 0 | 2 of 2 | 0 | 0 | – |" in report

    # One annual report becomes readable by everyone, at the end of what hr reads.
    server.reads["hr"].append("svc-bctn-2025")
    leaking = _evaluate(tests, tmp_path / "leaking.jsonl")
    report = "\n".join(search_report.build([leaking]))
    assert "**2 forbidden documents shown in 14 searches** (target 0)" in report
    assert "- `leaking`, hr, cross-001: 1 (listed svc-bctn-2025)" in report


def test_typing_speed_and_stability_reach_one_report(server: Server, tmp_path: Path) -> None:
    # Only variants, so the server does not need the document reader.
    asked = build_config.retrieval_tests({"finance-009"}, typing=True)
    typed = [t for t in asked if t["metadata"]["variant"] != "asked"]
    question = [t for t in asked if t["metadata"]["variant"] == "asked"]
    question[0]["vars"] = question[0]["vars"] | {"variant": "asked"}
    first = _evaluate(question + typed, tmp_path / "first.jsonl")
    server.reads["exec"].reverse()
    second = _evaluate(question + typed, tmp_path / "second.jsonl")
    speed = _evaluate(build_config.speed_tests({"hr-001"}, repeats=2), tmp_path / "speed.jsonl")
    report = "\n".join(search_report.build([first, second, speed], pairs=[(first, second)]))
    assert "| first | typo | 1 |" in report and "| first | unaccented | 1 |" in report
    assert "`first` and `second`: Rankings compared to depth 10: 3 rows, 3 changed" in report
    assert "3 of 3 questions of `second` reused a vector of `first`" in report
    assert "| speed | first (question embedded) | 1 |" in report
    assert "| speed | repeat (kept vector) | 2 |" in report


def test_a_role_without_a_token_is_an_error_row_not_a_clean_search(
    server: Server, tmp_path: Path
) -> None:
    tokens = json.loads((tmp_path / "tokens.json").read_text(encoding="utf-8"))
    del tokens["legal"]
    (tmp_path / "tokens.json").write_text(json.dumps(tokens), encoding="utf-8")
    run = _evaluate(build_config.access_tests({"cross-001"}), tmp_path / "run.jsonl")
    report = "\n".join(search_report.build([run]))
    assert "shown in 6 searches" in report
    assert "| run | legal | 0 | 0 | 0 | 0 of 0 | 0 | 1 | – |" in report
