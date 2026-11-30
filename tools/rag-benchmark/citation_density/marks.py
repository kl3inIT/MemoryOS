"""Citation marks as Chat and its CitationGate read them: ``[n]`` with one to five ASCII digits.

``CitationGate.CITATION`` is ``\\[(\\d{1,5})]`` in Java, where ``\\d`` is ``[0-9]`` (no UNICODE_CHARACTER_CLASS); Python's
``\\d`` on text also takes other scripts' digits such as ``１``, so the class is written out.
"""

from __future__ import annotations

import re

MARK = re.compile(r"\[([0-9]{1,5})]")
# Marks written side by side, such as "[1][2]" or "[1], [2]", form one group.
_JOIN = re.compile(r"[\s,;]*")


def marks(text: str) -> list[int]:
    """Every mark in the order written."""
    return [int(match.group(1)) for match in MARK.finditer(text)]


def groups(text: str) -> list[tuple[int, ...]]:
    """Marks grouped by adjacency: a group is the run of marks with only spaces or commas between them."""
    found: list[tuple[int, ...]] = []
    current: list[int] = []
    last_end = -1
    for match in MARK.finditer(text):
        between = text[last_end:match.start()] if last_end >= 0 else None
        if current and between is not None and _JOIN.fullmatch(between):
            current.append(int(match.group(1)))
        else:
            if current:
                found.append(tuple(current))
            current = [int(match.group(1))]
        last_end = match.end()
    if current:
        found.append(tuple(current))
    return found


def repeats_of_previous(text: str) -> int:
    """How often a group cites exactly the sources of the group just before it (the issue's staging count)."""
    sequence = groups(text)
    return sum(1 for before, after in zip(sequence, sequence[1:]) if set(before) == set(after))


def valid(text: str, sources: int) -> list[int]:
    """Marks naming evidence registered in the turn (1..sources), as CitationGate keeps them."""
    return [number for number in marks(text) if 1 <= number <= sources]


def uncited(text: str, sources: int) -> bool:
    """A grounded answer with no valid mark: CitationGate replaces it with the ``uncited`` refusal."""
    return not valid(text, sources)


def annotate(text: str) -> tuple[str, list[dict[str, object]]]:
    """Tags each mark with an id the grader answers about, such as ``[2]{m3}``."""
    found: list[dict[str, object]] = []

    def tag(match: re.Match[str]) -> str:
        mark_id = f"m{len(found) + 1}"
        found.append({"id": mark_id, "source": int(match.group(1))})
        return f"{match.group(0)}{{{mark_id}}}"

    return MARK.sub(tag, text), found
