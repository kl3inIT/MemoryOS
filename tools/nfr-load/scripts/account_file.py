"""The accounts file shared with k6/lib/accounts.js: `username:password` per line, `#` comments, mode 0600."""
from __future__ import annotations

import os
import stat

DOMAIN = "memoryos.test"
PREFIX = "nfr-load-"


def username(number: int) -> str:
    return f"{PREFIX}{number:03d}@{DOMAIN}"


def number_of(name: str) -> int:
    return int(name[len(PREFIX):name.index("@")])


def parse(text: str) -> list[tuple[str, str]]:
    accounts = []
    for number, raw in enumerate(text.splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        name, separator, password = line.partition(":")
        if not separator or not name or not password:
            raise ValueError(f"line {number}: expected username:password")
        accounts.append((name, password))
    if not accounts:
        raise ValueError("no accounts")
    return accounts


def read(path: str) -> list[tuple[str, str]]:
    mode = stat.S_IMODE(os.stat(path).st_mode)
    if mode & 0o077:
        raise PermissionError(f"{path} must not be readable by group or others (chmod 600)")
    with open(path) as handle:
        return parse(handle.read())


def open_new(path: str):
    """A new 0600 file, created exclusively so an existing accounts file is never overwritten."""
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    return os.fdopen(descriptor, "w")
