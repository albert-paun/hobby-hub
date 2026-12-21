"""Style checks for tinyquery. Prints `lint: OK`, or one line per problem.

Python files: lines of at most 88 characters, no tabs, no trailing
whitespace, and a newline at the end. SQL files: keywords in upper case and
a `;` at the end. Any file with a merge conflict marker fails.
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP = {".git", "__pycache__"}
TEXT = {".py", ".sql", ".md", ".csv", ".txt", ".cfg", ".toml"}
MAX_LINE = 88
KEYWORDS = ["SELECT", "FROM", "WHERE", "GROUP", "BY", "ORDER", "LIMIT", "AS"]
KEYWORDS += ["SUM", "ROUND"]
KEYWORD = re.compile(r"\b(" + "|".join(KEYWORDS) + r")\b", re.IGNORECASE)
MARKERS = ("<" * 7, "=" * 7, ">" * 7)


def files():
    for path in sorted(ROOT.rglob("*")):
        parts = set(path.relative_to(ROOT).parts)
        if path.is_file() and not parts & SKIP and path.suffix in TEXT:
            yield path


def check_python(lines, text):
    for n, line in enumerate(lines, 1):
        if len(line) > MAX_LINE:
            yield n, f"line is longer than {MAX_LINE} characters"
        if "\t" in line:
            yield n, "tab character (use spaces)"
        if line != line.rstrip():
            yield n, "trailing whitespace"
    if text and not text.endswith("\n"):
        yield len(lines), "no newline at the end of the file"


def check_sql(lines, text):
    for n, line in enumerate(lines, 1):
        for word in KEYWORD.findall(line):
            if word != word.upper():
                yield n, f"keyword {word} should be upper case"
    if not text.strip().endswith(";"):
        yield len(lines), "the statement should end with ;"


def check_markers(lines):
    for n, line in enumerate(lines, 1):
        if line.startswith(MARKERS):
            yield n, "merge conflict marker"


def main():
    problems = []
    for path in files():
        text = path.read_text()
        lines = text.splitlines()
        found = list(check_markers(lines))
        if path.suffix == ".py":
            found += check_python(lines, text)
        if path.suffix == ".sql":
            found += check_sql(lines, text)
        rel = path.relative_to(ROOT)
        problems += [f"{rel}:{n}: {problem}" for n, problem in found]
    for line in problems:
        print(line)
    if problems:
        return 1
    print("lint: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
