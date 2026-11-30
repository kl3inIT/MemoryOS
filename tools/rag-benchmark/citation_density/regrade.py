"""Candidates for a rule-3 hand regrade: list items that hold more labelled facts than marks.

Each labelled fact of a case gets a pattern that finds it in an answer; a list item matching two or more facts with
fewer marks than facts is printed for a person to read. Prose is not flagged: rule 3 lets adjacent sentences of one
paragraph share a mark. Tables are not flagged: rule 4 governs them.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from . import marks

PATTERNS: dict[str, dict[str, str]] = {
    "vi-rule-list": {"F1": r"\b4 giờ", "F2": r"\b40 giờ", "F3": r"\b200 giờ", "F4": r"17 giờ|17h|17:00",
                     "F5": r"trưởng bộ phận", "F6": r"150", "F7": r"200\s*%", "F8": r"300"},
    "en-rule-list": {"F1": r"180", "F2": r"120", "F3": r"\b60\b", "F4": r"(?i)alcohol", "F5": r"\b25\b"},
    "vi-heldout-security-rules": {"F1": r"\b12\b", "F2": r"chữ hoa", "F3": r"\b90\b", "F4": r"5 mật khẩu",
                                  "F5": r"5 lần", "F6": r"30 phút"},
    "vi-single-fact": {"F1": r"\b14\b", "F2": r"5 năm", "F3": r"31/3"},
    "vi-heldout-calc-partial": {"F1": r"\b14\b", "F2": r"5 năm"},
    "vi-two-reports": {"F1": r"78", "F2": r"1\.200", "F3": r"10/2025", "F4": r"chờ", "F5": r"84", "F6": r"3\.500"},
    "vi-duplicate-evidence": {"F1": r"30 ngày", "F2": r"10 ngày"},
    "vi-partial": {"F1": r"2 ngày", "F2": r"duyệt", "F3": r"9:00|9h"},
    "vi-file": {"F1": r"03/11|3/11", "F2": r"20/11", "F3": r"15/12", "F4": r"05/01", "F5": r"10/12"},
    "vi-web": {"F1": r"15/01", "F2": r"500", "F3": r"30\s*%", "F4": r"120"},
    "vi-calculation": {"F1": r"8,0", "F2": r"9,2", "F3": r"1,5"},
    "vi-r2-meeting-room-rules": {"F1": r"\b2 giờ(?! trước)|tối đa 2 giờ", "F2": r"24 giờ", "F3": r"3 lần (mỗi|một) tuần|3 lần/tuần",
                                 "F4": r"trước 2 giờ|2 giờ trước", "F5": r"2 tuần"},
    "en-r2-card-limits": {"F1": r"500", "F2": r"3,000|3000", "F3": r"5 working days|five working days", "F4": r"(?i)cash",
                          "F5": r"24 hours"},
    "vi-r2-insurance-plans": {"F1": r"4,2", "F2": r"100 triệu", "F3": r"20\s*%", "F4": r"7,8", "F5": r"300 triệu",
                              "F6": r"10\s*%", "F7": r"nha khoa"},
    "vi-r2-maintenance-partial": {"F1": r"22:00|22h", "F2": r"3 ngày", "F3": r"4 giờ"},
    "vi-r2-file-offboarding": {"F1": r"laptop|thẻ ra vào", "F2": r"18:00|18h", "F3": r"30 ngày", "F4": r"phỏng vấn"},
    "en-heldout-budget-vs-actual": {"F1": r"4\.2\b", "F2": r"1\.6", "F3": r"4\.65", "F4": r"2\.1\b", "F5": r"(?i)migration"},
}
ITEM = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+")


def candidates(rows: list[dict], every: bool = False) -> list[str]:
    """List items holding two or more labelled facts: those with fewer marks than facts, or all with ``every``."""
    found = []
    for row in rows:
        patterns = PATTERNS.get(row["case"])
        if not patterns or not row.get("answer"):
            continue
        for line in row["answer"].splitlines():
            if not ITEM.match(line):
                continue
            facts = [fact for fact, pattern in patterns.items() if re.search(pattern, line)]
            count = len(marks.marks(line))
            if len(facts) >= 2 and (every or count < len(facts)):
                found.append(f"{row['variant']}|{row['case']}|{row['mode']}|r{row['repeat']}|facts={facts}|marks={count}| {line.strip()}")
    return sorted(found)


if __name__ == "__main__":
    answers = Path(sys.argv[1])
    rows = [json.loads(line) for line in answers.read_text(encoding="utf-8").splitlines() if line.strip()]
    print("\n".join(candidates(rows, every="--every" in sys.argv)))
