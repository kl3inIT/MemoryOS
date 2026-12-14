import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from window import count_restarts, cpu_busy_fraction, iso, parse_instant, started_inside, summarize, summarize_events  # noqa: E402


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


class EventsAndWindowTest(unittest.TestCase):
    def test_oom_kill_survives_a_restart_in_the_events(self):
        import json
        def event(action, name, at):
            return json.dumps({"Type": "container", "Action": action, "time": at, "Actor": {"Attributes": {"name": name}}})
        lines = [event("oom", "api", 110), event("die", "api", 110), event("start", "api", 112),
                 event("oom", "api", 50), event("start", "worker", 120), event("exec_start", "api", 130)]
        got = summarize_events(lines, 100, 200)
        self.assertEqual(got, {"api": {"oom_kills": 1, "deaths": 1, "starts": 1}, "worker": {"oom_kills": 0, "deaths": 0, "starts": 1}})

    def test_host_samples_outside_the_window_do_not_count(self):
        import csv, os, tempfile
        from host_sample import summarize_file
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "host.csv")
            with open(path, "w", newline="") as handle:
                writer = csv.writer(handle)
                writer.writerow(["epoch", "host_cpu_busy", "container", "mem_bytes", "container_cpu_percent"])
                for epoch, busy, mem in [(90, 0.1, 5), (100, 0.9, 10), (150, 0.9, 20), (200, 0.9, 30), (260, 0.1, 99)]:
                    writer.writerow([epoch, busy, "api", mem, 1])
            got = summarize_file(path, 100, 200)
        self.assertAlmostEqual(got["host_cpu_busy"]["avg"], 0.9)
        self.assertFalse(got["host_cpu_under_80_percent"])
        self.assertEqual(got["container_mem_bytes"]["api"]["max"], 30)

    def test_activation_fills_the_profile_a_new_user_lacks(self):
        from accounts import activation_fields
        fields = activation_fields(7)
        self.assertEqual(fields["requiredActions"], [])
        self.assertTrue(fields["emailVerified"] and fields["firstName"] and fields["lastName"].endswith("007"))
