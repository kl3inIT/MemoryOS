import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import accounts  # noqa: E402
from accounts import Failure  # noqa: E402

NAME = "nfr-load-001@memoryos.test"


class FakeAdmin:
    """Answers the Users list and records the calls; `sticks` keeps the member ACTIVE after a deactivate."""

    def __init__(self, status="ACTIVE", sticks=False, refuses=False):
        self.row = {"email": NAME, "actorId": "a1", "invitationId": None, "status": status}
        self.sticks, self.refuses, self.calls = sticks, refuses, []

    def json(self, method, url, body=None, ok=None):
        return 200, {"items": [self.row]}

    def request(self, method, url, ok=None, **_):
        self.calls.append(url)
        if self.refuses:
            raise Failure(f"{method} {url} answered 409")
        if not self.sticks:
            self.row["status"] = "INACTIVE"
        return 204, ""


class FakeKeycloak:
    def __init__(self):
        self.deleted = []

    def delete(self, name):
        self.deleted.append(name)
        return True


class Args:
    count = 1


class DeleteOrderTest(unittest.TestCase):
    def test_deactivates_then_deletes_the_keycloak_user(self):
        admin, keycloak = FakeAdmin(), FakeKeycloak()
        accounts.delete(Args, admin, keycloak)
        self.assertEqual(admin.calls, ["/api/users/a1/deactivate"])
        self.assertEqual(keycloak.deleted, [NAME])

    def test_an_already_inactive_member_is_not_deactivated_again(self):
        admin, keycloak = FakeAdmin(status="INACTIVE"), FakeKeycloak()
        accounts.delete(Args, admin, keycloak)
        self.assertEqual(admin.calls, [])
        self.assertEqual(keycloak.deleted, [NAME])

    def test_a_refused_deactivation_keeps_the_keycloak_user(self):
        keycloak = FakeKeycloak()
        with self.assertRaises(Failure):
            accounts.delete(Args, FakeAdmin(refuses=True), keycloak)
        self.assertEqual(keycloak.deleted, [])

    def test_a_member_still_active_afterwards_keeps_the_keycloak_user(self):
        keycloak = FakeKeycloak()
        with self.assertRaises(Failure):
            accounts.delete(Args, FakeAdmin(sticks=True), keycloak)
        self.assertEqual(keycloak.deleted, [])


if __name__ == "__main__":
    unittest.main()
