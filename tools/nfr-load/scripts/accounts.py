#!/usr/bin/env python3
"""Creates and deletes the load-test accounts `nfr-load-NNN@memoryos.test` through the supported paths.

create: for each number, an administrator invites the address (POST /api/invitations; the API creates the Keycloak
        user), the provisioner service account sets a random password and marks the address verified, and the new
        user follows the invitation link and signs in once, which admits them as a Tenant member.
delete: for each number, an administrator deactivates the member (or revokes a pending invitation) and the run
        checks that no ACTIVE membership is left; only then the provisioner service account deletes that Keycloak
        user. MemoryOS has no member-removal API (accepted by the owner): the `INACTIVE` membership row and the Actor
        row stay.

Credentials come from files, never arguments:
  --admin-file          `username:password` of a Tenant administrator who may manage Users (mode 0600)
  --provisioner-secret-file  the secret of the realm's `memoryos-user-provisioner` client (mode 0600)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import stat
import sys
import urllib.error
import urllib.parse
import urllib.request
from http.cookiejar import CookieJar

import account_file

REALM = "memoryos"
LOGIN_FORM = re.compile(r'<form\b[^>]*\bid="kc-form-login"[^>]*>', re.I)
ACTION = re.compile(r'\baction="([^"]+)"', re.I)


class Failure(Exception):
    pass


def read_secret(path: str) -> str:
    if stat.S_IMODE(os.stat(path).st_mode) & 0o077:
        raise PermissionError(f"{path} must not be readable by group or others (chmod 600)")
    with open(path) as handle:
        return handle.read().strip()


class Session:
    """A cookie-keeping HTTP client; every failure names the method and path, never a body or a header."""

    def __init__(self, base: str):
        self.base = base.rstrip("/")
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def request(self, method: str, url: str, body=None, form=None, ok=(200, 201, 202, 204)):
        headers = {"Accept": "application/json, text/html"}
        data = None
        if form is not None:
            data = urllib.parse.urlencode(form).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        elif body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        if method not in ("GET", "HEAD"):
            headers["X-MemoryOS-CSRF"] = "1"
        target = url if url.startswith("http") else self.base + url
        try:
            with self.opener.open(urllib.request.Request(target, data=data, method=method, headers=headers), timeout=30) as r:
                text = r.read().decode("utf-8", "replace")
                status = r.status
        except urllib.error.HTTPError as error:
            if error.code in ok:
                return error.code, ""
            raise Failure(f"{method} {urllib.parse.urlparse(target).path} answered {error.code}") from None
        except urllib.error.URLError as error:
            raise Failure(f"{method} {urllib.parse.urlparse(target).path} failed: {error.reason}") from None
        if status not in ok:
            raise Failure(f"{method} {urllib.parse.urlparse(target).path} answered {status}")
        return status, text

    def json(self, method: str, url: str, body=None, ok=(200, 201, 202, 204)):
        status, text = self.request(method, url, body=body, ok=ok)
        return status, (json.loads(text) if text else None)


def sign_in(app: str, name: str, password: str, start_path: str = "/oauth2/authorization/memoryos") -> Session:
    """The browser's authorization-code sign-in through Keycloak's login form."""
    session = Session(app)
    _, page = session.request("GET", start_path)
    form = LOGIN_FORM.search(page)
    action = ACTION.search(form.group(0)) if form else None
    if not action:
        raise Failure("no Keycloak login form (a pending required action or a different page)")
    url = action.group(1).replace("&amp;", "&")
    _, after = session.request("POST", url, form={"username": name, "password": password, "credentialId": ""})
    if LOGIN_FORM.search(after):
        raise Failure("sign-in refused")
    session.request("GET", "/api/identity/me")
    return session


def provisioner_token(keycloak: str, secret: str) -> str:
    session = Session(keycloak)
    _, text = session.request(
        "POST", f"/realms/{REALM}/protocol/openid-connect/token",
        form={"grant_type": "client_credentials", "client_id": "memoryos-user-provisioner", "client_secret": secret},
    )
    return json.loads(text)["access_token"]


def activation_fields(number: int) -> dict:
    """What a new user needs to skip Keycloak's Verify Profile step: the invitation creates only username and email."""
    return {"emailVerified": True, "requiredActions": [], "firstName": "NFR", "lastName": f"Load {number:03d}"}


class Keycloak:
    def __init__(self, base: str, secret: str):
        self.session = Session(base)
        self.token = provisioner_token(base, secret)

    def _call(self, method: str, path: str, body=None, ok=(200, 201, 204)):
        request = urllib.request.Request(
            f"{self.session.base}/admin/realms/{REALM}{path}",
            data=None if body is None else json.dumps(body).encode(),
            method=method,
            headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                text = response.read().decode()
                return response.status, (json.loads(text) if text else None)
        except urllib.error.HTTPError as error:
            if error.code in ok:
                return error.code, None
            raise Failure(f"Keycloak {method} {path.split('?')[0]} answered {error.code}") from None

    def find(self, name: str):
        _, users = self._call("GET", "/users?" + urllib.parse.urlencode({"username": name, "exact": "true"}))
        return users[0] if users else None

    def activate_with_password(self, name: str, password: str) -> None:
        user = self.find(name)
        if not user:
            raise Failure("the invitation did not create the Keycloak user")
        user.update(activation_fields(account_file.number_of(name)))
        self._call("PUT", f"/users/{user['id']}", user)
        self._call("PUT", f"/users/{user['id']}/reset-password", {"type": "password", "value": password, "temporary": False})

    def delete(self, name: str) -> bool:
        user = self.find(name)
        if not user:
            return False
        self._call("DELETE", f"/users/{user['id']}")
        return True


def create(args, admin: Session, keycloak: Keycloak) -> None:
    with account_file.open_new(args.out) as out:
        out.write("# nfr-load accounts: username:password. Never commit or share.\n")
        for number in range(1, args.count + 1):
            name = account_file.username(number)
            password = secrets.token_urlsafe(24)
            _, issued = admin.json("POST", "/api/invitations", {"email": name})
            keycloak.activate_with_password(name, password)
            member = Session(args.app_url)
            member.request("GET", issued["invitationUrl"])
            member.request("GET", "/invite/continue")
            _, page = member.request("GET", "/oauth2/authorization/memoryos")
            form = LOGIN_FORM.search(page)
            action = ACTION.search(form.group(0)) if form else None
            if not action:
                raise Failure(f"#{number}: no Keycloak login form while accepting the invitation")
            member.request("POST", action.group(1).replace("&amp;", "&"), form={"username": name, "password": password, "credentialId": ""})
            member.request("GET", "/api/identity/me")
            out.write(f"{name}:{password}\n")
            out.flush()
            print(f"created #{number:03d}")


def member_rows(admin: Session, name: str) -> list[dict]:
    _, page = admin.json("GET", "/api/users?" + urllib.parse.urlencode({"search": name, "size": 20}))
    return [row for row in page["items"] if (row.get("email") or "").lower() == name]


def remove_membership(admin: Session, name: str) -> None:
    """Deactivates the member or revokes the invitation; raises unless no ACTIVE membership is left for the address."""
    for row in member_rows(admin, name):
        if row.get("actorId") and row.get("status") != "INACTIVE":
            admin.request("POST", f"/api/users/{row['actorId']}/deactivate", ok=(200, 204))
        elif row.get("invitationId"):
            admin.request("POST", f"/api/invitations/{row['invitationId']}/revoke", ok=(200, 204))
    if any(row.get("actorId") and row.get("status") != "INACTIVE" for row in member_rows(admin, name)):
        raise Failure("the membership is still ACTIVE; the Keycloak user was not deleted")


def delete(args, admin: Session, keycloak: Keycloak) -> None:
    for number in range(1, args.count + 1):
        name = account_file.username(number)
        remove_membership(admin, name)
        removed = keycloak.delete(name)
        print(f"deleted #{number:03d} (keycloak user {'removed' if removed else 'absent'})")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=["create", "delete"])
    parser.add_argument("--app-url", required=True, help="application origin, e.g. https://app.example.test")
    parser.add_argument("--keycloak-url", required=True, help="Keycloak origin, e.g. https://id.example.test")
    parser.add_argument("--admin-file", required=True)
    parser.add_argument("--provisioner-secret-file", required=True)
    parser.add_argument("--count", type=int, default=20)
    parser.add_argument("--out", help="create: accounts file to write (must not exist), mode 0600, outside the repository")
    args = parser.parse_args()
    if args.action == "create":
        if not args.out:
            parser.error("create needs --out")
        repo = os.path.realpath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
        if os.path.realpath(args.out).startswith(repo + os.sep):
            parser.error("--out must be outside the repository")
    try:
        admin_name, admin_password = account_file.read(args.admin_file)[0]
        keycloak = Keycloak(args.keycloak_url, read_secret(args.provisioner_secret_file))
        admin = sign_in(args.app_url, admin_name, admin_password)
        (create if args.action == "create" else delete)(args, admin, keycloak)
    except (Failure, OSError, ValueError) as error:
        print(f"failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
