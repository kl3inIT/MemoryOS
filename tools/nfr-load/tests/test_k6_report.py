import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from k6_report import render  # noqa: E402

METRICS = {
    "http_reqs": {"count": 300, "rate": 5.0},
    "errors": {"value": 0.02},
    "http_reqs{kind:search}": {"count": 100, "rate": 1.5},
    "http_req_duration{kind:search}": {"med": 120.0, "p(95)": 1800.0, "p(99)": 2500.0},
    "errors{kind:search}": {"value": 0.01},
    "http_reqs{kind:save}": {"count": 0, "rate": 0},
}


class ReportTest(unittest.TestCase):
    def test_one_row_per_kind_with_requests_and_skips_an_unused_kind(self):
        lines = render(METRICS).splitlines()
        self.assertEqual(len(lines), 3)
        search = lines[1].split()
        self.assertEqual(search, ["search", "100", "1.5", "120.0", "1800.0", "2500.0", "1.00%"])
        self.assertEqual(lines[2].split(), ["all", "300", "5.0", "-", "-", "-", "2.00%"])


if __name__ == "__main__":
    unittest.main()
