import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import account_file  # noqa: E402


class AccountFileTest(unittest.TestCase):
    def test_parse_matches_the_k6_reader(self):
        self.assertEqual(account_file.parse("# c\n\na@x.test:p:w\r\nb@x.test:q\n"), [("a@x.test", "p:w"), ("b@x.test", "q")])
        for bad in ("nocolon\n", "a@x.test:\n", ":pw\n", "# only\n"):
            with self.assertRaises(ValueError):
                account_file.parse(bad)

    def test_usernames(self):
        self.assertEqual(account_file.username(7), "nfr-load-007@memoryos.test")

    def test_file_is_private_and_never_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "accounts.txt")
            with account_file.open_new(path) as handle:
                handle.write("a@x.test:pw\n")
            self.assertEqual(oct(os.stat(path).st_mode & 0o777), "0o600")
            self.assertEqual(account_file.read(path), [("a@x.test", "pw")])
            with self.assertRaises(FileExistsError):
                account_file.open_new(path)
            os.chmod(path, 0o644)
            with self.assertRaises(PermissionError):
                account_file.read(path)


if __name__ == "__main__":
    unittest.main()
