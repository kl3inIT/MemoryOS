"""Signs the benchmark's `exec` account in to a deployment's Keycloak without a browser.

Prints a Playwright storage state holding that Keycloak session. Run it on the application host,
which holds the realm's bootstrap administrator in the Keycloak container's environment: the
administrator impersonates the account through Keycloak's admin API, no password changes, and
the password is sent only to the realm's Keycloak over HTTPS. The printed cookies are a session
of the test account only; keep them out of the repository.

Usage: `MEMORYOS_BENCH_KEYCLOAK_ORIGIN=https://<keycloak host> python3 keycloak-session.py <keycloak user id> > state.json`.
The origin has no default: name the Keycloak of the deployment under test.
"""

import http.cookiejar
import json
import os
import subprocess
import sys
import urllib.parse
import urllib.request

ISSUER = os.environ["MEMORYOS_BENCH_KEYCLOAK_ORIGIN"].rstrip("/")
# The administrator's password goes to this origin, so it must be HTTPS and an origin alone.
_PARTS = urllib.parse.urlsplit(ISSUER)
if (_PARTS.scheme != "https" or not _PARTS.hostname or _PARTS.username or _PARTS.path
        or _PARTS.query or _PARTS.fragment):
    raise SystemExit("MEMORYOS_BENCH_KEYCLOAK_ORIGIN must be an HTTPS origin")
REALM = "memoryos"


def keycloak_environment(name: str) -> str:
    return subprocess.run(
        ["docker", "exec", "memoryos-keycloak", "printenv", name],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


def admin_token() -> str:
    form = {
        "grant_type": "password",
        "client_id": "admin-cli",
        "username": keycloak_environment("KC_BOOTSTRAP_ADMIN_USERNAME"),
        "password": keycloak_environment("KC_BOOTSTRAP_ADMIN_PASSWORD"),
    }
    url = f"{ISSUER}/realms/master/protocol/openid-connect/token"
    with urllib.request.urlopen(url, urllib.parse.urlencode(form).encode()) as answer:
        return json.load(answer)["access_token"]


def main() -> None:
    subject = sys.argv[1]
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    request = urllib.request.Request(
        f"{ISSUER}/admin/realms/{REALM}/users/{subject}/impersonation",
        method="POST",
        headers={"Authorization": f"Bearer {admin_token()}"},
    )
    with opener.open(request) as answer:
        answer.read()
    cookies = [
        {
            "name": cookie.name,
            "value": cookie.value,
            "domain": cookie.domain,
            "path": cookie.path,
            "expires": -1,
            "httpOnly": True,
            "secure": True,
            "sameSite": "None",
        }
        for cookie in jar
    ]
    if not cookies:
        raise SystemExit("Keycloak set no session cookie")
    json.dump({"cookies": cookies, "origins": []}, sys.stdout)


main()
