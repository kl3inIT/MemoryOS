"""MemoryOS benchmark tooling that runs inside the promptfoo container: standard library only.

The container's root filesystem is read-only and nothing is installed into it, so every module here
imports only from the Python standard library.
"""

import os


def origin() -> str:
    """The MemoryOS under test. It has no default: a benchmark names the deployment it measures."""
    value = os.environ.get("MEMORYOS_ORIGIN", "").rstrip("/")
    if not value:
        raise RuntimeError("Set MEMORYOS_ORIGIN to the origin of the MemoryOS under test")
    return value
