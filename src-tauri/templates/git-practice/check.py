"""Checks whether you have solved this folder's git situation.

    python3 check.py

Each line says PASS or FAIL and what was checked; under a FAIL, an indented
line says what to do. You do not need to change this file.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
GIT = HERE / ".git"
STATE = GIT / "hobbyhub-practice.json"
MARKERS = ("<<<<<<< ", "=======", ">>>>>>> ")


def git(*args: str, cwd: Path = HERE) -> tuple[bool, str]:
    """Run a read-only git command; True when it exits 0, with its output."""
    done = subprocess.run(["git", "-c", "color.ui=never", *args], cwd=cwd, capture_output=True, text=True)
    return done.returncode == 0, done.stdout.rstrip()


def rev(name: str, cwd: Path = HERE) -> str:
    """The commit a branch or name points at, or '' when there is none."""
    ok, out = git("rev-parse", "--verify", "-q", f"{name}^{{commit}}", cwd=cwd)
    return out.strip() if ok else ""


def report(name: str, problem: str) -> bool:
    print(f"{'PASS' if not problem else 'FAIL'}  {name}")
    if problem:
        print(f"      {problem}")
    return not problem


def current_branch() -> str:
    ok, out = git("symbolic-ref", "--short", "-q", "HEAD")
    return out if ok else ""


def parents(name: str) -> list[str]:
    ok, out = git("rev-list", "--parents", "-n", "1", name)
    return out.split()[1:] if ok else []


def is_ancestor(a: str, b: str) -> bool:
    return bool(a and b) and git("merge-base", "--is-ancestor", a, b)[0]


def changes(sha: str) -> list[tuple[str, str]]:
    """(status, path) for every file a commit changed, e.g. ('A', 'notes.txt')."""
    ok, out = git("diff-tree", "--no-commit-id", "--no-renames", "--name-status", "-r", sha)
    return [tuple(line.split("\t", 1)) for line in out.splitlines()] if ok else []


def show(name: str, path: str) -> str:
    ok, out = git("show", f"{name}:{path}")
    return out if ok else ""


def patch_id(sha: str) -> str:
    diff = git("diff-tree", "-p", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/",
               "--dst-prefix=b/", sha)[1]
    done = subprocess.run(["git", "patch-id", "--stable"], cwd=HERE, input=diff + "\n",
                          capture_output=True, text=True)
    return done.stdout.split()[0] if done.stdout.strip() else ""


def nothing_in_progress(situation: str) -> bool:
    if (GIT / "MERGE_HEAD").exists():
        hint = "finish the merge: git add the file, then git commit --no-edit"
        if situation != "conflict":
            hint = "finish the merge with git commit --no-edit, or stop it with git merge --abort"
        return report("No merge in progress", hint)
    if (GIT / "rebase-merge").exists() or (GIT / "rebase-apply").exists():
        return report("No rebase in progress", "finish it with git rebase --continue, or stop it with git rebase --abort")
    if (GIT / "CHERRY_PICK_HEAD").exists():
        return report("No cherry-pick in progress", "finish it with git cherry-pick --continue, or git cherry-pick --abort")
    return report("No merge, rebase or cherry-pick in progress", "")


def clean_tree() -> bool:
    ok, out = git("status", "--porcelain")
    left = [line[3:] for line in out.splitlines()] if ok else ["git status failed"]
    return report("Nothing left uncommitted",
                  f"git status still lists {', '.join(left)}: commit it or undo it" if left else "")


def no_markers() -> bool:
    _, out = git("ls-files", "-z")
    marked = []
    # A file in a conflict is listed once per side, so each name is read once.
    for name in dict.fromkeys(filter(None, out.split("\0"))):
        path = HERE / name
        try:
            lines = path.read_text().splitlines()
        except (OSError, UnicodeDecodeError):
            continue
        if any(line.startswith(MARKERS) for line in lines):
            marked.append(name)
    return report("No conflict markers left",
                  f"remove the <<<<<<<, ======= and >>>>>>> lines in {', '.join(marked)}" if marked else "")


def check_commits(state: dict) -> list[bool]:
    _, out = git("rev-list", "--reverse", "--no-merges", f"{state['start']}..main")
    new = out.split()
    sql = [("A", "queries/top_customers.sql")]
    report_fix = [("M", "report.py")]
    _, messages = git("log", "--format=%s", f"{state['start']}..main")
    return [
        report("Two new commits on main", "" if len(new) >= 2 else
               f"main has {len(new)} new commit(s): commit the SQL file and report.py separately"),
        report("queries/top_customers.sql added in a commit of its own",
               "" if any(changes(c) == sql for c in new) else
               "stage only that file (git add queries/top_customers.sql) and commit it"),
        report("report.py changed in a commit of its own",
               "" if any(changes(c) == report_fix for c in new) else
               "stage only report.py (git add report.py) and commit it"),
        report("Every new commit has a message",
               "" if all(line.strip() for line in messages.splitlines()) else
               "give each commit a message with git commit -m"),
    ]


def check_branch(state: dict) -> list[bool]:
    has_branch = bool(rev("fix-greeting"))
    fixed = "Hello" in show("fix-greeting", "greet.py")
    return [
        report("Branch fix-greeting exists", "" if has_branch else "make it: git switch -c fix-greeting"),
        report("greet.py prints Hello on fix-greeting", "" if fixed else
               "on fix-greeting, change Helo to Hello in greet.py, then git add greet.py and git commit"),
        report("main is unchanged", "" if rev("main") == state["start"] else
               "the fix belongs on fix-greeting; start over with python3 practice.py branch --reset"),
        report("You are back on main", "" if current_branch() == "main" else "switch back: git switch main"),
    ]


def check_merge(state: dict) -> list[bool]:
    branch = rev("add-total") or state["branch"]
    return [
        report("You are on main", "" if current_branch() == "main" else "switch to it: git switch main"),
        report("add-total is merged into main", "" if is_ancestor(branch, rev("main")) else
               "on main, run git merge --no-edit add-total"),
        report("main ends in a merge commit", "" if len(parents("main")) == 2 else
               "merge with git merge --no-edit add-total so main gets a merge commit"),
    ]


def check_conflict(state: dict) -> list[bool]:
    branch = rev("order-by-total") or state["branch"]
    sql = show("main", "top_customers.sql")
    tip = parents("main")
    return [
        report("order-by-total is merged into main", "" if len(tip) == 2 and tip[1] == branch else
               "on main, run git merge --no-edit order-by-total" if not (GIT / "MERGE_HEAD").exists() else
               "finish the merge: git add the file, then git commit --no-edit"),
        report("main keeps LIMIT 20", "" if "LIMIT 20" in sql else
               "the merged top_customers.sql must keep main's LIMIT 20"),
        report("main keeps ORDER BY total DESC", "" if "ORDER BY total DESC" in sql else
               "the merged top_customers.sql must keep order-by-total's ORDER BY total DESC"),
        report("main drops ORDER BY name and LIMIT 10", "" if "ORDER BY name" not in sql and "LIMIT 10" not in sql else
               "the merged query keeps both sides; delete the old ORDER BY name and LIMIT 10 lines too"),
    ]


def check_rebase(state: dict) -> list[bool]:
    main, branch = rev("main"), rev("add-csv-export")
    _, merges = git("rev-list", "--merges", "main..add-csv-export")
    _, out = git("rev-list", "--reverse", "--no-merges", "main..add-csv-export")
    commits = out.split()
    same = len(commits) == 2 and [patch_id(c) for c in commits] == state["patch_ids"]
    return [
        report("main is unchanged", "" if main == state["start"] else
               "only add-csv-export should move; start over with python3 practice.py rebase --reset"),
        report("add-csv-export starts from the tip of main", "" if is_ancestor(main, branch) else
               "git switch add-csv-export, then git rebase main"),
        report("No merge commits on add-csv-export", "" if not merges.strip() else
               "a rebase replaces merging main in; start over with python3 practice.py rebase --reset"),
        report("add-csv-export has its two original changes", "" if same else
               f"main..add-csv-export has {len(commits)} commit(s) that differ from the two originals; "
               "start over with python3 practice.py rebase --reset"),
    ]


def check_fork_sync(state: dict) -> list[bool]:
    upstream = (HERE / ".hobbyhub" / "upstream.git").resolve()
    fork = HERE / ".hobbyhub" / "fork.git"
    tip = state["upstream_tip"]
    ok, url = git("remote", "get-url", "upstream")
    points = ok and (HERE / Path(url).expanduser()).resolve() == upstream
    pushed = rev("main", cwd=fork) == tip
    return [
        report("Remote upstream points at .hobbyhub/upstream.git", "" if points else
               'add it: git remote add upstream "$PWD/.hobbyhub/upstream.git"' if not ok else
               f'upstream points at {url}; fix it: git remote set-url upstream "$PWD/.hobbyhub/upstream.git"'),
        report("main has upstream's new commits", "" if rev("main") == tip else
               "git fetch upstream, then on main git merge upstream/main"),
        report("Your fork's main has them too", "" if pushed else "push it: git push origin main"),
    ]


CHECKS = {"commits": check_commits, "branch": check_branch, "merge": check_merge,
          "conflict": check_conflict, "rebase": check_rebase, "fork-sync": check_fork_sync}


def main() -> None:
    if not STATE.exists():
        print("Set this activity up first: python3 practice.py <situation>, as in the Lesson.")
        sys.exit(2)
    state = json.loads(STATE.read_text())
    situation = state["situation"]
    results = [nothing_in_progress(situation), clean_tree(), no_markers(), *CHECKS[situation](state)]
    if all(results):
        print("Solved.")
    else:
        print("Not solved yet: fix the first FAIL above.")
        sys.exit(1)


if __name__ == "__main__":
    main()
