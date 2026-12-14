import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from window import count_restarts, cpu_busy_fraction, iso, parse_instant, started_inside, summarize  # noqa: E402


class WindowTest(unittest.TestCase):
    def test_instants(self):
        self.assertEqual(parse_instant("2026-01-01T10:00:00Z"), parse_instant("2026-01-01T17:00:00+07:00"))
        self.assertEqual(parse_instant("1767261600"), 1767261600.0)
        self.assertEqual(iso(1767261600), "2026-01-01T10:00:00Z")
        with self.assertRaises(ValueError):
            parse_instant("2026-01-01T10:00:00")

    def test_summary(self):
        self.assertEqual(summarize([0.5, 0.9]), {"avg": 0.7, "max": 0.9, "min": 0.5, "samples": 2})
        self.assertIsNone(summarize([]))

    def test_restart_is_an_uptime_drop(self):
        self.assertEqual(count_restarts([10, 20, 30]), 0)
        self.assertEqual(count_restarts([10, 20, 5, 15, 2]), 2)

    def test_container_start_inside_window(self):
        start, end = parse_instant("2026-01-01T10:00:00Z"), parse_instant("2026-01-01T10:20:00Z")
        self.assertTrue(started_inside("2026-01-01T10:05:00.123456789Z", start, end))
        self.assertFalse(started_inside("2026-01-01T09:59:59.9Z", start, end))
        self.assertFalse(started_inside("0001-01-01T00:00:00Z", start, end))

    def test_host_cpu_busy_fraction(self):
        before = [100, 0, 100, 700, 100, 0, 0, 0]
        after = [200, 0, 200, 800, 100, 0, 0, 0]
        self.assertAlmostEqual(cpu_busy_fraction(before, after), 0.666666, places=4)
        self.assertEqual(cpu_busy_fraction(before, before), 0.0)


if __name__ == "__main__":
    unittest.main()
