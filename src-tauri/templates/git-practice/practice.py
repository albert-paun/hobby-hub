"""Makes this folder a practice git repository for one situation.

    python3 practice.py commits      two changes to commit separately
    python3 practice.py branch       a fix to make on its own branch
    python3 practice.py merge        a branch to merge into main
    python3 practice.py conflict     a merge that conflicts
    python3 practice.py rebase       a branch to rebase onto main
    python3 practice.py fork-sync    a fork that is behind its upstream

Add --reset to delete the repository and start the situation again. It never
deletes README.md, practice.py or check.py. You do not need to change this
file.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
HELPERS = ["README.md", "practice.py", "check.py"]
STATE = HERE / ".git" / "hobbyhub-practice.json"
# Files each situation creates, removed by --reset.
FILES = {
    "commits": ["report.py", "notes.txt", "queries"],
    "branch": ["greet.py"],
    "merge": ["notes.txt", "total.py"],
    "conflict": ["top_customers.sql"],
    "rebase": ["notes.txt", "export.py"],
    "fork-sync": ["app.py", "notes.txt"],
}
SETTINGS = ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "-c", "init.defaultBranch=main"]
# Every commit made here gets the next fixed date, so the history is the same each time.
_clock = [1_704_103_200]


def git(*args: str, cwd: Path = HERE) -> str:
    """Run one git command for the setup and return its output."""
    _clock[0] += 3600
    date = f"{_clock[0]} +0000"
    env = dict(os.environ, GIT_AUTHOR_NAME="Hobby Hub", GIT_COMMITTER_NAME="Hobby Hub",
               GIT_AUTHOR_EMAIL="practice@hobbyhub.invalid", GIT_COMMITTER_EMAIL="practice@hobbyhub.invalid",
               GIT_AUTHOR_DATE=date, GIT_COMMITTER_DATE=date)
    done = subprocess.run(["git", *SETTINGS, *args], cwd=cwd, env=env, capture_output=True, text=True)
    if done.returncode != 0:
        sys.exit(f"git {' '.join(args)} failed:\n{(done.stdout + done.stderr).strip()}")
    return done.stdout.strip()


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def commit(message: str, *files: str, cwd: Path = HERE) -> str:
    git("add", "--", *files, cwd=cwd)
    git("commit", "-q", "-m", message, cwd=cwd)
    return git("rev-parse", "HEAD", cwd=cwd)


def patch_id(sha: str) -> str:
    """The id of a commit's change, the same after a rebase moves it."""
    diff = git("diff-tree", "-p", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/",
               "--dst-prefix=b/", sha)
    done = subprocess.run(["git", "patch-id", "--stable"], cwd=HERE, input=diff + "\n",
                          capture_output=True, text=True)
    return done.stdout.split()[0] if done.stdout.strip() else ""


def init() -> None:
    """git init here, hide Hobby Hub's files, and make sure your commits have a name."""
    git("init", "-q", "-b", "main")
    exclude = HERE / ".git" / "info" / "exclude"
    exclude.parent.mkdir(parents=True, exist_ok=True)
    with exclude.open("a") as f:
        f.write("\n# Hobby Hub's helper files\n" + "".join(f"/{name}\n" for name in HELPERS) + "/.hobbyhub/\n")
    for key, value in [("user.name", "Practice learner"), ("user.email", "learner@hobbyhub.invalid")]:
        done = subprocess.run(["git", "config", key], cwd=HERE, capture_output=True, text=True)
        if not done.stdout.strip():
            git("config", "--local", key, value)


REPORT = '''import csv

def main():
    with open("customers.csv") as f:
        rows = list(csv.DictReader(f))
    print(f"{len(rows)} cusotmers")


if __name__ == "__main__":
    main()
'''
TOP_CUSTOMERS = "SELECT customer, total\nFROM customers\nORDER BY name\nLIMIT 10;\n"


def setup_commits() -> dict:
    write(HERE / "notes.txt", "Monthly customer report.\nRun: python3 report.py\n")
    write(HERE / "report.py", REPORT)
    start = commit("Add customer report", "notes.txt", "report.py")
    write(HERE / "report.py", REPORT.replace("cusotmers", "customers"))
    write(HERE / "queries" / "top_customers.sql", TOP_CUSTOMERS)
    print("Two changes are waiting: a typo fix in report.py and a new queries/top_customers.sql.")
    print("Commit each one on its own. Start with: git status")
    return {"start": start}


def setup_branch() -> dict:
    write(HERE / "greet.py", 'print("Helo")\n')
    start = commit("Add greeting", "greet.py")
    print("greet.py prints Helo. Fix it on a new branch called fix-greeting, then go back to main.")
    print("Start with: git status")
    return {"start": start}


def setup_merge() -> dict:
    write(HERE / "notes.txt", "Order totals.\n")
    commit("Add notes", "notes.txt")
    git("switch", "-q", "-c", "add-total")
    write(HERE / "total.py", "def total(prices):\n    return sum(prices)\n")
    branch = commit("Add total function", "total.py")
    git("switch", "-q", "main")
    write(HERE / "notes.txt", "Order totals.\nUse total() from total.py.\n")
    start = commit("Explain where total() lives", "notes.txt")
    print("main and add-total have both moved on. Merge add-total into main.")
    print("Start with: git log --oneline --graph --all")
    return {"start": start, "branch": branch}


def setup_conflict() -> dict:
    write(HERE / "top_customers.sql", TOP_CUSTOMERS)
    commit("Add top customers query", "top_customers.sql")
    git("switch", "-q", "-c", "order-by-total")
    write(HERE / "top_customers.sql", TOP_CUSTOMERS.replace("ORDER BY name", "ORDER BY total DESC"))
    branch = commit("Order top customers by total", "top_customers.sql")
    git("switch", "-q", "main")
    write(HERE / "top_customers.sql", TOP_CUSTOMERS.replace("LIMIT 10", "LIMIT 20"))
    start = commit("Show the top 20 customers", "top_customers.sql")
    print("main and order-by-total changed the same query. Merge order-by-total into main and keep both changes.")
    print("Start with: git log --oneline --graph --all")
    return {"start": start, "branch": branch}


def setup_rebase() -> dict:
    write(HERE / "notes.txt", "Order exports.\n")
    commit("Add notes", "notes.txt")
    git("switch", "-q", "-c", "add-csv-export")
    write(HERE / "export.py", "import csv\n\n\ndef export(rows, path):\n    pass\n")
    first = commit("Add export stub", "export.py")
    write(HERE / "export.py", "import csv\n\n\ndef export(rows, path):\n    with open(path, \"w\", newline=\"\") as f:\n"
                              "        csv.writer(f).writerows(rows)\n")
    second = commit("Write rows to the CSV file", "export.py")
    git("switch", "-q", "main")
    write(HERE / "notes.txt", "Order exports.\nexport.py writes a CSV file.\n")
    start = commit("Describe export.py", "notes.txt")
    print("main moved on after add-csv-export was made. Rebase add-csv-export onto main.")
    print("Start with: git log --oneline --graph --all")
    return {"start": start, "branch": second, "patch_ids": [patch_id(first), patch_id(second)]}


def setup_fork_sync() -> dict:
    hub = HERE / ".hobbyhub"
    upstream, fork = hub / "upstream.git", hub / "fork.git"
    git("init", "-q", "--bare", "-b", "main", str(upstream))
    git("init", "-q", "--bare", "-b", "main", str(fork))
    with tempfile.TemporaryDirectory() as tmp:
        # The maintainers' own copy of the project, where upstream's commits are made.
        work = Path(tmp)
        git("init", "-q", "-b", "main", cwd=work)
        write(work / "app.py", 'print("Shop app")\n')
        write(work / "notes.txt", "Shop app.\n")
        commit("Start the shop app", "app.py", "notes.txt", cwd=work)
        git("push", "-q", str(upstream), "main:main", cwd=work)
        # You forked it when it had this one commit.
        git("push", "-q", str(fork), "main:main", cwd=work)
        init()
        git("remote", "add", "origin", str(fork))
        git("fetch", "-q", "origin")
        git("checkout", "-q", "-B", "main", "--track", "origin/main")
        start = git("rev-parse", "HEAD")
        write(work / "app.py", 'print("Shop app")\nprint("Open 9 to 5")\n')
        commit("Print opening hours", "app.py", cwd=work)
        write(work / "notes.txt", "Shop app.\nRun: python3 app.py\n")
        tip = commit("Say how to run it", "notes.txt", cwd=work)
        git("push", "-q", str(upstream), "main:main", cwd=work)
    print("This folder is a clone of your fork (origin), and upstream has two new commits.")
    print("Add upstream as a remote, bring its commits into main and push them to your fork. Start with: git remote -v")
    return {"start": start, "upstream_tip": tip}


SITUATIONS = {"commits": setup_commits, "branch": setup_branch, "merge": setup_merge,
              "conflict": setup_conflict, "rebase": setup_rebase, "fork-sync": setup_fork_sync}


def remove(path: Path) -> None:
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    elif path.exists() or path.is_symlink():
        path.unlink()


def main() -> None:
    args = sys.argv[1:]
    reset = "--reset" in args
    names = [a for a in args if a != "--reset"]
    if len(names) != 1 or names[0] not in SITUATIONS:
        sys.exit(f"Usage: python3 practice.py {{{','.join(SITUATIONS)}}} [--reset]")
    situation = names[0]
    if (HERE / ".git").exists() and not reset:
        sys.exit(f"This folder is already a practice repository. To start over: python3 practice.py {situation} --reset")
    if reset:
        for name in [".git", ".hobbyhub", *FILES[situation]]:
            if name not in HELPERS:
                remove(HERE / name)
    if situation != "fork-sync":
        init()
    state = {"situation": situation, **SITUATIONS[situation]()}
    STATE.write_text(json.dumps(state, indent=2) + "\n")


if __name__ == "__main__":
    main()
