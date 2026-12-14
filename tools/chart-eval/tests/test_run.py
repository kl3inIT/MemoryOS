import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

from chart_eval.cases import cases_of, load_manifest
from chart_eval.run import MODELS, run

KEY = "test-key-that-is-not-a-real-secret"
OK = {"choices": [{"message": {"content": "Kind: bar chart"}, "finish_reason": "stop"}]}


class Endpoint:
    """A loopback chat endpoint that answers every call with `status` and `body`, and records what it received."""

    def __init__(self, status=200, body=OK, echo_auth=False):
        self.requests: list[dict] = []
        endpoint = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                endpoint.requests.append(payload)
                reply = {"error": self.headers["Authorization"]} if echo_auth else body
                data = json.dumps(reply).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1"

    def __enter__(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()


def crops(count):
    return [(f"case-{i}", b"\x89PNG fake") for i in range(count)]


class RunTest(unittest.TestCase):
    def run_against(self, endpoint, count):
        with TemporaryDirectory() as tmp:
            out = Path(tmp) / "answers.jsonl"
            calls = run(endpoint.url, KEY, crops(count), MODELS, out)
            return calls, out.read_text(encoding="utf-8")

    def test_calls_are_capped_and_go_model_by_model(self):
        with Endpoint() as endpoint:
            calls, written = self.run_against(endpoint, 13)  # 13 cases x 3 models = 39 > cap
        self.assertEqual(calls, 36)
        self.assertEqual(len(endpoint.requests), 36)
        self.assertEqual([r["model"] for r in endpoint.requests][:13], [MODELS[0]] * 13)
        self.assertEqual(len(written.splitlines()), 36)

    def test_cap_follows_the_case_count_when_it_is_smaller(self):
        with Endpoint() as endpoint:
            calls, _ = self.run_against(endpoint, 2)
        self.assertEqual(calls, 2 * len(MODELS))

    def test_first_403_or_429_ends_the_run_before_another_call(self):
        for status in (403, 429):
            with self.subTest(status=status), Endpoint(status=status, body={"error": "no"}) as endpoint:
                calls, written = self.run_against(endpoint, 5)
                self.assertEqual((calls, len(endpoint.requests)), (1, 1))
                self.assertEqual(json.loads(written)["status"], status)

    def test_refusal_ends_the_run(self):
        refusal = {"choices": [{"message": {"content": None, "refusal": "I can't help"}, "finish_reason": "stop"}]}
        with Endpoint(body=refusal) as endpoint:
            calls, written = self.run_against(endpoint, 5)
        self.assertEqual(calls, 1)
        self.assertEqual(json.loads(written)["refusal"], "I can't help")

    def test_other_failure_skips_only_that_models_remaining_cases(self):
        with Endpoint(status=500, body={"error": "boom"}) as endpoint:
            calls, _ = self.run_against(endpoint, 5)
        self.assertEqual(calls, len(MODELS))

    def test_key_never_reaches_the_answers_file_even_when_the_server_echoes_it(self):
        with Endpoint(status=500, echo_auth=True) as endpoint:
            _, written = self.run_against(endpoint, 2)
        self.assertIn("[key]", written)
        self.assertNotIn(KEY, written)

    def test_image_goes_as_a_data_url_with_the_fixed_prompt(self):
        with Endpoint() as endpoint:
            self.run_against(endpoint, 1)
        content = endpoint.requests[0]["messages"][0]["content"]
        self.assertTrue(content[1]["image_url"]["url"].startswith("data:image/png;base64,"))
        self.assertIn("not readable", content[0]["text"])
        self.assertEqual(len({json.dumps(r["messages"]) for r in endpoint.requests}), 1)


class ManifestTest(unittest.TestCase):
    def test_every_case_has_a_document_a_box_and_ground_truth_and_the_two_hut_charts_are_in(self):
        manifest = load_manifest()
        cases = cases_of(manifest)
        raw = {c["id"]: c for c in manifest["cases"]}
        self.assertTrue(8 <= len(cases) <= 12)
        for case in cases:
            self.assertIn(case.document, manifest["documents"])
            x0, y0, x1, y1 = case.box
            self.assertTrue(x0 < x1 and y0 < y1)
            truth = raw[case.id]["truth"]
            self.assertTrue(truth["series"] or case.kind == "not-a-chart", case.id)
        failed = {c["id"] for c in manifest["cases"] if c.get("failed_on_2026-09-24")}
        self.assertEqual(failed, {"hut-line-gdp-cpi", "hut-bars-trade"})
        self.assertEqual({c.kind for c in cases} >= {"line", "bar", "pie", "not-a-chart"}, True)
        extra_lines = [c for c in cases if c.kind == "line" and c.id not in failed]
        self.assertTrue(extra_lines)


if __name__ == "__main__":
    unittest.main()
