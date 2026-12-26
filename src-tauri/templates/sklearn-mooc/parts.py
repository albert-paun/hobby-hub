"""Runs the sections of a part's script.

.venv/bin/python 02_first_models.py runs every section in order;
.venv/bin/python 02_first_models.py scaling runs only that one. A section
that still raises NotImplementedError prints "<name>: not written yet",
and the script then exits with status 1.
"""
import sys
from pathlib import Path


def run(sections):
    names = sys.argv[1:] or list(sections)
    unknown = [n for n in names if n not in sections]
    if unknown:
        sys.exit(f"No section named {', '.join(unknown)}. The sections are: {', '.join(sections)}")
    missing = []
    for name in names:
        try:
            sections[name]()
        except NotImplementedError:
            print(f"{name}: not written yet")
            missing.append(name)
    if missing:
        sys.exit(1)


def saved(*paths):
    """Prints "saved <path>" for each file, or stops when one is missing."""
    for p in paths:
        if not Path(p).is_file():
            sys.exit(f"{p} was not saved")
        print(f"saved {p}")
