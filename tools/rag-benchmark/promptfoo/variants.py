"""How else a question could have been typed: without Vietnamese diacritics, or with one typing error.

The frozen questions are never edited. A variant is made while a config is built, from the question's own
text, so the same question gives the same variant on every machine; its row keeps the question's id.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
from typing import NamedTuple

# The seed of `summary.py`'s resamples. Another seed gives other typing errors, so another measurement.
SEED = 230
ASKED = "asked"
UNACCENTED = "unaccented"
TYPO = "typo"
KINDS = ("drop", "swap", "repeat")
# A shorter word is used only when a question has no word this long to misspell.
WORD_LENGTHS = (4, 3)
_WORD = re.compile(r"[^\W\d_]+")


class Variant(NamedTuple):
    text: str
    change: str


def unaccented(text: str) -> str:
    """The text without any Vietnamese mark, đ and Đ included; case, figures and punctuation stay."""
    marks_off = "".join(
        c for c in unicodedata.normalize("NFD", text) if unicodedata.category(c) != "Mn"
    )
    return unicodedata.normalize("NFC", marks_off).replace("đ", "d").replace("Đ", "D")


def accented(text: str) -> bool:
    return unaccented(text) != unicodedata.normalize("NFC", text)


def _pick(key: str, what: str, count: int) -> int:
    """A choice fixed by the seed, the question and what is chosen, whatever the Python version."""
    digest = hashlib.sha256(f"{SEED}:{key}:{what}".encode()).hexdigest()
    return int(digest, 16) % count


def _plain_words(text: str) -> list[tuple[int, str]]:
    """The words that may take an error, with their position: lowercase letters only, with a vowel, and
    alone between spaces and punctuation. Figures ("2026"), codes ("04/TTr"), names and abbreviations
    ("HĐQT", "cty", "real-time") are left alone: an error there would ask for another thing."""
    words = []
    for match in re.finditer(r"\S+", text):
        core = match.group().strip(".,?!;:()")
        if not _WORD.fullmatch(core) or core != core.lower():
            continue
        if re.search("[aeiouy]", unaccented(core)):
            words.append((match.start() + match.group().index(core), core))
    for length in WORD_LENGTHS:
        long_enough = [w for w in words if len(w[1]) >= length]
        if long_enough:
            return long_enough
    return []


def _edits(word: str) -> dict[str, list[str]]:
    """Each kind of single error in the word, its first letter kept and the word changed."""
    inner = range(1, len(word))
    edits = {
        "drop": [word[:i] + word[i + 1 :] for i in inner],
        "swap": [
            word[:i] + word[i + 1] + word[i] + word[i + 2 :]
            for i in inner
            if i + 1 < len(word) and word[i] != word[i + 1]
        ],
        "repeat": [word[:i] + word[i] + word[i:] for i in inner],
    }
    return {kind: found for kind, found in edits.items() if found}


def typo(key: str, text: str) -> Variant | None:
    """One typing error in one word: a letter missing, two letters changed over, or a letter twice."""
    text = unicodedata.normalize("NFC", text)
    words = _plain_words(text)
    if not words:
        return None
    start, word = words[_pick(key, "word", len(words))]
    edits = _edits(word)
    kinds = [k for k in KINDS if k in edits]
    kind = kinds[_pick(key, "kind", len(kinds))]
    wrong = edits[kind][_pick(key, "letter", len(edits[kind]))]
    return Variant(text[:start] + wrong + text[start + len(word) :], f"{kind}: {word} → {wrong}")


def of(key: str, text: str) -> dict[str, Variant]:
    """The variants of one question, by name; none when it was already asked without diacritics."""
    if not accented(text):
        return {}
    made = {UNACCENTED: Variant(unaccented(text), "every diacritic dropped")}
    wrong = typo(key, text)
    return made | {TYPO: wrong} if wrong else made
